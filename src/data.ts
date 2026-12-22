// App state: schedule files, live feeds, saved items, and the page you are on.
import { computed, effect, signal } from '@preact/signals';
import { decodeFeed, type Alert, type TripUpdate, type Vehicle } from './lib/gtfsrt.ts';
import { FEED_MAX_AGE, isRail, noLive, type Live } from './lib/live.ts';
import { TRANSITOUS, type Itinerary, type Place } from './lib/planner.ts';
import type { Meta, RouteFile, RouteInfo } from './lib/schedule.ts';
import { stopIndex, type StopIndex, type StopsFile } from './lib/stops.ts';
import { torontoDate, torontoHour } from './lib/time.ts';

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
/** The TTC replaces its schedule every few weeks. Past its last day, trip ids stop matching the live feed. */
export const expired = computed(() => !!meta.value && torontoDate(now.value) > meta.value.feed.end);
const getJson = async (f: string) => { const r = await fetch('/data/' + f); if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) throw new Error(`${f}: ${r.status}`); return r.json(); };
export async function loadSchedule() {
  try {
    const [m, r, s] = await Promise.all([getJson('meta.json'), getJson('routes.json'), getJson('stops.json')]);
    meta.value = m; routes.value = new Map((r as RouteInfo[]).map((x) => [x.id, x])); stops.value = stopIndex(s as StopsFile); scheduleError.value = '';
  } catch { scheduleError.value = 'The TTC schedule did not load. Check your connection.'; }
}
const pending = new Map<string, Promise<void>>();
export function needRoutes(ids: string[]): Promise<unknown> {
  return Promise.all(ids.filter((id) => id && !files.value.has(id)).map((id) => {
    let p = pending.get(id);
    if (!p) { p = getJson(`route/${encodeURIComponent(id)}.json`).then((f) => { files.value = new Map(files.value).set(id, f); }).catch(() => {}).finally(() => pending.delete(id)); pending.set(id, p); }
    return p;
  }));
}

// ---------- live feeds ----------
export const live = signal<Live>(noLive());
export const alerts = signal<Alert[]>([]);
export const feedState = signal<{ failing: boolean; backup: boolean }>({ failing: false, backup: false });
interface Want { routes: string[]; vehicles: string[] }
const wants = new Map<symbol, Want>();
let timer = 0, alertsAt = 0, busy = false, again = false, misses = 0;
const PERIOD = 15000;

export function want(w: Want): () => void {
  const k = Symbol(); wants.set(k, w);
  const have = live.value, fresh = w.routes.every((r) => covered.has(r)) && nowSec() - have.tripsAt < 20;
  if (!fresh) schedulePoll(30);
  return () => { wants.delete(k); };
}
const covered = new Set<string>();
function schedulePoll(ms: number) { clearTimeout(timer); timer = window.setTimeout(poll, ms); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) { now.value = nowSec(); schedulePoll(0); } else clearTimeout(timer); });

const pull = async (path: string) => { const r = await api('feed/' + path); if (!r.ok) throw new Error(String(r.status)); return decodeFeed(new Uint8Array(await r.arrayBuffer())); };

async function poll() {
  if (document.hidden || session.value !== 'in') return;
  if (busy) { again = true; return; }
  busy = true; again = false;
  const ids = new Set([...wants.values()].flatMap((w) => w.routes)), surface = [...ids].filter((r) => !isRail(r)).sort(), rail = [...ids].some(isRail);
  const extra = [...new Set([...wants.values()].flatMap((w) => w.vehicles))].filter(Boolean);
  let next = PERIOD, failed = false;
  const jobs: Promise<void>[] = [];
  let sv: Vehicle[] | null = null, st: TripUpdate[] | null = null, rt: TripUpdate[] | null = null, tripsAt = live.value.tripsAt, vehiclesAt = live.value.vehiclesAt, subwayAt = live.value.subwayAt;
  const q = `routes=${surface.join(',')}`;
  if (surface.length) {
    jobs.push(pull(`vehicles?${q}${extra.length ? `&vehicles=${extra.join(',')}` : ''}`).then((f) => { sv = f.vehicles; vehiclesAt = f.timestamp; }).catch(() => { failed = true; }));
    jobs.push(pull(`trips?${q}`).then((f) => { st = f.trips; tripsAt = f.timestamp; }).catch(() => { failed = true; }));
  }
  // About one subway answer in three is empty. Keep the last one, which ages out by itself, and ask again soon.
  if (rail) jobs.push(pull('subway').then((f) => { if (f.trips.length) { rt = f.trips; subwayAt = f.timestamp; } else next = 4000; }).catch(() => { failed = true; }));
  // Not waited for: alerts must never hold up the times
  if (nowSec() - alertsAt > 90) { const was = alertsAt; alertsAt = nowSec(); pull('alerts').then((f) => { alerts.value = f.alerts; }).catch(() => { alertsAt = was; }); }
  await Promise.all(jobs);
  misses = failed ? misses + 1 : 0;
  let backup = false;
  if (surface.length && (misses >= 2 || (vehiclesAt && nowSec() - vehiclesAt > FEED_MAX_AGE))) {
    const b = await Promise.all(surface.slice(0, 4).map(backupVehicles));
    if (b.some((x) => x.length)) { sv = b.flat(); vehiclesAt = nowSec(); backup = true; }
  }
  const old = live.value, vs = sv ?? [...old.byId.values()], ts = [...(st ?? [...old.trips.values()].filter((t) => !isRail(t.routeId))), ...(rt ?? [...old.trips.values()].filter((t) => isRail(t.routeId)))];
  if (st) { covered.clear(); surface.forEach((r) => covered.add(r)); }
  live.value = { trips: new Map(ts.map((t) => [t.tripId, t])), byTrip: new Map(vs.filter((v) => v.tripId).map((v) => [v.tripId, v])), byId: new Map(vs.map((v) => [v.id, v])), tripsAt, vehiclesAt, subwayAt };
  feedState.value = { failing: misses >= 2, backup };
  now.value = nowSec();
  busy = false;
  schedulePoll(again ? 50 : next);
}
effect(() => { if (session.value === 'in') schedulePoll(0); });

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
  const uses = [...(s.data.uses ?? Array(24).fill(0))]; uses[torontoHour(nowSec())]++;
  save({ ...s, data: { ...s.data, uses } } as Saved, true);
}
export function byHour(list: Saved[], hour: number): Saved[] {
  const score = (s: Saved) => { const u = (s.data as TripFav).uses; return u ? u.reduce((t, n, h) => { const d = Math.min(Math.abs(h - hour), 24 - Math.abs(h - hour)); return t + n * (d === 0 ? 1 : d === 1 ? 0.6 : d === 2 ? 0.2 : 0); }, 0) : 0; };
  return list.map((s, i) => ({ s, i, v: score(s) })).sort((a, b) => b.v - a.v || a.i - b.i).map((x) => x.s);
}
const key = (p: Place) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`.replace(/,/g, '_');
export const tripId = (from: Place, to: Place, here?: boolean) => `trip:${here ? 'here' : key(from)}:${key(to)}`;

// ---------- the trip being followed ----------
export interface ActiveTrip { it: Itinerary; from: Place; to: Place; step: number; aboard: string | null; startedAt: number; planned?: number }
export const activeTrip = stored<ActiveTrip | null>('active-trip', null);
if (activeTrip.peek() && nowSec() - activeTrip.peek()!.startedAt > 4 * 3600) activeTrip.value = null;

// ---------- where you are, only when asked ----------
export const here = signal<{ lat: number; lon: number; accuracy: number; at: number } | null>(null);
export const locating = signal(false);
export function locate(): Promise<{ lat: number; lon: number } | null> {
  if (!('geolocation' in navigator)) { say('This browser cannot share a location.'); return Promise.resolve(null); }
  locating.value = true;
  return new Promise((ok) => navigator.geolocation.getCurrentPosition(
    (p) => { here.value = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, at: nowSec() }; locating.value = false; ok(here.value); },
    (e) => { locating.value = false; say(e.code === 1 ? 'Location is blocked for this site. Allow it in your browser settings, or type an address.' : 'Your location was not found. Type an address instead.'); ok(null); },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
  ));
}

/** Your position, kept up to date while the app is in view. The dot under the map's zoom buttons starts it. */
export const me = signal<{ lat: number; lon: number } | null>(null);
let watch = 0, wanted = false;
const follow = () => {
  if (watch) { navigator.geolocation.clearWatch(watch); watch = 0; }
  if (wanted && !document.hidden) watch = navigator.geolocation.watchPosition((p) => { me.value = { lat: p.coords.latitude, lon: p.coords.longitude }; }, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
};
document.addEventListener('visibilitychange', follow);
export async function goLive() { const at = await locate(); if (at) { me.value = at; if (!wanted) { wanted = true; follow(); } } return at; }

// ---------- look ----------
export const theme = stored<'auto' | 'light' | 'dark'>('theme', 'auto');
const media = matchMedia('(prefers-color-scheme: dark)'), systemDark = signal(media.matches);
media.addEventListener('change', (e) => { systemDark.value = e.matches; });
export const dark = computed(() => (theme.value === 'auto' ? systemDark.value : theme.value === 'dark'));
