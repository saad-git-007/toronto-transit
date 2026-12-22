// Turns the planner's itineraries into three or four options worth comparing, re-timed with live vehicles.
import type { Alert } from './gtfsrt.ts';
import { alertsFor } from './alerts.ts';
import { boardable, resolveCalls, type Live, type LiveCall } from './live.ts';
import { matchLeg, type Match, type StopLookup } from './match.ts';
import type { Itinerary, Leg } from './planner.ts';
import type { Meta, RouteFile } from './schedule.ts';

/** A minute to spare at the first stop. */
const BUFFER = 60;
/** Less than this between getting off and the next vehicle is a tight transfer. */
export const TIGHT = 120;

export interface Ride {
  leg: Leg; match: Match; chosen: LiveCall | null;
  /** Vehicles you could catch, soonest first; the first is `chosen`. */
  catchable: LiveCall[];
  arriveAtStop: number; board: number; alight: number; wait: number; tight: boolean; outside: boolean; alerts: Alert[];
}
export interface Option {
  id: string; it: Itinerary; rides: Ride[]; leaveAt: number; arriveAt: number; walkSeconds: number; transfers: number; waitOutside: number;
  /** The first ride's time comes from a live vehicle. */
  live: boolean; labels: string[]; alerts: Alert[]; tight: Ride | null; uncertain: boolean;
}

/** Same routes between the same stops: how a starred option is recognised next time. */
export const signature = (it: Itinerary) => it.legs.filter((l) => !l.walk).map((l) => `${l.routeId}:${l.from.stopId}-${l.to.stopId}`).join('|') || 'walk';
/** Same routes in the same order. Two ways to change between the same vehicles are one option, not two. */
const kind = (id: string) => id.split('|').map((x) => x.split(':')[0]).join('|');
const sheltered = (l: Leg) => /\b(station|terminal|GO)\b/i.test(l.from.name) || /SUBWAY|RAIL/.test(l.mode);

export interface Context { meta: Meta; files: Map<string, RouteFile>; live: Live; stops?: StopLookup; alerts: Alert[]; now: number }
const matches = new WeakMap<Leg, { m: Match; file: RouteFile }>();
export function matchOf(leg: Leg, c: Context): Match {
  const file = c.files.get(leg.routeId);
  if (!file) return { level: 'none', call: null, off: 0, nearby: [], reason: 'No schedule for this route' };
  const hit = matches.get(leg);
  if (hit?.file === file) return hit.m;
  const m = matchLeg(leg, c.meta, file, c.stops);
  matches.set(leg, { m, file });
  return m;
}

/** Walks through the trip with live times. `ready` is the earliest you can set off. */
export function retime(it: Itinerary, c: Context, ready: number, fromLeg = 0): Option {
  let t = ready, walked = 0, first = true;
  const rides: Ride[] = [];
  let leaveAt = Math.max(ready, it.start), walkBefore = 0;
  for (const leg of it.legs.slice(fromLeg)) {
    if (leg.walk) { t += leg.end - leg.start; walked += leg.end - leg.start; if (first) walkBefore += leg.end - leg.start; continue; }
    const match = matchOf(leg, c), file = c.files.get(leg.routeId);
    const catchable = file ? resolveCalls(match.nearby, file, c.live, c.now, [match.call?.stopId ?? leg.from.stopId], [match.call?.alight?.stopId ?? leg.to.stopId]).filter((x) => boardable(x, c.now) && x.time >= t).sort((a, b) => a.time - b.time) : [];
    const chosen = catchable[0] ?? null;
    const board = chosen ? chosen.time : Math.max(t, leg.start), alight = chosen ? chosen.alightTime : board + leg.end - leg.start;
    if (first) leaveAt = Math.max(ready, board - walkBefore - BUFFER);
    const at = first ? leaveAt + walkBefore : t, wait = Math.max(0, board - at);
    const outside = !sheltered(leg);
    rides.push({ leg, match, chosen, catchable, arriveAtStop: at, board, alight, wait, tight: !first && wait < TIGHT, outside, alerts: alertsFor(c.alerts, leg.routeId, [leg.from.stopId, leg.to.stopId], c.now) });
    t = alight; first = false;
  }
  if (first) leaveAt = Math.max(ready, it.start);
  const arriveAt = first ? leaveAt + walked : t;
  const alerts = [...new Map(rides.flatMap((r) => r.alerts).map((a) => [a.id, a])).values()];
  return { id: signature(it), it, rides, leaveAt, arriveAt, walkSeconds: walked, transfers: Math.max(0, rides.length - 1), waitOutside: rides.reduce((s, r) => s + (r.outside ? r.wait : 0), 0), live: !!rides[0]?.chosen?.live, labels: [], alerts, tight: rides.find((r) => r.tight) ?? null, uncertain: rides.some((r) => r.match.level !== 'sure') };
}

/** The schedule is known, and none of its vehicles around that time can still be caught: this way is closed. */
export const missed = (o: Option) => o.rides.some((r) => !r.chosen && r.match.nearby.length > 0);

const LATER = 15 * 60;
/** Best three or four, each labelled with what it is best at. A pinned option is always kept, and first. Those in `shown` are
 *  on the screen already: they stay while they are still worth taking, so that nobody loses the card they are reading. */
export function rank(all: Option[], pinned?: string, { max = 4, shown = [], arriveBy = false }: { max?: number; shown?: string[]; arriveBy?: boolean } = {}): Option[] {
  // To arrive by a time, the best way is the one that lets you leave last
  const late = (o: Option) => (arriveBy ? -o.leaveAt : o.arriveAt), held = new Set(shown), best = new Map<string, Option>();
  const first = (a: Option, b: Option) => late(a) - (held.has(a.id) ? 120 : 0) - late(b) + (held.has(b.id) ? 120 : 0);
  for (const o of all) { const k = o.id === pinned ? o.id : kind(o.id), b = best.get(k); if (!b || (b.id === o.id ? late(o) < late(b) : first(o, b) < 0)) best.set(k, o); }
  const list = [...best.values()].map((o) => ({ ...o, labels: [] as string[] })).sort((a, b) => late(a) - late(b) || a.walkSeconds - b.walkSeconds);
  if (!list.length) return [];
  const soonest = late(list[0]);
  // Nobody waits a quarter of an hour for a trip that also gets in that much later, unless it has fewer changes or clearly less walking
  // Nor for one that is no better in any way
  const worse = (o: Option, u: Option) => u.leaveAt >= o.leaveAt && u.arriveAt <= o.arriveAt && u.walkSeconds <= o.walkSeconds && u.transfers <= o.transfers && u.waitOutside <= o.waitOutside && (u.arriveAt < o.arriveAt || u.leaveAt > o.leaveAt || u.transfers < o.transfers);
  const beaten = (o: Option) => !held.has(o.id) && list.some((u) => worse(o, u) || (() => { const [a, b] = arriveBy ? [o, u] : [u, o]; return b.leaveAt - a.leaveAt >= LATER && b.arriveAt - a.arriveAt >= LATER && o.transfers >= u.transfers && o.walkSeconds > u.walkSeconds - 180; })());
  // An option that gets in 45 minutes later is no option, unless it is the starred one
  const pool = list.filter((o) => (late(o) - soonest <= 45 * 60 && !beaten(o)) || o.id === pinned);
  const low = (f: (o: Option) => number, margin: number) => {
    const sorted = [...pool].sort((a, b) => f(a) - f(b) || late(a) - late(b));
    // Only worth a label if it really beats the next best
    return sorted.length > 1 && f(sorted[1]) - f(sorted[0]) >= margin ? sorted[0] : null;
  };
  pool[0].labels.push(arriveBy ? 'Leaves last' : 'Arrives first');
  low((o) => o.walkSeconds, 60)?.labels.push('Least walking');
  low((o) => o.waitOutside, 60)?.labels.push('Least waiting outside');
  low((o) => o.transfers, 1)?.labels.push('Fewest transfers');
  const keep = new Set(pool.filter((o) => o.labels.length || o.id === pinned || held.has(o.id)));
  for (const o of pool) if (keep.size < max) keep.add(o);
  const out = pool.filter((o) => keep.has(o)), pin = out.find((o) => o.id === pinned);
  return (pin ? [pin, ...out.filter((o) => o !== pin)] : out).slice(0, Math.max(max, shown.length + 1));
}
