import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { alerts, login, logout, meta, mine as inThisCity, now, nowSec, open, region, save, saved, say, session, theme, unsave, want, type PlaceFav, type Saved } from '../data.ts';
import { effectName, isAccess, isActive, isMajor } from '../lib/alerts.ts';
import type { Place } from '../lib/planner.ts';
import { scene, emptyScene } from '../scene.ts';
import { AGENCIES, agencyOf } from '../lib/regions.ts';
import { AgencyPills, AlertLine, Empty, Segments } from './bits.tsx';
import { PlaceField } from './Plan.tsx';
import { cityDate } from '../lib/time.ts';
import { Icon } from './icons.tsx';

export const REPO = 'https://github.com/saad-git-007/toronto-transit';
const plain = () => { useEffect(() => { scene.value = emptyScene; }, []); };

export function AlertsScreen() {
  plain(); useEffect(() => want({ routes: [], vehicles: [], everyAlert: true }), []);
  const of = useSignal('');
  const mine = new Set(saved.value.flatMap((s) => (s.kind === 'route' ? [s.data.route] : s.kind === 'trip' ? [s.data.first?.route ?? ''] : []))), now_ = alerts.value.filter((a) => isActive(a, now.value)), on = now_.filter((a) => !of.value || agencyOf(a.id) === of.value);
  const major = on.filter((a) => isMajor(a)).sort((a, b) => +b.routes.some((r) => mine.has(r)) - +a.routes.some((r) => mine.has(r))), access = on.filter(isAccess), rest = on.filter((a) => !isMajor(a) && !isAccess(a));
  const part = (t: string, l: typeof on) => l.length > 0 && <section aria-label={t}><h2>{t} <span class="count">{l.length}</span></h2>{l.map((a) => <AlertLine key={a.id} a={a} />)}</section>;
  return <><h1>Alerts</h1><AgencyPills all value={of.value} onChange={(a) => { of.value = a; }} count={(a) => now_.filter((x) => agencyOf(x.id) === a).length} />{on.length ? <>{part('Happening now', major)}{part('Longer changes', rest)}{part('Elevators and escalators', access)}</> : <Empty icon="check" title="No alerts loaded">Either nothing is wrong or the alerts have not arrived yet.</Empty>}</>;
}

export function PlacesScreen() {
  plain();
  const at = useSignal<Place | null>(null), name = useSignal(''), icon = useSignal<'home' | 'work' | 'pin'>('pin'), list = inThisCity.value.filter((s) => s.kind === 'place') as (Saved & { kind: 'place' })[];
  const add = async (e: Event) => { e.preventDefault(); if (!at.value) return; const n = name.value.trim() || at.value.name; if (await save({ id: 'place:' + crypto.randomUUID(), kind: 'place', data: { name: n, lat: at.value.lat, lon: at.value.lon, detail: at.value.name, icon: icon.value } })) { say(`${n} saved.`); at.value = null; name.value = ''; icon.value = 'pin'; } };
  return <><h1>Saved places</h1><p class="lead">Home, work and anywhere else you go often. {open.value ? 'Kept on this device only.' : 'Kept in your private database.'}</p>
    {list.length ? <div class="rows">{list.map((p) => <div class="row" key={p.id}><Icon n={p.data.icon === 'home' ? 'home' : p.data.icon === 'work' ? 'work' : 'pin'} /><span>{p.data.name}<small>{p.data.detail}</small></span><button type="button" class="icon-btn" aria-label={`Remove ${p.data.name}`} onClick={() => unsave(p.id)}><Icon n="trash" size={18} /></button></div>)}</div> : <Empty icon="pin" title="No saved places yet" />}
    <form class="card form" onSubmit={add}><h2>Add a place</h2><PlaceField label="Address or stop" value={at.value} allowHere onPick={(p, h) => { at.value = h ? { ...p, name: 'Where I was' } : p; }} />
      <Segments label="Kind" value={icon.value} options={[['home', 'Home'], ['work', 'Work'], ['pin', 'Other']]} onChange={(v) => { icon.value = v; if (!name.value || ['Home', 'Work'].includes(name.value)) name.value = v === 'home' ? 'Home' : v === 'work' ? 'Work' : ''; }} />
      <div class="field"><label for="pname">Name</label><input id="pname" value={name.value} maxLength={40} onInput={(e) => { name.value = e.currentTarget.value; }} /></div><button class="btn btn-primary" disabled={!at.value}>Save place</button></form></>;
}

export function SettingsScreen() {
  plain();
  const download = () => { const b = new Blob([JSON.stringify({ app: 'toronto-transit', version: 1, saved: saved.value }, null, 1)], { type: 'application/json' }), u = URL.createObjectURL(b), a = document.createElement('a'); a.href = u; a.download = `transit-favourites-${cityDate(nowSec()).replace(/(\d{4})(\d\d)/, '$1-$2-')}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
  // A damaged or edited file must not break the home screen
  const text = (x: unknown) => typeof x === 'string' && x.length > 0 && x.length < 400, spot = (p: any) => !!p && text(p.name) && Number.isFinite(p.lat) && Number.isFinite(p.lon);
  const sound = (s: any) => !!s && text(s.id) && !!s.data && (s.kind === 'trip' ? spot(s.data.from) && spot(s.data.to) && (!s.data.first || (text(s.data.first.route) && text(s.data.first.stop) && Number.isFinite(s.data.first.walk))) : s.kind === 'route' ? text(s.data.route) && Number.isInteger(s.data.dir) : s.kind === 'stop' ? text(s.data.stop) && text(s.data.name) : s.kind === 'place' && spot(s.data));
  const restore = async (f?: File) => { if (!f) return; try { const j = JSON.parse(await f.text()); if (j.app !== 'toronto-transit' || !Array.isArray(j.saved)) throw 0; let n = 0; for (const s of (j.saved as Saved[]).filter(sound)) if (await save({ id: s.id, kind: s.kind, data: s.data } as Saved)) n++; say(`${n} of ${j.saved.length} saved items restored.`); } catch { say('That file is not a backup from this app.'); } };
  return <><h1>Settings</h1>
    <section class="card form"><h2>Appearance</h2><Segments label="Theme" value={theme.value} options={[['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']]} onChange={(v) => { theme.value = v; }} /></section>
    <section class="card form"><h2>Backup</h2><p>{saved.value.length} saved {saved.value.length === 1 ? 'item' : 'items'}. The file holds your saved addresses, so keep it somewhere private.</p><div class="actions"><button type="button" class="btn" onClick={download} disabled={!saved.value.length}>Export a copy</button><label class="btn">Restore from a file<input type="file" accept="application/json,.json" class="sr-only" onChange={(e) => { restore(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} /></label></div></section>
    {open.value ? <section class="card form"><h2>This device</h2><p>Favourites and places are kept in this browser and are never sent to the app's server. Clearing your browser data removes them. To move them to another device, export a copy and restore it there.</p></section> : <section class="card form"><h2>This device</h2><p>You stay logged in for 180 days. Changing the passcode logs every device out.</p><button type="button" class="btn" onClick={logout}>Log out</button></section>}</>;
}

export function AboutScreen() {
  plain(); const feeds = meta.value?.feeds ?? {}, here = region.agencies.filter((a) => feeds[a]), d = (s = '') => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`;
  return <><h1>Data and credits</h1><section class="card form"><h2>Where the data comes from</h2>
    <p>Schedules, live vehicles and alerts come from each agency’s own open data, listed below.</p>
    <p>Trips are planned on this device from those schedules, and by <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a>, which also finds addresses. Your start and destination are sent there when you search.</p>
    <p>Map: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a>, data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>. The map service can see the area you are viewing.</p></section>
    <section class="card form"><h2>Agencies in {region.name}</h2><ul class="sources">{here.map((a) => { const x = AGENCIES[a], f = feeds[a]; return <li key={a}><b>{x.name}</b><span>{x.live.trips ? 'Live times' : 'Schedule only'}, {f.start ? `valid ${d(f.start)} to ${d(f.end)}` : `valid to ${d(f.end)}`}</span><a href={x.credit.url} target="_blank" rel="noopener">{x.credit.text}</a></li>; })}</ul></section>
    <section class="card form"><h2>This app</h2><p>A personal project, not run or endorsed by any transit agency. The TTC logo is the TTC’s trademark and only marks its vehicles. Times can be wrong, so allow extra time for trips that matter.</p><p>Bunching rule from <a href="https://github.com/amirpatel32003/ttc-live" target="_blank" rel="noopener">ttc-live</a> by Amir Patel, MIT licence.</p><p><a href={REPO} target="_blank" rel="noopener">Source code and contact</a></p></section></>;
}

export function LoginScreen() {
  const code = useSignal(''), error = useSignal(''), busy = useSignal(false);
  const go = async (e: Event) => { e.preventDefault(); busy.value = true; error.value = await login(code.value); busy.value = false; };
  if (session.value === 'offline') return <div class="login"><h1>No connection</h1><p class="lead">The app could not reach its server.</p><button type="button" class="btn btn-primary" onClick={() => location.reload()}>Try again</button></div>;
  return <form class="login" onSubmit={go}><div class="login-head"><span class="login-mark" aria-hidden="true"><Icon n="route" size={26} /></span><h1>Transit</h1></div><p class="lead">Enter your passcode. This device stays logged in for 180 days.</p>
    <div class="field"><label for="pass">Passcode</label><input id="pass" type="password" autocomplete="current-password" value={code.value} required onInput={(e) => { code.value = e.currentTarget.value; }} aria-describedby="pass-err" aria-invalid={!!error.value} /></div>
    <p class="error" id="pass-err" role="alert">{error.value}</p><button class="btn btn-primary btn-wide" disabled={busy.value}>{busy.value ? 'Checking…' : 'Log in'}</button></form>;
}
