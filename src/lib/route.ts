// What a route is doing right now: where each vehicle is along the line, how far apart they are, and which are bunched.
// The bunching rule (same route and direction, within 300 m, both moving) and measuring gaps along the route come from
// ttc-live by Amir Patel, MIT licence. See NOTICE.md.
import type { TripUpdate, Vehicle } from './gtfsrt.ts';
import { freshUpdate, headsign, isRail, timesAt, type Live } from './live.ts';
import { callsAt, findTrip, offsets, tripStops, type Call, type Meta, type RouteFile } from './schedule.ts';
import { makeShape, pointAt, project, shapeOf, slice } from './shape.ts';

export const BUNCHED_METRES = 300;
const OFF_LINE_METRES = 400;
/** Further from its line than this, a vehicle is probably on a detour, and the usual line would show the wrong streets. */
const DETOUR_METRES = 100;

export interface Placed {
  id: string; tripId: string; headsign: string; lat: number; lon: number; bearing: number | null; along: number; age: number;
  estimated: boolean; occupancy: number | null; bunched: boolean; next: string; speed: number | null;
}
export interface Gap { ahead: string; behind: string; metres: number; seconds: number; fromStop: string; toStop: string; long: boolean }
export interface RouteView { placed: Placed[]; offLine: Vehicle[]; gaps: Gap[]; headway: number | null; pattern: number; stops: { id: string; along: number }[]; length: number }

/** The version of a route to draw: the one that covers the most ground over all its trips, so a frequent short branch does not
 *  stand in for the whole line. With a stop chosen, only versions that you can board there count. */
export const mainPattern = (file: RouteFile, dir: number, stop = '') => {
  const all = file.patterns.map((p, i) => ({ i, work: p.d === dir ? p.n * (p.x[p.x.length - 1] || 1) : -1, here: !!stop && p.s.slice(0, -1).some((k) => file.stops[k] === stop) })).filter((x) => x.work >= 0), serving = all.filter((x) => x.here);
  return (serving.length ? serving : all).reduce((a, b) => (b.work > a.work ? b : a), { i: -1, work: -1 }).i;
};

/** The streets a vehicle still has to cover to reach a call's stop. Empty when it is off its line or has nowhere left to go. */
export function wayToStop(file: RouteFile, call: Pick<Call, 'pattern' | 'index' | 'stopId' | 'dir'>, at: { lat: number; lon: number; seq?: number }, stop?: { lat: number; lon: number }): [number, number][] {
  let p = file.patterns[call.pattern], index = call.index;
  // A trip only the live feed knows has no pattern of its own, so it borrows the busiest one that serves the stop
  if (!p) { [p] = file.patterns.filter((x) => x.d === call.dir && x.s.some((k) => file.stops[k] === call.stopId)).sort((a, b) => b.n - a.n); index = p?.s.findIndex((k) => file.stops[k] === call.stopId) ?? -1; }
  if (!p || file.stops[p.s[index]] !== call.stopId) return [];
  const s = shapeOf(file, p.g), k = s.length / (p.x[p.x.length - 1] || 1), about = p.x[index] * k, spot = stop && project(s, stop.lat, stop.lon, about);
  // Only the part before the stop counts, because a line can pass the same corner twice. The stop's own position is more exact than its distance in the schedule
  const before = makeShape(slice(s, 0, spot && spot.off < DETOUR_METRES && Math.abs(spot.along - about) < 300 ? spot.along : about)), hint = at.seq ? p.x[at.seq - p.q] : undefined;
  const near = project(before, at.lat, at.lon, hint === undefined ? undefined : hint * k);
  return near.off > DETOUR_METRES || before.length - near.along < 20 ? [] : [[at.lon, at.lat], ...slice(before, near.along, before.length)];
}

/** Which way a vehicle faces, for agencies that send no heading: along its trip's line from where it is. Null when it is off that line. */
export function headingOnLine(file: RouteFile, tripId: string, at: { lat: number; lon: number }, nextSeq?: number): number | null {
  const t = findTrip(file, tripId), p = t && file.patterns[t.pattern]; if (!p) return null;
  const s = shapeOf(file, p.g), k = s.length / (p.x[p.x.length - 1] || 1), next = nextSeq === undefined ? undefined : p.x[nextSeq - p.q];
  // The next stop tells the way out from the way back where a line uses the same street twice
  const near = project(s, at.lat, at.lon, next === undefined ? undefined : next * k); if (near.off > 60) return null;
  const from = Math.min(near.along, s.length - 25), a = pointAt(s, Math.max(0, from)), b = pointAt(s, from + 25);
  return ((Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI + 360) % 360;
}

/** A train sits between its last and next station, by how much of the scheduled run is left. Always an estimate. */
export function placeTrain(file: RouteFile, u: TripUpdate, now: number) {
  const t = findTrip(file, u.tripId);
  if (!t) return null;
  const next = u.stops.find((s) => s.time >= now - 20);
  if (!next) return null;
  const all = tripStops(file, u.tripId, null, now), i = all.findIndex((s) => s.stopId === next.stopId);
  if (i < 0) return null;
  const p = file.patterns[t.pattern], s = shapeOf(file, p.g), k = s.length / (p.x[p.x.length - 1] || 1);
  if (i === 0) { const [lon, lat] = pointAt(s, 0); return { lat, lon, along: 0, pattern: t.pattern, next: next.stopId }; }
  const run = Math.max(30, all[i].time - all[i - 1].time), left = Math.max(0, Math.min(1, (next.time - now) / run));
  const along = (p.x[i] - (p.x[i] - p.x[i - 1]) * left) * k, [lon, lat] = pointAt(s, along);
  return { lat, lon, along, pattern: t.pattern, next: next.stopId };
}

export function routeView(meta: Meta, file: RouteFile, dir: number, live: Live, now: number, stop = ''): RouteView {
  const pi = mainPattern(file, dir, stop), p = file.patterns[pi];
  const empty: RouteView = { placed: [], offLine: [], gaps: [], headway: null, pattern: pi, stops: [], length: 0 };
  if (!p) return empty;
  const shape = shapeOf(file, p.g), k = shape.length / (p.x[p.x.length - 1] || 1), stops = p.s.map((s, i) => ({ id: file.stops[s], along: p.x[i] * k }));
  const placed: Placed[] = [], offLine: Vehicle[] = [];
  // Worked out from the vehicle's place on the line: the stop number in the TTC's vehicle feed is not a schedule stop id
  const nextStop = (along: number) => (stops.find((s) => s.along >= along - 15) ?? stops[stops.length - 1]).id;
  if (isRail(file.id)) {
    for (const u of live.trips.values()) {
      if (u.routeId !== file.id || !freshUpdate(live, u.tripId, file.id, now)) continue;
      const at = placeTrain(file, u, now); if (!at || file.patterns[at.pattern].d !== dir) continue;
      placed.push({ id: u.vehicleId || u.tripId, tripId: u.tripId, headsign: file.patterns[at.pattern].h, lat: at.lat, lon: at.lon, bearing: null, along: project(shape, at.lat, at.lon).along, age: now - timesAt(live, file.id), estimated: true, occupancy: null, bunched: false, next: at.next, speed: null });
    }
  } else {
    for (const v of live.byTrip.values()) {
      if (v.routeId !== file.id) continue;
      const t = findTrip(file, v.tripId), own = t ? file.patterns[t.pattern] : v.dir === dir ? p : null;
      if (!own || own.d !== dir) continue;
      const hint = own === p && v.seq ? stops[v.seq - p.q]?.along : undefined, at = project(shape, v.lat, v.lon, hint);
      if (at.off > OFF_LINE_METRES) { offLine.push(v); continue; }
      placed.push({ id: v.id, tripId: v.tripId, headsign: own.h, lat: v.lat, lon: v.lon, bearing: v.bearing, along: at.along, age: now - v.timestamp, estimated: false, occupancy: v.occupancy, bunched: false, next: nextStop(at.along), speed: v.speed });
    }
  }
  placed.sort((a, b) => b.along - a.along);

  // Schedule time at any point of the line, so a gap in metres becomes a wait in minutes
  const prof = file.profiles.find(([i]) => i === pi), off = prof ? offsets(prof[1]) : [];
  const secondsAt = (d: number) => {
    let i = stops.findIndex((s) => s.along >= d); if (i < 0) i = stops.length - 1; if (i === 0) return 0;
    const span = stops[i].along - stops[i - 1].along; return off[i - 1] + (off[i] - off[i - 1]) * (span ? Math.min(1, (d - stops[i - 1].along) / span) : 1);
  };
  const mid = stops[Math.floor(stops.length / 2)].id;
  const times = callsAt(meta, file, [mid], now - 30 * 60, now + 60 * 60).filter((c) => c.dir === dir).map((c) => c.time);
  // The average: where two branches run a minute apart, the usual gap would say "every minute"
  const headway = times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : null;
  const terminal = (d: number) => d < BUNCHED_METRES || d > shape.length - BUNCHED_METRES, moving = (x: Placed) => x.speed === null || x.speed > 0.5;
  const gaps: Gap[] = [];
  for (let i = 1; i < placed.length; i++) {
    const a = placed[i - 1], b = placed[i], metres = a.along - b.along, seconds = Math.round(secondsAt(a.along) - secondsAt(b.along));
    if (metres < BUNCHED_METRES && !terminal(a.along) && !terminal(b.along) && moving(a) && moving(b) && !a.estimated) a.bunched = b.bunched = true;
    gaps.push({ ahead: a.id, behind: b.id, metres, seconds, fromStop: nextStop(b.along), toStop: nextStop(a.along), long: !!headway && seconds > Math.max(headway * 1.75, headway + 240) });
  }
  return { placed, offLine, gaps, headway, pattern: pi, stops, length: shape.length };
}

const COMPASS = ['Northbound', 'Eastbound', 'Southbound', 'Westbound'];
/** A name for each direction. Some agencies give both the same one: Calgary's 23 goes to "52 St E" either way. */
export function wayNames(file: RouteFile, dirs: number[]): string[] {
  const main = dirs.map((d) => file.patterns[mainPattern(file, d)] ?? file.patterns[0]), differ = (l: string[]) => new Set(l).size === l.length;
  const signs = main.map((p) => { const h = headsign(p.h, file.id); return h.heading || h.towards; }); if (differ(signs)) return signs;
  const lines = main.map((p) => { const { line, length } = shapeOf(file, p.g), k = Math.cos((line[0][1] * Math.PI) / 180); return { length, at: line.map(([x, y]) => [x * k * 111320, y * 111320]) }; });
  const bound = lines.map(({ at, length }) => { const [a, b] = [at[0], at[at.length - 1]], dx = b[0] - a[0], dy = b[1] - a[1]; return Math.hypot(dx, dy) < length * 0.15 ? '' : COMPASS[(Math.round((Math.atan2(dx, dy) * 2) / Math.PI) + 4) % 4]; });
  if (bound.every(Boolean) && differ(bound)) return bound;
  const round = lines.map(({ at }) => (at.reduce((s, [x, y], i) => { const [u, v] = at[(i + 1) % at.length]; return s + (u - x) * (v + y - 2 * at[0][1]); }, 0) > 0 ? 'Clockwise' : 'Counter-clockwise'));
  return differ(round) ? round : dirs.map((_, i) => (i ? 'The other way' : 'One way'));
}
