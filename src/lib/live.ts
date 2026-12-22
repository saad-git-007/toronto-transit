// Joins the schedule with the live feeds. One rule matters more than the rest: a time is only called live when a
// fresh feed predicted it and it has not already passed. Everything else is a scheduled time and says so.
import type { StopPrediction, TripUpdate, Vehicle } from './gtfsrt.ts';
import { CANCELED } from './gtfsrt.ts';
import { agencyOf, ownId } from './regions.ts';
import { callsAt, findTrip, tripStops, type Call, type Meta, type Pattern, type RouteFile } from './schedule.ts';

/** Seconds after which a whole feed, or one vehicle's report, no longer counts as live. */
export const FEED_MAX_AGE = 120;
export const REPORT_MAX_AGE = 240;
/** A prediction this far in the past means the vehicle has gone. */
export const PASSED = 30;

export interface Live {
  trips: Map<string, TripUpdate>; byTrip: Map<string, Vehicle>; byId: Map<string, Vehicle>;
  /** When each agency made each feed, such as `yrt/trips`. Missing when there is none yet. */
  at: Record<string, number>;
}
export const noLive = (): Live => ({ trips: new Map(), byTrip: new Map(), byId: new Map(), at: {} });

const BY_TIMES = new Set(['1', '2', '4', '5', '6', 'cal.201', 'cal.202']);
/** Trains whose agency sends arrival times but no positions: the TTC's numbered lines and Calgary's CTrain. */
export const isRail = (route: string) => BY_TIMES.has(route);
/** When the times for this route were made. The TTC keeps its numbered lines in a feed of their own. */
export const timesAt = (live: Live, route: string) => live.at[agencyOf(route) === 'ttc' && isRail(route) ? 'ttc/subway' : agencyOf(route) + '/trips'] ?? 0;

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
  if (now - timesAt(live, route) > FEED_MAX_AGE) return null;
  if (u.timestamp && now - u.timestamp > REPORT_MAX_AGE) return null;
  return u;
}

/** When you can still get on. */
const leaves = (s: StopPrediction) => s.leaves ?? s.time;
/** Where in its trip each prediction belongs. A loop calls at one stop twice, and then the stop alone does not say which call is
 *  meant. The feed's own numbers do; where it has none, the stops left to serve are the end of the trip. */
function placesOf(u: TripUpdate, file: RouteFile, p: Pattern): number[] {
  const ids = p.s.map((k) => file.stops[k]); let end = ids.length;
  const out = u.stops.map(() => -1);
  for (let i = u.stops.length - 1; i >= 0; i--) {
    const s = u.stops[i], spots = ids.flatMap((id, k) => (id === s.stopId ? [k] : []));
    if (!spots.length) continue;
    out[i] = s.seq ? spots.reduce((a, b) => (Math.abs(b - (s.seq - p.q)) < Math.abs(a - (s.seq - p.q)) ? b : a)) : spots.filter((k) => k < end).pop() ?? spots[0];
    end = out[i];
  }
  return out;
}

/** The TTC gives its subway trains trip numbers out of order: the line, the way and the stops are right, but the number is that of a
 *  train due minutes or hours from then. So these trains are known by station and time, never by number. */
const unnumbered = (route: string) => agencyOf(route) === 'ttc' && isRail(route);

export function resolveCall(call: Call, file: RouteFile, live: Live, now: number): LiveCall {
  const route = file.id, p = file.patterns[call.pattern];
  const base: LiveCall = { call, route, time: call.time, live: false, state: 'scheduled', vehicle: null, vehicleId: '', alightTime: call.alight?.time ?? 0, delay: 0 };
  const u = unnumbered(route) ? null : freshUpdate(live, call.tripId, route, now);
  if (!u) return base;
  if (u.relationship === CANCELED) return { ...base, state: 'cancelled' };
  const v = live.byTrip.get(call.tripId) ?? null, places = p ? placesOf(u, file, p) : [];
  const at = p ? u.stops[places.indexOf(call.index)] : u.stops.find((s) => s.stopId === call.stopId);
  // Trip ids repeat every day, so a prediction hours from this call belongs to another day's run
  if (at?.time && Math.abs(leaves(at) - call.time) > 3 * 3600) return base;
  base.vehicleId = u.vehicleId; base.vehicle = v;
  if (at?.skipped) return { ...base, state: 'skipped' };
  if (!at?.time) {
    // A vehicle's list starts at its next stop. The CTrain sends no positions, so for a train the list is the only sign
    const i = u.stops.findIndex((s) => s.time), beyond = i >= 0 && places[i] > call.index && Math.abs(u.stops[i].time - call.time) <= 3 * 3600;
    return beyond && (isRail(route) || v) ? { ...base, state: 'passed' } : base;
  }
  const time = leaves(at);
  if (time < now - PASSED) return { ...base, time, state: 'passed' };
  const delay = time - call.time;
  let alightTime = base.alightTime ? base.alightTime + delay : 0;
  if (call.alight) { const z = u.stops[places.indexOf(call.alight.index)]; if (z?.time && z.time > time) alightTime = z.time; }
  return { ...base, time, live: true, state: v || isRail(route) ? 'running' : 'upcoming', alightTime, delay };
}

/** Scheduled calls with the live times laid over them. `board` and `alight` are the stops they were asked for. */
export function resolveCalls(calls: Call[], file: RouteFile, live: Live, now: number, board: string[], alight?: string[]): LiveCall[] {
  const all = calls.map((c) => resolveCall(c, file, live, now));
  if (!unnumbered(file.id)) return all;
  const trains: LiveCall[] = [];
  for (const u of live.trips.values()) {
    const t = u.routeId === file.id && u.relationship !== CANCELED && freshUpdate(live, u.tripId, file.id, now) && findTrip(file, u.tripId); if (!t) continue;
    const p = file.patterns[t.pattern], places = placesOf(u, file, p), i = u.stops.findIndex((s, n) => board.includes(s.stopId) && s.time && !s.skipped && places[n] >= 0 && places[n] < p.s.length - 1); if (i < 0) continue;
    const s = u.stops[i], k = places[i], j = alight ? p.s.findIndex((x, n) => n > k && alight.includes(file.stops[x])) : -1; if (alight && j < 0) continue;
    const run = tripStops(file, u.tripId, null, now), z = j < 0 ? undefined : u.stops[places.indexOf(j)];
    trains.push({ call: { tripId: u.tripId, date: '', time: s.time, pattern: t.pattern, index: k, stopId: s.stopId, headsign: p.h, dir: p.d, ...(j >= 0 && { alight: { index: j, stopId: file.stops[p.s[j]], time: s.time + run[j].time - run[k].time } }) }, route: file.id, time: leaves(s), live: true, state: leaves(s) < now - PASSED ? 'passed' : 'running', vehicle: null, vehicleId: u.vehicleId, alightTime: j < 0 ? 0 : z?.time && z.time > s.time ? z.time : s.time + run[j].time - run[k].time, delay: 0 });
  }
  // The feed looks only a few stations ahead. The timetable takes over after the last train it knows, a little over half a gap later
  return [...trains, ...all.filter((c) => {
    const last = Math.max(0, ...trains.filter((x) => x.call.stopId === c.call.stopId).map((x) => x.time)), times = calls.filter((x) => x.stopId === c.call.stopId).map((x) => x.time), gaps = times.slice(1).map((x, n) => x - times[n]).filter(Boolean).sort((a, b) => a - b);
    return !last || c.time > last + 0.6 * (gaps[gaps.length >> 1] ?? 300);
  })];
}

export const boardable = (c: LiveCall, now: number) => c.state !== 'passed' && c.state !== 'cancelled' && c.state !== 'skipped' && (c.live || c.time >= now - PASSED);

/** Next arrivals at a stop: every scheduled call with live times laid over it, plus extra trips only the live feed knows. */
export function arrivalsAt(meta: Meta, files: RouteFile[], stopIds: string[], live: Live, now: number, horizon = 90 * 60, alight?: string[]): LiveCall[] {
  const out: LiveCall[] = [];
  for (const file of files) {
    // Look back 45 minutes: a late vehicle's scheduled time has already gone by
    for (const c of resolveCalls(callsAt(meta, file, stopIds, now - 45 * 60, now + horizon, alight), file, live, now, stopIds, alight)) {
      if (c.state === 'cancelled' ? c.time > now - 60 : boardable(c, now)) out.push(c);
    }
    const listed = new Set(out.map((c) => c.call.tripId));
    for (const u of live.trips.values()) {
      if (u.routeId !== file.id || listed.has(u.tripId) || !freshUpdate(live, u.tripId, file.id, now)) continue;
      if (findTrip(file, u.tripId)) {
        // Later than the look back. Rare, but that bus is still coming
        if (unnumbered(file.id) || !u.stops.some((x) => stopIds.includes(x.stopId) && leaves(x) >= now - PASSED)) continue;
        const call = callsAt(meta, file, stopIds, now - 3 * 3600, now - 45 * 60, alight).filter((x) => x.tripId === u.tripId).pop(), c = call && resolveCall(call, file, live, now);
        if (c?.live && c.time <= now + horizon) out.push(c);
        continue;
      }
      if (alight) continue;
      const s = u.stops.find((x) => stopIds.includes(x.stopId) && leaves(x) >= now - PASSED && x.time <= now + horizon);
      if (!s || s === u.stops[u.stops.length - 1]) continue;
      const v = live.byTrip.get(u.tripId) ?? null;
      const like = file.patterns.find((p) => p.s.some((k) => file.stops[k] === s.stopId));
      out.push({ call: { tripId: u.tripId, date: '', time: s.time, pattern: -1, index: s.seq, stopId: s.stopId, headsign: like?.h ?? '', dir: like?.d ?? 0 }, route: file.id, time: leaves(s), live: true, state: v ? 'running' : 'upcoming', vehicle: v, vehicleId: u.vehicleId, alightTime: 0, delay: 0 });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** The train or bus you got on. The TTC gives its subway trains new trip numbers on the way, so there the train's own number counts. */
export function rideOf(live: Live, route: string, trip: string, vehicle = ''): TripUpdate | undefined {
  const own = live.trips.get(trip), same = (u: TripUpdate) => u.routeId === route && u.vehicleId === vehicle;
  return unnumbered(route) && vehicle ? (own && same(own) ? own : [...live.trips.values()].find(same)) : own;
}

/** The number painted on a vehicle, which is the one a rider can see. Empty when the feed has only a long code. */
export const vehicleName = (id: string, live: Live, trip = '') => { const n = live.byId.get(id)?.label ?? live.trips.get(trip)?.vehicleLabel ?? ownId(id); return n.length > 8 ? '' : n; };

/** How many stops the vehicle still has to serve before this call; null when unknown. */
export function stopsAway(c: LiveCall, live: Live): number | null {
  const u = live.trips.get(c.call.tripId);
  if (!u || !c.live || c.state !== 'running') return null;
  const target = u.stops.findIndex((s) => s.stopId === c.call.stopId && leaves(s) >= c.time - 1);
  if (target < 0) return null;
  // Counted from the times, because some agencies send no stop numbers and others number them their own way
  const made = u.timestamp || timesAt(live, c.route);
  return u.stops.slice(0, target).filter((s) => !s.skipped && s.time >= made).length;
}

export { headsign, type Headsign } from './names.ts';

export const OCCUPANCY = ['Empty', 'Many seats', 'Few seats', 'Standing room', 'Crowded', 'Full', 'Not boarding'];
/** How solid a position should look: full for the first 30 s, then fading. Never fully gone while it is shown. */
export const freshness = (age: number) => Math.max(0.35, Math.min(1, 1 - (age - 30) / 240));
export const ageText = (s: number) => (s < 0 ? 'now' : s < 60 ? `${Math.round(s)} s old` : `${Math.round(s / 60)} min old`);
