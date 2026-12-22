import type { Alert } from './gtfsrt.ts';

const EFFECT: Record<number, string> = { 1: 'No service', 2: 'Reduced service', 3: 'Delays', 4: 'Detour', 5: 'Extra service', 6: 'Service change', 7: 'Notice', 8: 'Notice', 9: 'Stop moved', 10: 'Notice', 11: 'Elevator or escalator' };
const NAMED: Record<string, number> = { NO_SERVICE: 1, REDUCED_SERVICE: 2, SIGNIFICANT_DELAYS: 3, DETOUR: 4, ADDITIONAL_SERVICE: 5, MODIFIED_SERVICE: 6, OTHER_EFFECT: 7, STOP_MOVED: 9, NO_EFFECT: 10, ACCESSIBILITY_ISSUE: 11 };
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '–', rsquo: '’', lsquo: '‘' };
/** Calgary writes its alerts as HTML. They are shown as plain text, so nothing in them can run. */
const plain = (s: string) => (!/<\w/.test(s) ? s : s.replace(/<li[^>]*>\s*/gi, '\n• ').replace(/<\/?(p|ul|ol|br|div|h\d)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')).replace(/&(?:#(\d+)|(\w+));/g, (m, n, w) => (n ? String.fromCodePoint(+n) : ENTITY[w] ?? m)).split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
/** Gives every agency's alert the same shape: the effect, one line that says what happens, and the rest below it. */
export function readAlert(a: Alert): Alert {
  const named = /data-effect="(\w+)"/.exec(a.description)?.[1], effect = (named && NAMED[named]) || a.effect; let header = plain(a.header), description = plain(a.description);
  // Calgary has no header at all, and Mississauga's is only the route's name
  if (description && (!header || /^\d+[A-Z]?(?: [A-Z][\w.'’-]*)+$/.test(header))) {
    const first = /^.{20,}?[a-z\d)]{2,}\.(?=\s|$)/.exec(description.split('\n')[0])?.[0] ?? description.split('\n')[0]; header = first; description = description.slice(first.length).trim();
  }
  // "Detour. Detour - Construction" says it twice
  const twice = new RegExp(`^${EFFECT[effect]}(?: on| of)?(?:\\s*[-–:])?\\s+(?=\\S)`, 'i'); return { ...a, effect, header: header.replace(twice, '').replace(/^\p{Ll}/u, (c) => c.toUpperCase()), description };
}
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
