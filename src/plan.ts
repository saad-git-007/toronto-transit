// The current search and its options, kept outside the screens so going back does not search again.
import { computed, effect, signal } from '@preact/signals';
import { alerts, byId, cityChosen, files, live, meta, needRoutes, now, nowSec, planner, region, routes, say, stops, stored, tripId, type TripFav } from './data.ts';
import { plan, type Itinerary, type Place } from './lib/planner.ts';
import { dress, merge, type Known } from './lib/merge.ts';
import { missed, rank, retime, type Context, type Option } from './lib/options.ts';
import type { RouteQuery } from './lib/router.ts';
import type { Answer, Ask } from './router.worker.ts';

export interface Query { from: Place | null; to: Place | null; fromHere: boolean; when: 'now' | 'leave' | 'arrive'; time: number }
export const query = signal<Query>({ from: null, to: null, fromHere: false, when: 'now', time: 0 });
export const recent = stored<Place[]>('recent', []);
export const search = signal<{ state: 'idle' | 'busy' | 'done' | 'failed'; key: string; list: Itinerary[]; at: number; error: string }>({ state: 'idle', key: '', list: [], at: 0, error: '' });

const keyOf = (q: Query) => (q.from && q.to ? [q.from.lat.toFixed(4), q.from.lon.toFixed(4), q.to.lat.toFixed(4), q.to.lon.toFixed(4), q.when, q.when === 'now' ? '' : q.time].join() : '');

// ---------- the planner on this phone ----------
let worker: Worker | null = null, loading: Promise<Answer> | null = null, asked = 0;
const waiting = new Map<number, { ok: (a: Answer) => void; fail: (e: Error) => void }>();
function ask(what: { load: { region: string; tz: string; v?: string } } | { query: RouteQuery }): Promise<Answer> {
  if (!worker) {
    worker = new Worker(new URL('./router.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Answer>) => { const w = waiting.get(data.id); waiting.delete(data.id); if (data.error) w?.fail(new Error(data.error)); else w?.ok(data); };
    worker.onerror = () => stop('The route finder stopped');
  }
  return new Promise((ok, fail) => { const id = ++asked; waiting.set(id, { ok, fail }); worker!.postMessage({ id, ...what } satisfies Ask); });
}
/** Loads the timetables into the route finder. */
export function loadRouter(): Promise<Answer> {
  const v = meta.peek()?.v;
  if (worker && loadedFor !== v) { stop('The schedule changed'); }
  if (!loading) { loadedFor = v; loading = ask({ load: { region: region.id, tz: region.tz, v } }).catch((e) => { loading = null; throw e; }); }
  return loading;
}
let loadedFor: string | undefined;
function stop(why: string) { for (const w of waiting.values()) w.fail(new Error(why)); waiting.clear(); worker?.terminate(); worker = null; loading = null; }
// Early, so that the first search does not wait for it and planning works without a connection. Not on a phone set to save data
effect(() => { if (meta.value && cityChosen.value && !(navigator as { connection?: { saveData?: boolean } }).connection?.saveData) setTimeout(() => loadRouter().catch(() => { /* the search tries again */ }), 700); });

// ---------- searching ----------
let run = 0;
/** The order on screen. It is free to change for a moment after the first answer; after that, options are only added or leave. */
let order: { run: number; ids: string[]; until: number } = { run: 0, ids: [], until: 0 };
const SETTLE = 1200;
export async function find(force = false) {
  const q = query.value, key = keyOf(q);
  if (!q.from || !q.to) return;
  const s = search.value;
  if (!force && s.key === key && (s.state === 'busy' || (s.state === 'done' && nowSec() - s.at < 180))) return;
  const mine = ++run, old = s.key === key ? s.list : [], from = q.from, to = q.to, arriveBy = q.when === 'arrive', time = q.when === 'now' ? nowSec() : q.time;
  search.value = { state: 'busy', key, list: old, at: s.at, error: '' };
  let own: Itinerary[] | null = null, theirs: Itinerary[] | null = null, left = 2;
  const known = (): Known => ({ meta: meta.value!, files: files.value, routes: routes.value });
  const show = async (again = false) => {
    const last = !left, ids = [own, theirs].flatMap((l) => (l ?? []).flatMap((i) => i.legs.map((x) => x.routeId)));
    if (!last && (old.length || !ids.length)) return; // a list is on screen already, or this answer is empty: wait for the other
    // One stalled download must not hold up every option. What comes in later is drawn then
    const all = needRoutes([...new Set(ids)].filter(Boolean)); let slow = false;
    await Promise.race([all, new Promise((ok) => setTimeout(() => { slow = true; ok(0); }, 3000))]);
    if (mine !== run || (!last && !left)) return;
    if (slow && !again) all.then(() => { if (mine === run) show(true); });
    if (last && !own && !theirs) { search.value = { state: 'failed', key, list: old, at: s.at, error: navigator.onLine ? 'The trip planner did not answer. Try again in a moment.' : 'You are offline, and this phone has no timetable yet.' }; return; }
    const { list, renamed } = meta.value ? merge(own?.map((i) => dress(i, known())) ?? null, theirs, known(), arriveBy ? 0 : time - 60) : { list: theirs ?? [], renamed: new Map<string, string>() };
    if (!last && !list.length) return;
    order = order.run === mine ? { ...order, ids: order.ids.map((id) => renamed.get(id) ?? id) } : { run: mine, ids: [], until: Date.now() + SETTLE };
    search.value = { state: last ? 'done' : 'busy', key, list, at: nowSec(), error: '' };
  };
  const answered = (set: (l: Itinerary[]) => void) => (l: Itinerary[]) => { set(l); left--; return show(); }, failed = () => { left--; return show(); };
  loadRouter().then(() => ask({ query: { from, to, time, arriveBy } })).then((a) => a.list!).then(answered((l) => { own = l; }), failed);
  plan({ from, to, ...(q.when !== 'now' && { time }), arriveBy }, planner.value, { signal: AbortSignal.timeout(12000) }, { region, routes: routes.value }).then(answered((l) => { theirs = l; }), failed);
}
export function remember(p: Place) { if (p.name === 'Current location') return; recent.value = [p, ...recent.value.filter((r) => r.name !== p.name || Math.abs(r.lat - p.lat) > 1e-4)].slice(0, 8); }

export const context = computed<Context | null>(() => (meta.value ? { meta: meta.value, files: files.value, live: live.value, stops: stops.value ?? undefined, alerts: alerts.value, now: now.value } : null));
export const favId = computed(() => { const q = query.value; return q.from && q.to ? tripId(q.from, q.to, q.fromHere) : ''; });
export const options = computed<Option[]>(() => {
  const c = context.value, q = query.value; if (!c) return [];
  const pinned = (byId.value.get(favId.value)?.data as TripFav | undefined)?.pinned;
  const timed = search.value.list.map((it) => retime(it, c, q.when === 'now' ? c.now : it.start)), arriveBy = q.when === 'arrive';
  // Without live help an option whose first vehicle has gone is no longer an option
  const there = timed.filter((o) => !missed(o) && (q.when !== 'now' || !o.rides.length || !!o.rides[0].chosen || o.rides[0].leg.start >= c.now) && (!arriveBy || o.leaveAt >= c.now - 60 || q.time < c.now));
  // Asked to be there by a time, a later one is only shown when nothing else is left
  const punctual = arriveBy ? there.filter((o) => o.arriveAt < q.time + 60) : there, open = punctual.length ? punctual : there;
  const free = Date.now() < order.until, list = rank(open, pinned, { shown: free ? [] : order.ids, arriveBy });
  if (free) { order.ids = list.map((o) => o.id); return list; }
  const place = (o: Option) => { const i = order.ids.indexOf(o.id); return o.id === pinned ? -1 : i < 0 ? order.ids.length : i; };
  const steady = list.map((o, i) => ({ o, i, at: place(o) })).sort((a, b) => a.at - b.at || a.i - b.i).map((x) => x.o);
  order.ids = [...order.ids, ...steady.map((o) => o.id).filter((id) => !order.ids.includes(id))];
  return steady;
});
export const swap = () => { const q = query.value; query.value = { ...q, from: q.to, to: q.from, fromHere: false }; if (q.from && q.to) find(); };
export { say };
