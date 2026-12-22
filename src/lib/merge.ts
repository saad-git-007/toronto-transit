// Two planners answer each search: Transitous, which knows the streets, and the one on this phone, which knows every agency.
// Here their answers are checked against the schedule and become one list.
import { matchLeg, EXACT } from './match.ts';
import { signature } from './options.ts';
import type { Itinerary, Leg } from './planner.ts';
import { AGENCIES, agencyOf, type Mode } from './regions.ts';
import { callsAt, type Meta, type RouteFile, type RouteInfo } from './schedule.ts';
import { shapeOf, slice } from './shape.ts';

export interface Known { meta: Meta; files: Map<string, RouteFile>; routes: Map<string, RouteInfo> }
const MODES: Record<Mode, string> = { bus: 'BUS', streetcar: 'TRAM', lrt: 'TRAM', subway: 'SUBWAY', train: 'REGIONAL_RAIL' };

/** The phone's planner knows stops and times. The rest comes from the route's own file: its name, headsign and line on the map. */
export function dress(it: Itinerary, k: Known): Itinerary {
  return { ...it, legs: it.legs.map((l) => {
    if (l.walk) return l;
    const r = k.routes.get(l.routeId), f = k.files.get(l.routeId), out: Leg = { ...l, agency: AGENCIES[agencyOf(l.routeId)].short, ...(r && { mode: MODES[r.mode], routeShort: r.short, color: r.color, textColor: r.text }) };
    const calls = f ? callsAt(k.meta, f, [l.from.stopId], l.start, l.start, [l.to.stopId]) : [], c = calls.find((x) => x.alight!.time === l.end) ?? calls[0];
    if (!f || !c) return out;
    const p = f.patterns[c.pattern], s = shapeOf(f, p.g), scale = s.length / (p.x[p.x.length - 1] || 1), a = p.x[c.index] * scale, b = p.x[c.alight!.index] * scale;
    return { ...out, headsign: p.h, direction: String(p.d), ...(b > a && { line: slice(s, a, b), distance: b - a }) };
  }) };
}

/** The scheduled trips an itinerary uses. `wrong`: how many rides are not in the schedule at that time; those without a schedule to check are given the benefit of the doubt. */
function check(it: Itinerary, k: Known): { trips: string; wrong: number; missing: number } {
  let trips = '', wrong = 0, missing = 0, unknown = false;
  for (const l of it.legs) {
    if (l.walk) continue;
    const f = k.files.get(l.routeId), feed = k.meta.feeds[agencyOf(l.routeId)];
    if (!f || !feed) { unknown = true; continue; }
    const m = matchLeg(l, k.meta, f);
    if (m.level === 'none') missing++; else if (Math.abs(m.off) > EXACT) wrong++;
    trips += `${m.call?.tripId ?? '?'} ${m.call?.date}|`;
  }
  return { trips: unknown || missing ? '' : trips, wrong: wrong + missing, missing };
}

const ends = (l: Leg) => `${l.from.stopId}>${l.to.stopId}`;
/** Puts street walks in place of straight ones. Null when a longer walk misses the next vehicle or would have to start too early. */
function rewalk(it: Itinerary, streets: Map<string, Leg>, earliest: number): Itinerary | null {
  if (!it.legs.some((l) => l.walk && streets.has(ends(l))) || it.legs.every((l) => l.walk)) return it;
  const legs: Leg[] = [];
  for (const [i, l] of it.legs.entries()) {
    const s = l.walk && streets.get(ends(l)), took = s ? s.end - s.start : l.end - l.start;
    if (!l.walk) { if (i && legs[i - 1].end > l.start) return null; legs.push(l); continue; }
    const start = i ? legs[i - 1].end : l.end - took, end = start + took;
    legs.push({ ...l, start, end, from: { ...l.from, time: start }, to: { ...l.to, time: end }, ...(s && { line: s.line, distance: s.distance }) });
  }
  const walks = legs.filter((l) => l.walk);
  if (legs[0].start < earliest) return null;
  return { ...it, start: legs[0].start, end: legs[legs.length - 1].end, legs, walkSeconds: walks.reduce((s, l) => s + l.end - l.start, 0), walkMetres: walks.reduce((s, l) => s + l.distance, 0) };
}

export interface Merged { list: Itinerary[]; /** options that changed their stops: old signature → new one */ renamed: Map<string, string> }
/** `own` and `theirs` are null while that planner has not answered, or when it failed. */
export function merge(own: Itinerary[] | null, theirs: Itinerary[] | null, k: Known, earliest = 0): Merged {
  const renamed = new Map<string, string>(), found = (theirs ?? []).map((it) => ({ it, ...check(it, k) }));
  // Without an answer of our own, a trip that is a little off the schedule still shows which way to go
  const good = found.filter((f) => (own?.length ? !f.wrong : !f.missing));
  const streets = new Map<string, Leg>();
  for (const f of theirs ?? []) for (const l of f.legs) if (l.walk) streets.set(ends(l), l);
  const same = new Map(good.filter((f) => f.trips).map((f) => [f.trips, f.it])), used = new Set<Itinerary>(), list: Itinerary[] = [];
  const onFoot = (it: Itinerary) => it.legs.every((l) => l.walk), direct = good.find((f) => onFoot(f.it))?.it;
  for (const it of own ?? []) {
    const twin = onFoot(it) ? direct : same.get(check(it, k).trips);
    if (twin) { if (used.has(twin)) continue; used.add(twin); const a = signature(it), b = signature(twin); if (a !== b) renamed.set(a, b); list.push(twin); continue; }
    const walked = rewalk(it, streets, earliest); if (walked) list.push(walked);
  }
  return { list: [...list, ...good.filter((f) => !used.has(f.it)).map((f) => f.it)], renamed };
}
