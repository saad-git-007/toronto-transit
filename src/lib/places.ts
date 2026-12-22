// Finds places by name: orders what the address service answers, and searches the stops already on this device,
// which works offline and knows the agencies that service leaves out.
import { LANDMARKS } from './landmarks.ts';
import { isRail } from './live.ts';
import { AGENCIES, agencyOf, ownId } from './regions.ts';
import { metresBetween, type Stop } from './stops.ts';
import type { Place } from './planner.ts';

const SHORT: Record<string, string> = Object.fromEntries(Object.entries({ st: 'str stre stree street', av: 'ave aven avenu avenue', rd: 'roa road', dr: 'driv drive', centre: 'center', blvd: 'boulevard bv bl', pkwy: 'parkway pky', cres: 'crescent', hwy: 'highway', tr: 'trail', station: 'stn' }).flatMap(([to, all]) => all.split(' ').map((w) => [w, to])));
/** Lower case, no accents, and one spelling for each kind of street. 16th Ave is "16th Av" in York Region and "16 Av" in Calgary. */
export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[-/–,]/g, ' ').replace(/[^\w\s]/g, '').split(/\s+/).filter(Boolean).map((w) => SHORT[w] ?? w.replace(/^(\d+)(?:st|nd|rd|th)$/, '$1')).join(' ');
/** Without the words that join a corner's two streets. */
const words = (s: string) => { const l = norm(s).split(' ').filter(Boolean), k = l.filter((w) => w !== 'and' && w !== 'at'); return k.length ? k : l; };
const known = new Map<string, string[]>();
/** The same for a stop's name. There are 27,000, and every letter typed goes through them all. */
const stopWords = (name: string) => { let w = known.get(name); if (!w) known.set(name, (w = words(name))); return w; };
/** A number has to be the whole number, so that 4 St does not find 45 St, except the last one, which may not be finished. */
const fits = (w: string, h: string, last: boolean) => (/^\d+$/.test(w) && !last ? h === w : h.startsWith(w));
/** The same word but for one slip: a letter missing, added, wrong or swapped. Only in longer words, where that is no other word. */
function slip(a: string, b: string): boolean {
  if (a.length < 5 || Math.abs(a.length - b.length) > 1 || /\d/.test(a)) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}
/** "Ossington Station - Westbound Platform" → "Ossington Station": one entry for a station, not one for each platform. */
export const baseName = (name: string) => name.replace(/ - .*$/, '').replace(/,? (?:north|south|east|west)bound$/i, '').replace(/ (?:at )?(?:bus )?(?:platform|bay)s? \w+$/i, '').trim();

/** 0 is the exact name; higher is further from what was typed. Ten or more: a word is missing. */
export function distance(typed: string, name: string, detail = ''): number {
  const want = words(typed), own = words(name), have = [...own, ...words(detail)], t = want.join(' '), n = own.join(' '); if (t === n) return 0;
  let off = 0; for (const [i, w] of want.entries()) if (!have.some((h) => fits(w, h, i === want.length - 1))) off += have.some((h) => slip(w, h)) ? 1 : 10;
  const extra = Math.min(6, Math.max(0, own.length - want.length));
  return (n.startsWith(t) ? 1 : own[0] === want[0] ? 2 : 4) + extra * 0.3 + off;
}
/** Best first. What many people travel to (`pull`) goes before a shop of the same name. */
export function rankPlaces<T extends Place>(typed: string, list: T[], limit = 7): T[] {
  const out: T[] = [];
  for (const { p } of list.map((p, i) => ({ p, i, d: Math.min(...[p.name, ...(p.also ?? [])].map((n) => distance(typed, n, p.detail))) - (p.pull ?? 0) })).sort((a, b) => a.d - b.d || a.i - b.i)) {
    const n = norm(baseName(p.name)), same = (o: Place) => (norm(baseName(o.name)) === n && metresBetween(o.lat, o.lon, p.lat, p.lon) < 400) || !!o.also?.some((x) => norm(x) === n);
    if (!out.some(same)) out.push(p);
    if (out.length === limit) break;
  }
  return out;
}
/** The main places that fit what was typed. They are on the device, so they come at once and without a connection. */
export const searchLandmarks = (region: string, typed: string): Place[] => (typed.trim().length < 2 ? [] : (LANDMARKS[region] ?? []).filter((l) => [l.name, ...l.also].some((n) => distance(typed, n, l.detail) < 8)).map((l) => ({ ...l, pull: 2.5 })));

export interface StopPlace extends Place { routes: string[] }
/** Stops whose name has every word typed, or whose number is what was typed. The best served come first. */
export function searchStops(stops: Stop[], typed: string, limit = 4): StopPlace[] {
  const want = words(typed); if (!want[0]) return [];
  const groups = new Map<string, { s: Stop; n: number; routes: Set<string> }[]>();
  for (const s of stops) {
    const code = want.length === 1 && /^\d{3,6}$/.test(want[0]) && (s.code || ownId(s.id)) === want[0], have = code ? [] : stopWords(s.name);
    if (!code && !want.every((w, i) => have.some((h) => fits(w, h, i === want.length - 1)))) continue;
    const name = code ? s.name : baseName(s.name), key = norm(name), l = groups.get(key) ?? [], near = l.find((g) => metresBetween(g.s.lat, g.s.lon, s.lat, s.lon) < 400);
    if (near) { near.n++; s.routes.forEach((r) => near.routes.add(r)); } else l.push({ s: { ...s, name }, n: 1, routes: new Set(s.routes) });
    groups.set(key, l);
  }
  return [...groups.values()].flat().map((g) => ({ g, d: distance(typed, g.s.name) })).sort((a, b) => Math.round(a.d) - Math.round(b.d) || b.g.routes.size - a.g.routes.size).slice(0, limit)
    .map(({ g: { s, n, routes } }) => ({ name: s.name, lat: s.lat, lon: s.lon, detail: n > 1 ? `${AGENCIES[agencyOf(s.id)].short}, ${n} stops` : `${AGENCIES[agencyOf(s.id)].short} stop ${s.code || ownId(s.id)}`, ...(n === 1 && { stopId: s.id }), routes: [...routes], pull: Math.min(1.6, Math.log2(routes.size + 1) / 3 + ([...routes].some(isRail) || /\bGO\b/.test(s.name) ? 0.9 : 0)) }));
}
