// App state: schedule files, live feeds, saved items, and the page you are on.
import { batch, computed, effect, signal } from '@preact/signals';
import { decodeFeed, type Alert, type TripUpdate, type Vehicle } from './lib/gtfsrt.ts';
import { readAlert } from './lib/alerts.ts';
import { FEED_MAX_AGE, isRail, noLive, type Live } from './lib/live.ts';
import { TRANSITOUS, type Itinerary, type Place } from './lib/planner.ts';
import { findTrip, type Meta, type RouteFile, type RouteInfo } from './lib/schedule.ts';
import { stopIndex, type StopIndex, type StopsFile } from './lib/stops.ts';
import { ask, type Spot } from './lib/position.ts';
import { cityDate, cityHour, setZone } from './lib/time.ts';
import { adopt, feedRoutes } from './lib/adopt.ts';
import { AGENCIES, agencyOf, ownId, REGIONS, type Region } from './lib/regions.ts';
import { headingOnLine } from './lib/route.ts';

export const nowSec = () => Math.floor(Date.now() / 1000);
export const now = signal(nowSec());
setInterval(() => { if (!document.hidden) now.value = nowSec(); }, 5000);

// ---------- page ----------
const readHash = () => { const [path, q = ''] = (location.hash.slice(1) || '/').split('?'); return { path, parts: path.split('/').filter(Boolean).map(decodeURIComponent), q: new URLSearchParams(q) }; };
export const page = signal(readHash());
addEventListener('hashchange', () => { page.value = readHash(); });
export const go = (to: string, replace = false) => { if (replace) { history.replaceState(null, '', '#' + to); page.value = readHash(); } else location.hash = to; };
export const back = () => { if (history.length > 1) history.back(); else go('/'); };

// ---------- small device storage ----------
export function stored<T>(key: string, fallback: T) {
  let v = fallback; try { const s = localStorage.getItem(key); if (s) v = JSON.parse(s); } catch { /* private mode */ }
  const s = signal<T>(v);
  effect(() => { try { if (s.value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(s.value)); } catch { /* full or blocked */ } });
  return s;
}

// ---------- city ----------
/** A shared link to a stop or route says which city it is in. */
const linked = ['stop', 'route'].includes(page.peek().parts[0]) && REGIONS.find((r) => r.agencies.includes(agencyOf(page.peek().parts[1] ?? '')));
const chosen = stored('city', linked ? linked.id : '');
if (linked && linked.id !== chosen.peek()) chosen.value = linked.id;
/** One city is loaded at a time, so everything below can treat it as fixed. */
export const region: Region = REGIONS.find((r) => r.id === chosen.peek()) ?? REGIONS[0];
setZone(region.tz);
/** False until the first visit's choice. */
export const cityChosen = signal(REGIONS.some((r) => r.id === chosen.peek()));
export function chooseCity(id: Region['id']) {
  chosen.value = id;
  if (id === region.id) { cityChosen.value = true; if (!meta.value) loadSchedule(); return; }
  // Another city means other schedules, time zone and map, so the app starts again
  history.replaceState(null, '', '#/'); location.reload();
}
// A link opened later, to a stop or route of the other city, brings its city with it
effect(() => { const { parts } = page.value, r = ['stop', 'route'].includes(parts[0]) && parts[1] && REGIONS.find((x) => x.agencies.includes(agencyOf(parts[1]))); if (r && r.id !== region.id) { chosen.value = r.id; location.reload(); } });
export const inCity = (p: { lat: number; lon: number }) => p.lon >= region.box[0] && p.lon <= region.box[2] && p.lat >= region.box[1] && p.lat <= region.box[3];

// ---------- messages ----------
export const toast = signal<{ text: string; id: number } | null>(null);
let toastTimer = 0;
export function say(text: string) { clearTimeout(toastTimer); toast.value = { text, id: Date.now() }; toastTimer = window.setTimeout(() => { toast.value = null; }, 4500); }

// ---------- session ----------
export const session = signal<'checking' | 'in' | 'out' | 'offline'>('checking');
export const planner = signal(TRANSITOUS);
export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch('/api/' + path, { ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers } });
  if (r.status === 401 && path !== 'login') { known.value = false; session.value = 'out'; }
  return r;
}
/** This device has logged in before, so it may open offline with the schedule and its own copy of favourites. */
const known = stored('known', false);
/** This copy of the app has no passcode, so favourites are kept on this device and never sent to the server. */
export const open = stored('open', false);
export async function checkSession() {
  try {
    const r = await api('session');
    if (r.ok) { const j = await r.json(); planner.value = j.planner || TRANSITOUS; open.value = !!j.open; session.value = 'in'; known.value = true; loadSaved(); }
    else if (r.status === 401) session.value = 'out';
    else throw new Error();
  } catch { session.value = known.value ? 'in' : 'offline'; }
}
export async function login(passcode: string): Promise<string> {
  try { const r = await api('login', { method: 'POST', body: JSON.stringify({ passcode }) }); if (r.ok) { await checkSession(); return ''; } return (await r.json()).error || 'Could not log in.'; }
  catch { return 'No connection. Check your internet and try again.'; }
}
export async function logout() { await api('logout', { method: 'POST' }).catch(() => {}); saved.value = []; activeTrip.value = null; known.value = false; session.value = 'out'; go('/'); }
addEventListener('online', () => { checkSession(); if (!meta.value) loadSchedule(); });

// ---------- schedule ----------
export const meta = signal<Meta | null>(null);
export const routes = signal<Map<string, RouteInfo>>(new Map());
export const stops = signal<StopIndex | null>(null);
export const files = signal<Map<string, RouteFile>>(new Map());
export const scheduleError = signal('');
/** The agencies on show. One without a schedule in force is left out until it has one. */
export const agencies = computed(() => region.agencies.filter((a) => !meta.value || meta.value.feeds[a]));
/** Agencies whose schedule has run out. Past its last day, trip ids stop matching the live feed. */
export const expired = computed(() => { const m = meta.value, today = cityDate(now.value); return m ? agencies.value.filter((a) => today > m.feeds[a].end) : []; });
const getJson = async (f: string, cache: RequestCache = 'default') => { const r = await fetch(`/data/${region.id}/${f}`, { cache }); if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) throw new Error(`${f}: ${r.status}`); return r.json(); };
let loadedAt = 0;
export async function loadSchedule(cache: RequestCache = 'default') {
  try {
    const [m, r, s] = await Promise.all([getJson('meta.json', cache), getJson('routes.json', cache), getJson('stops.json', cache)]);
    if (m.v !== s.v) { if (cache === 'default') return loadSchedule('reload'); throw new Error('Files of two schedules'); }
    batch(() => {
      // Route files of another schedule would give wrong times with this calendar
      const old = [...files.value].filter(([, f]) => f.v !== m.v).map(([id]) => id);
      if (old.length) files.value = new Map([...files.value].filter(([, f]) => f.v === m.v));
      meta.value = m; routes.value = new Map((r as RouteInfo[]).map((x) => [x.id, x])); stops.value = stopIndex(s as StopsFile); scheduleError.value = ''; loadedAt = nowSec();
      needRoutes(old);
    });
    // A page can be waiting for an agency whose routes had to be known first
    if (wants.size) schedulePoll(40);
  } catch { if (!meta.value) scheduleError.value = 'The schedule did not load. Check your connection.'; }
}
/** An app left open for days still holds an old schedule. Asked for again when someone comes back to it. */
async function renew() {
  if (!meta.value || nowSec() - loadedAt < 3 * 3600) return;
  try { const m = await getJson('meta.json', 'no-cache'); if (m.v === meta.value.v) loadedAt = nowSec(); else await loadSchedule('reload'); } catch { /* offline: the old one still works */ }
}
/** Routes whose file did not come, as happens without a connection. Screens show what they have instead of loading for ever. */
export const unreachable = signal<ReadonlySet<string>>(new Set());
addEventListener('online', () => { if (unreachable.value.size) needRoutes([...unreachable.value]); });
/** One route's file, from the same schedule as the calendar. */
async function routeFile(id: string): Promise<RouteFile> {
  const path = `route/${encodeURIComponent(id)}.json`; let f = await getJson(path);
  if (meta.value && f.v !== meta.value.v) f = await getJson(path, 'reload');
  if (meta.value && f.v !== meta.value.v) { await loadSchedule('reload'); if (f.v !== meta.value.v) throw new Error('Route file of another schedule'); }
  return f;
}
const pending = new Map<string, Promise<void>>();
export function needRoutes(ids: string[]): Promise<unknown> {
  return Promise.all(ids.filter((id) => id && !files.value.has(id)).map((id) => {
    let p = pending.get(id);
    if (!p) { p = routeFile(id).then((f) => {
      batch(() => { files.value = new Map(files.value).set(id, f); if (unreachable.value.has(id)) unreachable.value = new Set([...unreachable.value].filter((x) => x !== id)); });
      // These agencies' vehicles say only which trip they are on, so nothing could be placed until this file came
      if (['cal', 'milton'].includes(agencyOf(id)) && [...wants.values()].some((w) => w.routes.includes(id))) schedulePoll(60);
    }).catch(() => { if (!unreachable.value.has(id)) unreachable.value = new Set([...unreachable.value, id]); }).finally(() => pending.delete(id)); pending.set(id, p); }
    return p;
  }));
}

// ---------- live feeds ----------
export const live = signal<Live>(noLive());
export const alerts = signal<Alert[]>([]);
/** `quiet`: agencies on screen whose live feed is failing or old. `backup`: the TTC's positions come from its older feed. */
export const feedState = signal<{ quiet: string[]; backup: boolean }>({ quiet: [], backup: false });
interface Want { routes: string[]; vehicles: string[]; /** Alerts of every agency, for the lists that show them all */ everyAlert?: boolean }
const wants = new Map<symbol, Want>();
let timer = 0, busy = false, again = false, retried = 0;
const alertsAt: Record<string, number> = {}, alertsBy = new Map<string, Alert[]>(), misses: Record<string, number> = {};
const PERIOD = 15000;

export function want(w: Want): () => void {
  const k = Symbol(); wants.set(k, w);
  const at = live.value.at, fresh = !w.everyAlert && w.routes.every((r) => covered.has(r) && nowSec() - (at[agencyOf(r) + '/trips'] ?? 0) < 20);
  if (!fresh) schedulePoll(30);
  return () => { wants.delete(k); };
}
const covered = new Set<string>();
function schedulePoll(ms: number) { clearTimeout(timer); timer = window.setTimeout(poll, ms); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) { now.value = nowSec(); schedulePoll(0); renew(); } else clearTimeout(timer); });

/** An agency's own route id or short name, as its live feed writes it → our id. */
const ownRoutes = computed(() => { const m = new Map<string, string>(); for (const r of routes.value.values()) { const a = agencyOf(r.id); for (const x of [r.short, ...r.raw, ...(a === 'cal' ? r.raw.map((y) => y.split('-')[0]) : [])]) if (!m.has(`${a}|${x}`)) m.set(`${a}|${x}`, r.id); } return m; });
/** Which route a trip belongs to, for feeds that name only the trip. Knows the trips of the schedules on screen. */
const tripRoute = (id: string) => { for (const f of files.value.values()) if (findTrip(f, id)) return f.id; return undefined; };
async function pull(agency: string, kind: string, query = '') {
  const r = await api(`feed/${agency}/${kind}${query}`); if (!r.ok) throw new Error(String(r.status));
  return adopt(agency, decodeFeed(new Uint8Array(await r.arrayBuffer())), { route: (own) => ownRoutes.value.get(`${agency}|${own}`), tripRoute });
}

const kept = <T extends { routeId: string }>(from: Iterable<T>, a: string, rail?: boolean) => [...from].filter((x) => agencyOf('id' in x ? (x as unknown as Vehicle).id : (x as unknown as TripUpdate).tripId) === a && (rail === undefined || isRail(x.routeId) === rail));

async function poll() {
  if (document.hidden || session.value !== 'in' || !cityChosen.value) return;
  if (busy) { again = true; return; }
  busy = true; again = false;
  const all = [...wants.values()], ids = [...new Set(all.flatMap((w) => w.routes))], extra = [...new Set(all.flatMap((w) => w.vehicles))].filter(Boolean), old = live.value;
  // Before the route list is here, only the TTC's ids can be asked for: they are the same in its feed
  const asking = region.agencies.filter((a) => AGENCIES[a].live.trips && ids.some((r) => agencyOf(r) === a && (a === 'ttc' || routes.value.has(r))));
  let next = PERIOD, backup = false;
  // A route whose file did not come is tried again for as long as it is on screen
  const late = ids.filter((r) => unreachable.value.has(r)); if (late.length && navigator.onLine && Date.now() - retried > PERIOD - 1000) { retried = Date.now(); needRoutes(late); }
  const at = { ...old.at }, parts = new Map(asking.map((a) => [a, { vehicles: kept(old.byId.values(), a), trips: kept(old.trips.values(), a) }])), quiet: string[] = [];
  const publish = () => { const vs = [...parts.values()].flatMap((p) => p.vehicles), ts = [...parts.values()].flatMap((p) => p.trips); live.value = { trips: new Map(ts.map((t) => [t.tripId, t])), byTrip: new Map(vs.filter((v) => v.tripId).map((v) => [v.tripId, v])), byId: new Map(vs.map((v) => [v.id, v])), at: { ...at } }; now.value = nowSec(); };
  await Promise.all(asking.map(async (a) => {
    const mine = ids.filter((r) => agencyOf(r) === a), surface = a === 'ttc' ? mine.filter((r) => !isRail(r)).sort() : mine.sort(), moving = extra.filter((v) => agencyOf(v) === a).map(ownId);
    let sv = kept(old.byId.values(), a), st = kept(old.trips.values(), a, a === 'ttc' ? false : undefined), rt = a === 'ttc' ? kept(old.trips.values(), a, true) : [], failed = false;
    const jobs: Promise<void>[] = [], fail = () => { failed = true; };
    if (surface.length) {
      const own = a === 'ttc' && !routes.value.size ? surface : feedRoutes(a, surface.map((r) => routes.value.get(r)).filter((r) => !!r)), list = (k: string, l: string[]) => (l.length ? `${k}=${l.map(encodeURIComponent).join(',')}` : ''), q = '?' + [list('routes', own), list('vehicles', moving)].filter(Boolean).join('&');
      jobs.push(pull(a, 'vehicles', q).then((f) => { sv = f.vehicles; at[a + '/vehicles'] = f.timestamp; }).catch(fail), pull(a, 'trips', '?' + list('routes', own)).then((f) => { st = f.trips; at[a + '/trips'] = f.timestamp; }).catch(fail));
    }
    // About one subway answer in three is empty. Keep the last one, which ages out by itself, and ask again soon.
    if (a === 'ttc' && mine.some(isRail)) jobs.push(pull(a, 'subway').then((f) => { if (f.trips.length) { rt = f.trips; at['ttc/subway'] = f.timestamp; } else next = 4000; }).catch(fail));
    await Promise.all(jobs);
    misses[a] = failed ? (misses[a] ?? 0) + 1 : 0;
    const stale = surface.length > 0 && (misses[a] >= 2 || (!!at[a + '/vehicles'] && nowSec() - at[a + '/vehicles'] > FEED_MAX_AGE));
    if (stale) quiet.push(a);
    if (stale && a === 'ttc') { const b = await Promise.all(surface.slice(0, 4).map(backupVehicles)); if (b.some((x) => x.length)) { sv = b.flat(); at['ttc/vehicles'] = nowSec(); backup = true; } }
    if (!failed) mine.forEach((r) => covered.add(r));
    // York Region, Durham and Calgary do not say which way a vehicle faces. Its line does
    for (const v of sv) if (v.bearing === null) { const f = files.value.get(v.routeId); if (f) v.bearing = headingOnLine(f, v.tripId, v, st.find((t) => t.tripId === v.tripId)?.stops.find((s) => s.time >= nowSec() - 20)?.seq); }
    // Shown as each agency answers, so a slow one does not hold up the others
    parts.set(a, { vehicles: sv, trips: [...st, ...rt] }); publish();
  }));
  for (const r of [...covered]) if (!ids.includes(r)) covered.delete(r);
  feedState.value = { quiet, backup };
  now.value = nowSec();
  busy = false;
  // Not waited for: alerts must never hold up the times
  const every = all.some((w) => w.everyAlert);
  for (const a of agencies.value) if (AGENCIES[a].live.alerts && (every || a === region.agencies[0] || asking.includes(a)) && nowSec() - (alertsAt[a] ?? 0) > 90) {
    const was = alertsAt[a] ?? 0; alertsAt[a] = nowSec();
    pull(a, 'alerts').then((f) => { alertsBy.set(a, f.alerts.map(readAlert)); alerts.value = region.agencies.flatMap((x) => alertsBy.get(x) ?? []); }).catch(() => { alertsAt[a] = was; });
  }
  schedulePoll(again ? 50 : next);
}
effect(() => { if (session.value === 'in' && cityChosen.value) schedulePoll(0); });

/** UmoIQ, the older TTC feed: positions and a direction, but no trip, so it can fill a route map and nothing more. */
async function backupVehicles(route: string): Promise<Vehicle[]> {
  try {
    const j = await (await fetch(`https://retro.umoiq.com/service/publicJSONFeed?command=vehicleLocations&a=ttc&r=${route}&t=0`)).json();
    return ([] as any[]).concat(j.vehicle || []).map((v) => ({ id: v.id, tripId: `backup-${v.id}`, routeId: route, relationship: 0, lat: +v.lat, lon: +v.lon, bearing: +v.heading >= 0 ? +v.heading : null, speed: +v.speedKmHr / 3.6, timestamp: nowSec() - +v.secsSinceReport, stopId: '', seq: 0, status: 2, occupancy: null, dir: +(/_(\d)_/.exec(v.dirTag || '')?.[1] ?? -1) }));
  } catch { return []; }
}

// ---------- saved items ----------
export interface TripFav { from: Place; to: Place; fromHere?: boolean; pinned?: string; first?: { route: string; stop: string; stopName: string; alight: string; walk: number; headsign: string }; uses?: number[] }
export interface RouteFav { route: string; dir: number; stop?: string; uses?: number[] }
export interface StopFav { stop: string; name: string; uses?: number[] }
export interface PlaceFav extends Place { icon?: 'home' | 'work' | 'pin' }
export type Saved = { id: string; updated?: number } & ({ kind: 'trip'; data: TripFav } | { kind: 'route'; data: RouteFav } | { kind: 'stop'; data: StopFav } | { kind: 'place'; data: PlaceFav });
export const saved = stored<Saved[]>('saved', []);
/** Saved items of the city on screen. The others wait for their own city. */
export const mine = computed(() => saved.value.filter((s) => (s.kind === 'route' ? region.agencies.includes(agencyOf(s.data.route)) : s.kind === 'stop' ? region.agencies.includes(agencyOf(s.data.stop)) : inCity(s.kind === 'trip' ? s.data.to : s.data))));
export const byId = computed(() => new Map(saved.value.map((s) => [s.id, s])));
export async function loadSaved() { if (open.value) return; try { const r = await api('saved'); if (r.ok) saved.value = (await r.json()).items; } catch { /* the copy on this device still shows */ } }
export async function save(item: Saved, quiet = false) {
  const before = saved.value;
  saved.value = before.some((s) => s.id === item.id) ? before.map((s) => (s.id === item.id ? item : s)) : [...before, item];
  if (open.value) return true;
  try { const r = await api('saved/' + encodeURIComponent(item.id), { method: 'PUT', body: JSON.stringify({ kind: item.kind, data: item.data }) }); if (!r.ok) throw new Error((await r.json()).error); return true; }
  catch (e) { if (!quiet) { saved.value = before; say(e instanceof Error && e.message && !/fetch/i.test(e.message) ? e.message : 'Not saved. Check your connection and try again.'); } return false; }
}
export async function unsave(id: string) {
  const before = saved.value; saved.value = before.filter((s) => s.id !== id);
  if (open.value) return;
  try { const r = await api('saved/' + encodeURIComponent(id), { method: 'DELETE' }); if (!r.ok) throw new Error(); } catch { saved.value = before; say('Not removed. Check your connection and try again.'); }
}
/** Remembers the hour a favourite was used, so the cards can follow the time of day. */
export function used(id: string) {
  const s = byId.value.get(id); if (!s || s.kind === 'place') return;
  const uses = [...(s.data.uses ?? Array(24).fill(0))]; uses[cityHour(nowSec())]++;
  save({ ...s, data: { ...s.data, uses } } as Saved, true);
}
export function byHour(list: Saved[], hour: number): Saved[] {
  const score = (s: Saved) => { const u = (s.data as TripFav).uses; return u ? u.reduce((t, n, h) => { const d = Math.min(Math.abs(h - hour), 24 - Math.abs(h - hour)); return t + n * (d === 0 ? 1 : d === 1 ? 0.6 : d === 2 ? 0.2 : 0); }, 0) : 0; };
  return list.map((s, i) => ({ s, i, v: score(s) })).sort((a, b) => b.v - a.v || a.i - b.i).map((x) => x.s);
}
const key = (p: Place) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`.replace(/,/g, '_');
export const tripId = (from: Place, to: Place, here?: boolean) => `trip:${here ? 'here' : key(from)}:${key(to)}`;

// ---------- the trip being followed ----------
export interface ActiveTrip { it: Itinerary; from: Place; to: Place; step: number; aboard: string | null; aboardVehicle?: string; startedAt: number; planned?: number }
export const activeTrip = stored<ActiveTrip | null>(region.id === 'gta' ? 'active-trip' : 'active-trip-' + region.id, null);
if (activeTrip.peek() && nowSec() - activeTrip.peek()!.startedAt > 4 * 3600) activeTrip.value = null;

// ---------- where you are, only when asked ----------
export const here = signal<{ lat: number; lon: number; accuracy: number; at: number } | null>(null);
export const locating = signal(false);
/** Why there is no position, when only you can change that. The help card explains it (ui/WhereHelp.tsx). */
export const noPlace = signal<'blocked' | 'silent' | null>(null);
const found = (s: Spot) => {
  here.value = { ...s, at: nowSec() }; me.value = { lat: s.lat, lon: s.lon }; noPlace.value = null; last = { ...s, when: Date.now() }; if (!watch) follow();
  // Phones can be set to share only a rough position. It hardly ever changes, so the dot would seem stuck
  if (s.accuracy > 900 && !roughSaid) { roughSaid = true; say(`Your phone shares only a rough location, within about ${Math.round(s.accuracy / 1000) || 1} km. Allow precise location to be followed.`); }
};
let last: Spot & { when: number } | null = null, tried = 0, roughSaid = false;
let asking: Promise<{ lat: number; lon: number } | null> | null = null;
/** `fresh` asks for a new position. Otherwise one from the last half minute will do. */
export function locate(fresh = false): Promise<{ lat: number; lon: number } | null> {
  if (!('geolocation' in navigator)) { say('This browser cannot share a location.'); return Promise.resolve(null); }
  if (asking) return asking;
  // While you are being followed the latest position is the one. A browser asked for a newer one would wait until you move
  if (watch && last && Date.now() - last.when < 25000) { found({ lat: last.lat, lon: last.lon, accuracy: last.accuracy }); return Promise.resolve(here.value); }
  stop(); // and starting afresh makes it look again
  locating.value = wanted = true; noPlace.value = null;
  return asking = ask(navigator.geolocation, fresh, found).then((a) => {
    locating.value = false; asking = null;
    if (typeof a === 'object') { found(a); return here.value; }
    if (a === 'unknown') say('Your location was not found. Type an address instead.'); else noPlace.value = a;
    if (a !== 'blocked') follow();
    return null;
  });
}

/** Your position, kept up to date while the app is in view, from the first time you ask for it anywhere in the app. `here` is
    where you were when you last asked: lists and searches use that one, so they do not move under your finger. */
export const me = signal<{ lat: number; lon: number } | null>(null);
let watch = 0, wanted = false;
const stop = () => { if (watch) navigator.geolocation.clearWatch(watch); watch = 0; };
// It also starts when you come back from the phone's settings, where you may just have allowed it
const follow = () => {
  stop(); if (!wanted || document.hidden) return;
  watch = navigator.geolocation.watchPosition(({ coords: c }) => { last = { lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, when: Date.now() }; me.value = { lat: c.latitude, lon: c.longitude }; noPlace.value = null; }, (e) => { if (e.code === 1) stop(); }, { enableHighAccuracy: true, maximumAge: 5000 });
};
document.addEventListener('visibilitychange', follow); addEventListener('pageshow', follow);
// A phone may stop sending positions without saying so, for one after its screen was off. Asking again starts it again
setInterval(() => { if (watch && !asking && !document.hidden && Date.now() - Math.max(last?.when ?? 0, tried) > 20000) { tried = Date.now(); follow(); } }, 5000);
/** iOS and Chrome keep a "no" until the page opens again, so trying again opens it again and asks at once. */
export const askAgain = () => { sessionStorage.setItem('ask-again', '1'); location.reload(); };
export const askedAgain = () => { const yes = sessionStorage.getItem('ask-again') === '1'; sessionStorage.removeItem('ask-again'); return yes; };

// ---------- look ----------
export const theme = stored<'auto' | 'light' | 'dark'>('theme', 'auto');
const media = matchMedia('(prefers-color-scheme: dark)'), systemDark = signal(media.matches);
media.addEventListener('change', (e) => { systemDark.value = e.matches; });
export const dark = computed(() => (theme.value === 'auto' ? systemDark.value : theme.value === 'dark'));
