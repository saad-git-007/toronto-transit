// What a route is doing right now: where each vehicle is along the line, how far apart they are, and which are bunched.
// The bunching rule (same route and direction, within 300 m, both moving) and measuring gaps along the route come from
// ttc-live by Amir Patel, MIT licence. See NOTICE.md.
import type { TripUpdate, Vehicle } from './gtfsrt.ts';
import { freshUpdate, isRail, type Live } from './live.ts';
import { callsAt, findTrip, offsets, tripStops, type Meta, type RouteFile } from './schedule.ts';
import { pointAt, project, shapeOf } from './shape.ts';

export const BUNCHED_METRES = 300;
const OFF_LINE_METRES = 400;

export interface Placed {
  id: string; tripId: string; headsign: string; lat: number; lon: number; bearing: number | null; along: number; age: number;
  estimated: boolean; occupancy: number | null; bunched: boolean; next: string; speed: number | null;
}
export interface Gap { ahead: string; behind: string; metres: number; seconds: number; fromStop: string; toStop: string; long: boolean }
export interface RouteView { placed: Placed[]; offLine: Vehicle[]; gaps: Gap[]; headway: number | null; pattern: number; stops: { id: string; along: number }[]; length: number }

export const mainPattern = (file: RouteFile, dir: number) => {
  let best = -1;
  file.patterns.forEach((p, i) => { if (p.d === dir && (best < 0 || p.n > file.patterns[best].n)) best = i; });
  return best;
};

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

export function routeView(meta: Meta, file: RouteFile, dir: number, live: Live, now: number): RouteView {
  const pi = mainPattern(file, dir), p = file.patterns[pi];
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
      placed.push({ id: u.vehicleId || u.tripId, tripId: u.tripId, headsign: file.patterns[at.pattern].h, lat: at.lat, lon: at.lon, bearing: null, along: project(shape, at.lat, at.lon).along, age: now - live.subwayAt, estimated: true, occupancy: null, bunched: false, next: at.next, speed: null });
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
  const heads = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b), headway = heads.length ? heads[heads.length >> 1] : null;
  const terminal = (d: number) => d < BUNCHED_METRES || d > shape.length - BUNCHED_METRES, moving = (x: Placed) => x.speed === null || x.speed > 0.5;
  const gaps: Gap[] = [];
  for (let i = 1; i < placed.length; i++) {
    const a = placed[i - 1], b = placed[i], metres = a.along - b.along, seconds = Math.round(secondsAt(a.along) - secondsAt(b.along));
    if (metres < BUNCHED_METRES && !terminal(a.along) && !terminal(b.along) && moving(a) && moving(b) && !a.estimated) a.bunched = b.bunched = true;
    gaps.push({ ahead: a.id, behind: b.id, metres, seconds, fromStop: nextStop(b.along), toStop: nextStop(a.along), long: !!headway && seconds > Math.max(headway * 1.75, headway + 240) });
  }
  return { placed, offLine, gaps, headway, pattern: pi, stops, length: shape.length };
}
