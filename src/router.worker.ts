// Runs the route finder beside the page, so that a search never freezes the screen.
import type { Itinerary } from './lib/planner.ts';
import { buildNet, route, weight, type Net, type NetFile, type NetStops, type RouteQuery } from './lib/router.ts';
import type { Meta } from './lib/schedule.ts';
import { setZone } from './lib/time.ts';

export type Ask = { id: number; load: { region: string; tz: string; v?: string } } | { id: number; query: RouteQuery };
export interface Answer { id: number; error?: string; list?: Itinerary[]; ms: number; /** bytes in the network's arrays */ size?: number }

let net: Promise<Net> | null = null;
const get = async (path: string, cache: RequestCache = 'default') => { const r = await fetch(path, { cache }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json(); };
async function load({ region, tz, v }: { region: string; tz: string; v?: string }): Promise<Net> {
  setZone(tz);
  // All three from the schedule that the page has: times of one and the calendar of another would be wrong
  const [file, stops, meta] = await Promise.all(['net', 'stops', 'meta'].map(async (f) => {
    const path = `/data/${region}/${f}.json`; let o = await get(path); if (o.v !== v) o = await get(path, 'reload');
    if (o.v !== v) throw new Error(`${path} is from another schedule`); return o;
  })) as [NetFile, NetStops, Meta];
  return buildNet(file, { id: stops.id, name: stops.name, lat: stops.lat, lon: stops.lon }, meta);
}
let later = 0;
/** A first search is several times slower than the next ones, so a few are made while nobody is waiting. The last one prepares
 *  arriving by a time. A real search comes first: it ends the practice. */
function practise(n: Net, left = 3) {
  const at = (i: number) => { const s = Math.floor((n.size * i) / 7) % n.size; return { name: '', lat: n.stops.lat[s], lon: n.stops.lon[s] }; };
  if (left && n.size) later = self.setTimeout(() => { route(n, { from: at(left), to: at(left + 2), time: Math.floor(Date.now() / 1000), arriveBy: left === 1 }); practise(n, left - 1); }, 300);
}

onmessage = async ({ data }: MessageEvent<Ask>) => {
  const t = performance.now(), answer = (a: Partial<Answer>) => postMessage({ id: data.id, ms: Math.round(performance.now() - t), ...a } satisfies Answer);
  try {
    if ('load' in data) { net ??= load(data.load); const n = await net; answer({ size: weight(n) }); practise(n); }
    else if (net) { clearTimeout(later); answer({ list: route(await net, data.query) }); }
    else throw new Error('No network loaded');
  } catch (e) { if ('load' in data) net = null; answer({ error: String(e) }); }
};
