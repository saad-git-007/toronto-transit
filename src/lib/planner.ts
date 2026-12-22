// Trip planner client. Transitous and a self-hosted MOTIS speak the same API, so moving the planner
// to another computer only changes `base`.
export interface Place { name: string; lat: number; lon: number; stopId?: string; detail?: string }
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
/** ca-on-TTC_5962 → 5962. A self-hosted planner uses its own prefix, also ending in "_". */
export const localId = (id = '') => id.slice(id.lastIndexOf('_') + 1);

export function decodeLine(points: string, precision: number): [number, number][] {
  const f = 10 ** precision, out: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => { let r = 0, m = 1, b; do { b = points.charCodeAt(i++) - 63; r += (b & 31) * m; m *= 32; } while (b >= 32); return r % 2 ? -(r + 1) / 2 : r / 2; };
  while (i < points.length) { lat += next(); lon += next(); out.push([lon / f, lat / f]); }
  return out;
}

const stop = (p: any, which: 'departure' | 'arrival'): LegStop => ({ name: p.name, stopId: localId(p.stopId), lat: p.lat, lon: p.lon, time: sec(p[which === 'departure' ? 'scheduledDeparture' : 'scheduledArrival'] || p.scheduledArrival || p.scheduledDeparture) });

export function parsePlan(body: any): Itinerary[] {
  const one = (it: any): Itinerary => {
    const legs: Leg[] = it.legs.map((l: any) => ({
      mode: l.mode, walk: l.mode === 'WALK', start: sec(l.scheduledStartTime || l.startTime), end: sec(l.scheduledEndTime || l.endTime), distance: l.distance || 0,
      line: l.legGeometry?.points ? decodeLine(l.legGeometry.points, l.legGeometry.precision ?? 6) : [],
      from: stop(l.from, 'departure'), to: stop(l.to, 'arrival'), via: (l.intermediateStops || []).map((s: any) => stop(s, 'arrival')),
      routeId: localId(l.routeId), routeShort: l.routeShortName || l.displayName || '', headsign: l.headsign || '', direction: l.directionId ?? '', color: l.routeColor || '', textColor: l.routeTextColor || '', agency: l.agencyName || '',
      tripFrom: l.tripFrom ? stop(l.tripFrom, 'departure') : null, tripTo: l.tripTo ? stop(l.tripTo, 'arrival') : null,
    }));
    const walks = legs.filter((l) => l.walk);
    return { start: sec(it.startTime), end: sec(it.endTime), transfers: it.transfers ?? Math.max(0, legs.length - walks.length - 1), walkSeconds: walks.reduce((s, l) => s + l.end - l.start, 0), walkMetres: walks.reduce((s, l) => s + l.distance, 0), legs };
  };
  return [...(body.itineraries || []), ...(body.direct || [])].map(one);
}

export interface PlanQuery { from: Place; to: Place; time?: number; arriveBy?: boolean }
const at = (p: Place) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;

export async function plan(q: PlanQuery, base = TRANSITOUS, init?: RequestInit): Promise<Itinerary[]> {
  const u = `${base}/api/v6/plan?`
    + new URLSearchParams({ fromPlace: at(q.from), toPlace: at(q.to), numItineraries: '5', maxPreTransitTime: '1200', maxPostTransitTime: '1200', ...(q.time && { time: new Date(q.time * 1000).toISOString() }), ...(q.arriveBy && { arriveBy: 'true' }) });
  const r = await fetch(u, init);
  if (!r.ok) throw new Error(`The trip planner answered ${r.status}`);
  // Version 1 covers the TTC only
  return parsePlan(await r.json()).filter((i) => i.legs.every((l) => l.walk || l.agency === 'TTC'));
}

export async function geocode(text: string, base = TRANSITOUS, init?: RequestInit): Promise<Place[]> {
  // Bias towards downtown, then keep only the Toronto area
  const u = `${base}/api/v1/geocode?` + new URLSearchParams({ text, language: 'en', place: '43.67,-79.39', placeBias: '5' });
  const r = await fetch(u, init);
  if (!r.ok) throw new Error(`Address search answered ${r.status}`);
  const seen = new Set<string>();
  return ((await r.json()) as any[]).filter((p) => p.lat > 43.4 && p.lat < 44.1 && p.lon > -80 && p.lon < -78.9).map((p) => {
    const street = [p.houseNumber, p.street].filter(Boolean).join(' ');
    const area = (p.areas || []).find((a: any) => a.default)?.name || '';
    return { name: p.type === 'ADDRESS' && p.houseNumber ? street : p.name, lat: p.lat, lon: p.lon, ...(p.type === 'STOP' && { stopId: localId(p.id) }), detail: [p.type === 'STOP' ? 'Stop' : p.type === 'PLACE' ? street : '', area].filter(Boolean).join(', ') } as Place;
  }).filter((p) => { const k = `${p.name}|${p.detail}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
