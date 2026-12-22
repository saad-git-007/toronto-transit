// The current search and its options, kept outside the screens so going back does not search again.
import { computed, signal } from '@preact/signals';
import { alerts, byId, files, live, meta, needRoutes, now, nowSec, planner, say, stops, stored, tripId, type TripFav } from './data.ts';
import { plan, type Itinerary, type Place } from './lib/planner.ts';
import { rank, retime, type Context, type Option } from './lib/options.ts';

export interface Query { from: Place | null; to: Place | null; fromHere: boolean; when: 'now' | 'leave' | 'arrive'; time: number }
export const query = signal<Query>({ from: null, to: null, fromHere: false, when: 'now', time: 0 });
export const recent = stored<Place[]>('recent', []);
export const search = signal<{ state: 'idle' | 'busy' | 'done' | 'failed'; key: string; list: Itinerary[]; at: number; error: string }>({ state: 'idle', key: '', list: [], at: 0, error: '' });

const keyOf = (q: Query) => (q.from && q.to ? [q.from.lat.toFixed(4), q.from.lon.toFixed(4), q.to.lat.toFixed(4), q.to.lon.toFixed(4), q.when, q.when === 'now' ? '' : q.time].join() : '');
let run = 0;
export async function find(force = false) {
  const q = query.value, key = keyOf(q);
  if (!q.from || !q.to) return;
  const s = search.value;
  if (!force && s.key === key && (s.state === 'busy' || (s.state === 'done' && nowSec() - s.at < 180))) return;
  const mine = ++run;
  search.value = { state: 'busy', key, list: s.key === key ? s.list : [], at: s.at, error: '' };
  try {
    const list = await plan({ from: q.from, to: q.to, ...(q.when !== 'now' && { time: q.time }), arriveBy: q.when === 'arrive' }, planner.value);
    await needRoutes([...new Set(list.flatMap((i) => i.legs.map((l) => l.routeId)))]);
    if (mine === run) search.value = { state: 'done', key, list, at: nowSec(), error: '' };
  } catch (e) {
    if (mine === run) search.value = { state: 'failed', key, list: [], at: 0, error: navigator.onLine === false ? 'You are offline. Trip search needs a connection.' : 'The trip planner did not answer. Wait a moment and try again.' };
  }
}
export function remember(p: Place) { if (p.name === 'Current location') return; recent.value = [p, ...recent.value.filter((r) => r.name !== p.name || Math.abs(r.lat - p.lat) > 1e-4)].slice(0, 8); }

export const context = computed<Context | null>(() => (meta.value ? { meta: meta.value, files: files.value, live: live.value, stops: stops.value ?? undefined, alerts: alerts.value, now: now.value } : null));
export const favId = computed(() => { const q = query.value; return q.from && q.to ? tripId(q.from, q.to, q.fromHere) : ''; });
export const options = computed<Option[]>(() => {
  const c = context.value, q = query.value; if (!c) return [];
  const pinned = (byId.value.get(favId.value)?.data as TripFav | undefined)?.pinned;
  const timed = search.value.list.map((it) => retime(it, c, q.when === 'now' ? c.now : it.start));
  // Without live help an option whose first vehicle has gone is no longer an option
  return rank(timed.filter((o) => q.when !== 'now' || !o.rides.length || o.rides[0].chosen || o.rides[0].leg.start >= c.now), pinned);
});
export const swap = () => { const q = query.value; query.value = { ...q, from: q.to, to: q.from, fromHere: false }; if (q.from && q.to) find(); };
export { say };
