// Joins the schedule with the live feeds. One rule matters more than the rest: a time is only called live when a
// fresh feed predicted it and it has not already passed. Everything else is a scheduled time and says so.
import type { TripUpdate, Vehicle } from './gtfsrt.ts';
import { CANCELED } from './gtfsrt.ts';
import { callsAt, findTrip, type Call, type Meta, type RouteFile } from './schedule.ts';

/** Seconds after which a whole feed, or one vehicle's report, no longer counts as live. */
export const FEED_MAX_AGE = 120;
export const REPORT_MAX_AGE = 240;
/** A prediction this far in the past means the vehicle has gone. */
export const PASSED = 30;

export interface Live {
  trips: Map<string, TripUpdate>; byTrip: Map<string, Vehicle>; byId: Map<string, Vehicle>;
  /** When the TTC made each feed; 0 when there is none yet. */
  tripsAt: number; vehiclesAt: number; subwayAt: number;
}
export const noLive = (): Live => ({ trips: new Map(), byTrip: new Map(), byId: new Map(), tripsAt: 0, vehiclesAt: 0, subwayAt: 0 });

const SUBWAY = new Set(['1', '2', '4', '5', '6']);
export const isRail = (route: string) => SUBWAY.has(route);

export type CallState =
  | 'running'   // live, and its vehicle is on this trip
  | 'upcoming'  // live, but its vehicle is still finishing another trip
  | 'scheduled' // timetable only
  | 'passed' | 'cancelled' | 'skipped';

export interface LiveCall {
  call: Call; route: string; time: number; live: boolean; state: CallState;
  vehicle: Vehicle | null; vehicleId: string; alightTime: number;
  /** Live minus scheduled, in seconds; 0 for scheduled times. */
  delay: number;
}

/** The update for a trip if it is fresh enough to use. */
export function freshUpdate(live: Live, tripId: string, route: string, now: number): TripUpdate | null {
  const u = live.trips.get(tripId);
  if (!u) return null;
  const feedAt = isRail(route) ? live.subwayAt : live.tripsAt;
  if (now - feedAt > FEED_MAX_AGE) return null;
  if (u.timestamp && now - u.timestamp > REPORT_MAX_AGE) return null;
  return u;
}

function predicted(u: TripUpdate, stopId: string, seq: number) {
  const same = u.stops.filter((s) => s.stopId === stopId);
  return same.length > 1 ? same.reduce((a, b) => (Math.abs(b.seq - seq) < Math.abs(a.seq - seq) ? b : a)) : same[0];
}

export function resolveCall(call: Call, file: RouteFile, live: Live, now: number): LiveCall {
  const route = file.id, p = file.patterns[call.pattern];
  const base: LiveCall = { call, route, time: call.time, live: false, state: 'scheduled', vehicle: null, vehicleId: '', alightTime: call.alight?.time ?? 0, delay: 0 };
  const u = freshUpdate(live, call.tripId, route, now);
  if (!u) return base;
  if (u.relationship === CANCELED) return { ...base, state: 'cancelled' };
  const v = live.byTrip.get(call.tripId) ?? null;
  const at = predicted(u, call.stopId, p ? p.q + call.index : call.index);
  // Trip ids repeat every day, so a prediction hours from this call belongs to another day's run
  if (at?.time && Math.abs(at.time - call.time) > 3 * 3600) return base;
  base.vehicleId = u.vehicleId; base.vehicle = v;
  if (at?.skipped) return { ...base, state: 'skipped' };
  if (!at?.time) {
    const first = u.stops.find((s) => s.time);
    const gone = v && first && p && first.seq > p.q + call.index;
    return gone ? { ...base, state: 'passed' } : base;
  }
  if (at.time < now - PASSED) return { ...base, time: at.time, state: 'passed' };
  const delay = at.time - call.time;
  let alightTime = base.alightTime ? base.alightTime + delay : 0;
  if (call.alight) { const z = predicted(u, call.alight.stopId, p ? p.q + call.alight.index : 0); if (z?.time && z.time > at.time) alightTime = z.time; }
  return { ...base, time: at.time, live: true, state: v || isRail(route) ? 'running' : 'upcoming', alightTime, delay };
}

export const boardable = (c: LiveCall, now: number) => c.state !== 'passed' && c.state !== 'cancelled' && c.state !== 'skipped' && (c.live || c.time >= now - PASSED);

/** Next arrivals at a stop: every scheduled call with live times laid over it, plus extra trips only the live feed knows. */
export function arrivalsAt(meta: Meta, files: RouteFile[], stopIds: string[], live: Live, now: number, horizon = 90 * 60, alight?: string[]): LiveCall[] {
  const out: LiveCall[] = [];
  for (const file of files) {
    // Look back 45 minutes: a late vehicle's scheduled time has already gone by
    for (const call of callsAt(meta, file, stopIds, now - 45 * 60, now + horizon, alight)) {
      const c = resolveCall(call, file, live, now);
      if (c.state === 'cancelled' ? c.time > now - 60 : boardable(c, now)) out.push(c);
    }
    if (alight) continue;
    for (const u of live.trips.values()) {
      if (u.routeId !== file.id || findTrip(file, u.tripId) || !freshUpdate(live, u.tripId, file.id, now)) continue;
      const s = u.stops.find((x) => stopIds.includes(x.stopId) && x.time >= now - PASSED && x.time <= now + horizon);
      if (!s || s === u.stops[u.stops.length - 1]) continue;
      const v = live.byTrip.get(u.tripId) ?? null;
      const like = file.patterns.find((p) => p.s.some((k) => file.stops[k] === s.stopId));
      out.push({ call: { tripId: u.tripId, date: '', time: s.time, pattern: -1, index: s.seq, stopId: s.stopId, headsign: like?.h ?? '', dir: like?.d ?? 0 }, route: file.id, time: s.time, live: true, state: v ? 'running' : 'upcoming', vehicle: v, vehicleId: u.vehicleId, alightTime: 0, delay: 0 });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** How many stops the vehicle still has to serve before this call; null when unknown. */
export function stopsAway(c: LiveCall, live: Live): number | null {
  const u = live.trips.get(c.call.tripId);
  if (!u || !c.live || c.state !== 'running') return null;
  const target = u.stops.find((s) => s.stopId === c.call.stopId && s.time >= c.time - 1);
  if (!target) return null;
  const from = c.vehicle?.seq || u.stops[0].seq;
  return Math.max(0, target.seq - from);
}

export interface Headsign { heading: string; branch: string; towards: string }
/** "South - 63A Ossington towards Liberty Village" → South, 63A, Liberty Village */
export function headsign(text: string): Headsign {
  const m = /^(?:(\w+)\s+-\s+)?(.*?)(?:\s+(?:towards|to)\s+(.*))?$/i.exec(text.trim());
  const branch = /^(\d+[A-Z]?)\b/.exec(m?.[2] ?? '')?.[1] ?? '';
  return { heading: m?.[1] ?? '', branch, towards: (m?.[3] ?? m?.[2] ?? text).replace(/ Station$/i, ' Station') };
}

export const OCCUPANCY = ['Empty', 'Many seats', 'Few seats', 'Standing room', 'Crowded', 'Full', 'Not boarding'];
/** How solid a position should look: full for the first 30 s, then fading. Never fully gone while it is shown. */
export const freshness = (age: number) => Math.max(0.35, Math.min(1, 1 - (age - 30) / 240));
export const ageText = (s: number) => (s < 0 ? 'now' : s < 60 ? `${Math.round(s)} s old` : `${Math.round(s / 60)} min old`);
