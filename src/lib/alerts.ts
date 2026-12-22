import type { Alert } from './gtfsrt.ts';

const EFFECT: Record<number, string> = { 1: 'No service', 2: 'Reduced service', 3: 'Delays', 4: 'Detour', 5: 'Extra service', 6: 'Service change', 7: 'Notice', 8: 'Notice', 9: 'Stop moved', 10: 'Notice', 11: 'Elevator or escalator' };
export const effectName = (a: Alert) => EFFECT[a.effect] ?? 'Notice';
/** Something that can change a trip today, against a long-running notice. */
export const isMajor = (a: Alert) => a.effect >= 1 && a.effect <= 4;
export const isAccess = (a: Alert) => a.effect === 11;
/** The TTC also sends surveys as alerts, marked "no effect" (10). */
export const isActive = (a: Alert, now: number) => a.effect !== 10 && (!a.periods.length || a.periods.some((p) => (!p.start || p.start <= now) && (!p.end || p.end >= now)));

/** Alerts that touch a ride: a whole-route alert always does; "route 47 at stop 5220" does only if the ride uses that stop,
 *  except detours and closures, which can hold up the vehicle before it reaches you. */
export function alertsFor(alerts: Alert[], route: string, stopIds: string[], now: number): Alert[] {
  const on = new Set(stopIds);
  return alerts.filter((a) => isActive(a, now) && !isAccess(a) && a.entities.some((e) => (e.route === route && (!e.stop || on.has(e.stop) || isMajor(a))) || (!e.route && !!e.stop && on.has(e.stop))));
}
export function alertsAtStop(alerts: Alert[], stopId: string, routes: string[], now: number): Alert[] {
  return alerts.filter((a) => isActive(a, now) && a.entities.some((e) => e.stop === stopId || (!e.stop && routes.includes(e.route))));
}
