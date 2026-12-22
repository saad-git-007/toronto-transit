// How a route looks: its icon, its colours and whose it is.
import { region, routes } from '../data.ts';
import { contrast, inkOn } from '../lib/ink.ts';
import { AGENCIES, agencyOf, ownId, type Mode } from '../lib/regions.ts';
import { headsign, shortName } from '../lib/names.ts';

export const modeOf = (route: string): Mode => routes.value.get(route)?.mode ?? 'bus';
/** What one of them is called. */
export const VEHICLE: Record<Mode, string> = { bus: 'bus', streetcar: 'streetcar', lrt: 'train', subway: 'train', train: 'train' };
const RANK: Mode[] = ['subway', 'train', 'lrt', 'streetcar', 'bus'];
/** A stop's sign shows the biggest thing that stops there. */
export const signOf = (list: string[]): Mode => { const on = new Set(list.map(modeOf)); return RANK.find((m) => on.has(m)) ?? 'bus'; };

/** Calgary's trains and MAX buses are known by colour, which its schedule leaves out. */
const LINES: Record<string, { name: string; long: string; color: string }> = { 'cal.201': { name: 'Red Line', long: 'Tuscany to Somerset–Bridlewood', color: 'c8202f' }, 'cal.202': { name: 'Blue Line', long: 'Saddletowne to 69 Street', color: '0a5cad' },
  'cal.MG': { name: 'MAX Green', long: 'North Pointe to City Centre', color: '2e7d32' }, 'cal.MO': { name: 'MAX Orange', long: 'Brentwood to Saddletowne', color: 'c25100' }, 'cal.MP': { name: 'MAX Purple', long: 'City Centre to East Hills', color: '6b3fa0' }, 'cal.MT': { name: 'MAX Teal', long: 'Westbrook to Douglas Glen', color: '00727a' }, 'cal.MY': { name: 'MAX Yellow', long: 'Woodpark to City Centre', color: 'f2c200' } };
/** Durham's names only repeat the number, so those routes are named after where they go. */
export function longOf(route: string): string {
  const r = routes.value.get(route); if (LINES[route] || !r) return LINES[route]?.long ?? '';
  if (r.long && !/^(route )?(?=\w*\d)\w{1,5}$/i.test(r.long)) return r.long;
  return [...new Set(r.dirs.map((d) => headsign(d.h, route).towards).filter(Boolean))].join(' – ') || r.long;
}
/** On a map marker, where every letter covers something. */
export const markOf = (route: string) => shortOf(route).replace(/ Line$|^MAX /, '');
export const shortOf = (route: string) => LINES[route]?.name ?? shortName(routes.value.get(route)?.short || ownId(route));
/** Two agencies can run a route 20, so those that joined the region's main one carry their name. */
export const tagOf = (id: string) => { const a = agencyOf(id); return a === region.agencies[0] ? '' : AGENCIES[a].short; };

const hue = (hex: string) => { const v = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)); return Math.max(...v) - Math.min(...v); };
/** The TTC's buses and streetcars wear the app's own red. Everyone else wears the colour in their schedule, or the agency's where that is grey, black or missing. */
export function routeInk(route: string): { color?: string; ink?: string } {
  const r = routes.value.get(route), a = agencyOf(route); if (a === 'ttc' && (!r || r.mode === 'bus' || r.mode === 'streetcar')) return {};
  const own = LINES[route]?.color ?? (r && /^[0-9a-f]{6}$/i.test(r.color) && hue(r.color) > 40 ? r.color : AGENCIES[a].color.slice(1));
  return { color: '#' + own, ink: '#' + inkOn(own, r?.text && own === r.color && /^[0-9a-f]{6}$/i.test(r.text) ? r.text : 'ffffff') };
}
const css = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
/** The colour a vehicle's marker and badge wear. */
export const vehicleInk = (route: string) => routeInk(route).color ?? css('--badge', '#c81e24');
/** A line on the map. Trains keep their own colour, made lighter where a dark map would swallow it. */
export function colourOf(route: string) {
  const m = modeOf(route), c = m === 'bus' || m === 'streetcar' ? undefined : routeInk(route).color; if (!c) return css('--map-ride', '#2563eb');
  const ground = css('--map-case', '#ffffff').slice(1), v = c.slice(1); if (ground.length !== 6 || contrast(v, ground) >= 2.2) return c;
  return '#' + [0, 2, 4].map((i) => Math.round(parseInt(v.slice(i, i + 2), 16) * 0.55 + 255 * 0.45).toString(16).padStart(2, '0')).join('');
}
