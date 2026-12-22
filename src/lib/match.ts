// Finds the scheduled trip a planned leg refers to. A planner's trip ids are not the agency's, so the match is made on
// route, boarding stop, destination stop (which fixes the direction) and the closest scheduled time.
import { callsAt, type Call, type Meta, type RouteFile } from './schedule.ts';
import type { Leg } from './planner.ts';

/** Planner times are whole minutes, so a true match can sit up to a minute away. */
export const EXACT = 60;
export const WINDOW = 20 * 60;

export interface Match {
  /** sure: one trip fits. unsure: something fits, but another trip fits nearly as well or the time is off. none: nothing runs there. */
  level: 'sure' | 'unsure' | 'none';
  call: Call | null;
  /** Planned minus scheduled, in seconds. */
  off: number;
  /** Trips on this ride around the planned time, best guess included, in time order. */
  nearby: Call[];
  reason: string;
}

export interface StopLookup { near(lat: number, lon: number, metres: number, routeId: string): string[] }

export function matchLeg(leg: Leg, meta: Meta, file: RouteFile, stops?: StopLookup): Match {
  const none = (reason: string): Match => ({ level: 'none', call: null, off: 0, nearby: [], reason });
  const find = (b: string[], a: string[]) => callsAt(meta, file, b, leg.start - WINDOW, leg.start + WINDOW, a);
  let nearby = find([leg.from.stopId], [leg.to.stopId]), moved = false;
  if (!nearby.length && stops) {
    // The two schedules can disagree on a stop's id after it moves, so try the stops beside it
    const b = stops.near(leg.from.lat, leg.from.lon, 90, file.id), a = stops.near(leg.to.lat, leg.to.lon, 90, file.id);
    if (b.length && a.length) { nearby = find(b, a); moved = nearby.length > 0; }
  }
  if (!nearby.length) return none('No scheduled trip on this route calls at both stops around that time');
  const ride = leg.end - leg.start;
  // Closest boarding time wins; two trips seconds apart are told apart by how long the ride takes
  const score = (c: Call) => Math.abs(c.time - leg.start) + Math.min(120, Math.abs(c.alight!.time - c.time - ride)) * 0.5;
  const ranked = [...nearby].sort((x, y) => score(x) - score(y));
  const [best, second] = ranked, off = leg.start - best.time;
  if (Math.abs(off) > EXACT) return { level: 'unsure', call: best, off, nearby, reason: 'The planned time is not in the current schedule' };
  if (second && score(second) - score(best) < 30) return { level: 'unsure', call: best, off, nearby, reason: 'Two trips fit equally well' };
  return { level: moved ? 'unsure' : 'sure', call: best, off, nearby, reason: moved ? 'The stop has moved in the current schedule' : 'One trip fits' };
}
