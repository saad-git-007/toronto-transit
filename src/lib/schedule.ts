import { addDays, serviceDayStart, torontoDate, weekday } from './time.ts';

export interface Pattern { d: number; h: string; g: number; q: number; s: number[]; x: number[]; n: number }
export interface RouteFile {
  id: string; stops: string[]; shapes: string[]; patterns: Pattern[];
  /** [pattern, seconds between consecutive stops] */
  profiles: [number, number[]][];
  /** service id → [trip id, start second, profile], sorted by start */
  trips: Record<string, [string, number, number][]>;
}
export interface RouteInfo { id: string; short: string; long: string; type: number; color: string; text: string; dirs: { d: number; h: string; p: number }[] }
export interface Meta { feed: { version: string; start: string; end: string }; calendar: { id: string; days: number[]; start: string; end: string }[]; exceptions: { id: string; date: string; add: boolean }[]; builtAt: string }

/** One scheduled call of one trip at one stop. */
export interface Call {
  tripId: string; date: string; time: number; pattern: number; index: number; stopId: string; headsign: string; dir: number;
  /** Set when the search asked for trips that go on to another stop. */
  alight?: { index: number; stopId: string; time: number };
}
export interface TripStop { stopId: string; time: number; dist: number; seq: number }

export function activeServices(meta: Meta, date: string): Set<string> {
  const on = new Set<string>(), wd = weekday(date);
  for (const c of meta.calendar) if (c.days[wd] && date >= c.start && date <= c.end) on.add(c.id);
  for (const e of meta.exceptions) if (e.date === date) { if (e.add) on.add(e.id); else on.delete(e.id); }
  return on;
}

const cumulative = new WeakMap<number[], number[]>();
/** Seconds from the start of the trip to each stop. */
export function offsets(gaps: number[]): number[] {
  let c = cumulative.get(gaps);
  if (!c) { c = [0]; for (const g of gaps) c.push(c[c.length - 1] + g); cumulative.set(gaps, c); }
  return c;
}

/** Where a pattern calls at any of `board`, and later at any of `alight` when given. */
function boardings(file: RouteFile, p: Pattern, board: Set<string>, alight?: Set<string>) {
  const out: { i: number; j: number }[] = [];
  for (let i = 0; i < p.s.length; i++) {
    if (!board.has(file.stops[p.s[i]])) continue;
    if (!alight) { if (i < p.s.length - 1) out.push({ i, j: -1 }); continue; }
    for (let j = i + 1; j < p.s.length; j++) if (alight.has(file.stops[p.s[j]])) { out.push({ i, j }); break; }
  }
  // On a loop the boarding stop can come twice before the destination; the later one is the ride a planner means
  return alight ? out.filter((o, k) => !out.some((q, m) => m !== k && q.j === o.j && q.i > o.i)) : out;
}

/** Scheduled calls at a stop between two times, sorted. */
export function callsAt(meta: Meta, file: RouteFile, board: string[], from: number, to: number, alight?: string[]): Call[] {
  const b = new Set(board), a = alight && new Set(alight), out: Call[] = [];
  const where = file.patterns.map((p) => boardings(file, p, b, a));
  const first = torontoDate(from);
  for (const date of [addDays(first, -1), first, addDays(first, 1)]) {
    const day = serviceDayStart(date);
    if (day > to) break;
    for (const service of activeServices(meta, date)) for (const [tripId, start, prof] of file.trips[service] || []) {
      if (day + start > to) break;
      const [pi, gaps] = file.profiles[prof], spots = where[pi];
      if (!spots.length) continue;
      const off = offsets(gaps), p = file.patterns[pi];
      for (const { i, j } of spots) {
        const time = day + start + off[i];
        if (time < from || time > to) continue;
        out.push({ tripId, date, time, pattern: pi, index: i, stopId: file.stops[p.s[i]], headsign: p.h, dir: p.d, ...(j >= 0 && { alight: { index: j, stopId: file.stops[p.s[j]], time: day + start + off[j] } }) });
      }
    }
  }
  return out.sort((x, y) => x.time - y.time);
}

const tripIndex = new WeakMap<RouteFile, Map<string, [number, number]>>();
export function findTrip(file: RouteFile, tripId: string): { start: number; pattern: number; profile: number } | null {
  let m = tripIndex.get(file);
  if (!m) { m = new Map(); for (const list of Object.values(file.trips)) for (const [id, start, prof] of list) m.set(id, [start, prof]); tripIndex.set(file, m); }
  const t = m.get(tripId);
  return t ? { start: t[0], profile: t[1], pattern: file.profiles[t[1]][0] } : null;
}

/** Every stop of a trip with its scheduled time. Without a date, picks the service day whose times sit nearest `near`. */
export function tripStops(file: RouteFile, tripId: string, date: string | null, near = 0): TripStop[] {
  const t = findTrip(file, tripId);
  if (!t) return [];
  const p = file.patterns[t.pattern], off = offsets(file.profiles[t.profile][1]);
  let day: number;
  if (date) day = serviceDayStart(date);
  else {
    const today = torontoDate(near), mid = t.start + off[off.length - 1] / 2;
    day = [addDays(today, -1), today].map(serviceDayStart).reduce((a, b) => (Math.abs(b + mid - near) < Math.abs(a + mid - near) ? b : a));
  }
  return p.s.map((s, i) => ({ stopId: file.stops[s], time: day + t.start + off[i], dist: p.x[i], seq: p.q + i }));
}
