// Trip planner client. Transitous and a self-hosted MOTIS speak the same API, so moving the planner
// to another computer only changes `base`, if its feeds carry the tags in regions.ts.
import { AGENCIES, agencyOf, globalId, oneStop, REGIONS, type Region } from './regions.ts';
import type { RouteInfo } from './schedule.ts';

export interface Place {
  name: string; lat: number; lon: number; stopId?: string; detail?: string;
  /** Only in search results: other names, and how much more people go there than to most places. */
  also?: string[]; pull?: number;
}
export interface LegStop { name: string; stopId: string; lat: number; lon: number; time: number }
export interface Leg {
  mode: string; walk: boolean; start: number; end: number; distance: number; line: [number, number][];
  from: LegStop; to: LegStop; via: LegStop[];
  routeId: string; routeShort: string; headsign: string; direction: string; color: string; textColor: string; agency: string;
  /** Scheduled ends of the whole trip; used to check matches, never to make them. */
  tripFrom: LegStop | null; tripTo: LegStop | null;
}
export interface Itinerary { start: number; end: number; transfers: number; walkSeconds: number; walkMetres: number; legs: Leg[] }

export const TRANSITOUS = 'https://api.transitous.org';
const sec = (s?: string) => (s ? Math.round(Date.parse(s) / 1000) : 0);
/** The city on screen: which agencies count, and how its routes are called here. */
export interface City { region: Region; routes: Map<string, RouteInfo> }
const GTA: City = { region: REGIONS[0], routes: new Map() };
/** ca-on-MiWay_0769 → miway.0769. Empty for an agency outside the region. The tag is matched whole, because ids can hold "_" too. */
export function fromTag(id: string | undefined, region: Region): string {
  const a = id && region.agencies.find((x) => AGENCIES[x].tag && id.startsWith(AGENCIES[x].tag + '_'));
  return a ? globalId(a, oneStop(a, id.slice(AGENCIES[a].tag!.length + 1))) : '';
}
/** The planner names routes by the agency's own route_id, which changes with every schedule. Our keys do not. */
const tables = new WeakMap<Map<string, RouteInfo>, Map<string, string>>();
function routeKey(id: string, short: string, routes: Map<string, RouteInfo>): string {
  let t = tables.get(routes);
  if (!t) {
    t = new Map(); tables.set(routes, t);
    for (const r of routes.values()) for (const raw of r.raw ?? []) t.set(globalId(r.agency, raw), r.id);
    for (const r of routes.values()) if (!t.has(`${r.agency} ${r.short}`)) t.set(`${r.agency} ${r.short}`, r.id);
  }
  const a = agencyOf(id);
  return t.get(id) ?? t.get(`${a} ${short}`) ?? (a === 'ttc' ? id : globalId(a, short.replace(/[^A-Za-z0-9-]/g, '')));
}

export function decodeLine(points: string, precision: number): [number, number][] {
  const f = 10 ** precision, out: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => { let r = 0, m = 1, b; do { b = points.charCodeAt(i++) - 63; r += (b & 31) * m; m *= 32; } while (b >= 32); return r % 2 ? -(r + 1) / 2 : r / 2; };
  while (i < points.length) { lat += next(); lon += next(); out.push([lon / f, lat / f]); }
  return out;
}

const stop = (p: any, which: 'departure' | 'arrival', city: City): LegStop => ({ name: p.name, stopId: fromTag(p.stopId, city.region), lat: p.lat, lon: p.lon, time: sec(p[which === 'departure' ? 'scheduledDeparture' : 'scheduledArrival'] || p.scheduledArrival || p.scheduledDeparture) });

/** Leaves out trips that need an agency outside the region, such as VIA Rail or a coach line. */
export function parsePlan(body: any, city: City = GTA): Itinerary[] {
  const one = (it: any): Itinerary => {
    const legs: Leg[] = it.legs.map((l: any) => { const short = l.routeShortName || l.displayName || '', route = fromTag(l.routeId, city.region), id = route && routeKey(route, short, city.routes); return {
      mode: l.mode, walk: l.mode === 'WALK', start: sec(l.scheduledStartTime || l.startTime), end: sec(l.scheduledEndTime || l.endTime), distance: l.distance || 0,
      line: l.legGeometry?.points ? decodeLine(l.legGeometry.points, l.legGeometry.precision ?? 6) : [],
      from: stop(l.from, 'departure', city), to: stop(l.to, 'arrival', city), via: (l.intermediateStops || []).map((s: any) => stop(s, 'arrival', city)),
      routeId: id, routeShort: short, headsign: l.headsign || '', direction: l.directionId ?? '', color: l.routeColor || '', textColor: l.routeTextColor || '', agency: id && AGENCIES[agencyOf(id)].short,
      tripFrom: l.tripFrom ? stop(l.tripFrom, 'departure', city) : null, tripTo: l.tripTo ? stop(l.tripTo, 'arrival', city) : null,
    }; });
    const walks = legs.filter((l) => l.walk);
    return { start: sec(it.startTime), end: sec(it.endTime), transfers: it.transfers ?? Math.max(0, legs.length - walks.length - 1), walkSeconds: walks.reduce((s, l) => s + l.end - l.start, 0), walkMetres: walks.reduce((s, l) => s + l.distance, 0), legs };
  };
  return [...(body.itineraries || []), ...(body.direct || [])].map(one).filter((i) => i.legs.every((l) => l.walk || (l.routeId && l.from.stopId && l.to.stopId)));
}

export interface PlanQuery { from: Place; to: Place; time?: number; arriveBy?: boolean }
const at = (p: Place) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;

export async function plan(q: PlanQuery, base = TRANSITOUS, init?: RequestInit, city: City = GTA): Promise<Itinerary[]> {
  const u = `${base}/api/v6/plan?`
    + new URLSearchParams({ fromPlace: at(q.from), toPlace: at(q.to), numItineraries: '5', maxPreTransitTime: '1200', maxPostTransitTime: '1200', ...(q.time && { time: new Date(q.time * 1000).toISOString() }), ...(q.arriveBy && { arriveBy: 'true' }) });
  const r = await fetch(u, init);
  if (!r.ok) throw new Error(`The trip planner answered ${r.status}`);
  return parsePlan(await r.json(), city);
}

/** The service rates stops by how much runs there. Of places it only tells the kind. */
function pullOf(p: any): number {
  if (p.type === 'STOP') return Math.max(0, Math.min(1.7, Math.log10((p.importance || 0) / 1e-6) * 0.6));
  const kind = String(p.category ?? '');
  return /^(hospital|aerodrome|stadium|university|college|town|suburb|city)/.test(kind) ? 1.2 : /_(14|16)$|entrance|parking|rect/.test(kind) && !/shop_other|museum|theatre|cinema|library/.test(kind) ? -1 : 0;
}

export async function geocode(text: string, base = TRANSITOUS, init?: RequestInit, region: Region = REGIONS[0]): Promise<Place[]> {
  // Bias towards the centre, then keep only what is inside the region
  const [west, south, east, north] = region.box;
  const u = `${base}/api/v1/geocode?` + new URLSearchParams({ text, language: 'en', place: `${region.centre[1]},${region.centre[0]}`, placeBias: '5' });
  const r = await fetch(u, init);
  if (!r.ok) throw new Error(`Address search answered ${r.status}`);
  const seen = new Set<string>();
  return ((await r.json()) as any[]).filter((p) => p.lat > south && p.lat < north && p.lon > west && p.lon < east).map((p) => {
    const street = [p.houseNumber, p.street].filter(Boolean).join(' ');
    const id = p.type === 'STOP' ? fromTag(p.id, region) : '', area = (p.areas || []).find((a: any) => a.default)?.name || '';
    return { name: p.type === 'ADDRESS' && p.houseNumber ? street : p.name, lat: p.lat, lon: p.lon, ...(id && { stopId: id }), pull: pullOf(p), detail: [p.type === 'STOP' ? 'Stop' : p.type === 'PLACE' ? street : '', area].filter(Boolean).join(', ') } as Place;
  }).filter((p) => { const k = `${p.name}|${p.detail}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
