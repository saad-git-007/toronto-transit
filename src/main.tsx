import { render, type ComponentType } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import '@fontsource-variable/manrope';
import './styles.css';
import { WhereHelp } from './ui/WhereHelp.tsx';
import { back, checkSession, cityChosen, dark, expired, feedState, loadSchedule, page, region, scheduleError, session, toast } from './data.ts';
import { effect } from '@preact/signals';
import { AGENCIES } from './lib/regions.ts';
import { CityScreen } from './ui/City.tsx';
import { picking } from './scene.ts';
import { AboutScreen, AlertsScreen, LoginScreen, PlacesScreen, SettingsScreen } from './ui/Other.tsx';
import { Dock, TopNav } from './ui/Dock.tsx';
import { HomeScreen, NearScreen } from './ui/Home.tsx';
import { PlanScreen } from './ui/Plan.tsx';
import { RouteScreen, RoutesScreen } from './ui/Route.tsx';
import { StopScreen } from './ui/Stop.tsx';
import { TripScreen } from './ui/Trip.tsx';
import { attachGlass, redrawGlass, tintGlass } from './ui/glass.ts';
import { Icon } from './ui/icons.tsx';
import { Loading } from './ui/bits.tsx';
import { down, Handle, restSheet, scrolled, track } from './ui/sheet.tsx';

const SCREENS: Record<string, [ComponentType, 'low' | 'mid' | 'high', string]> = {
  '': [HomeScreen, 'mid', 'Home'], plan: [PlanScreen, 'mid', 'Plan a trip'], trip: [TripScreen, 'low', 'Your trip'], near: [NearScreen, 'low', 'Nearby'], routes: [RoutesScreen, 'high', 'Routes'], route: [RouteScreen, 'low', 'Route'],
  stop: [StopScreen, 'low', 'Stop'], alerts: [AlertsScreen, 'high', 'Alerts'], places: [PlacesScreen, 'high', 'Saved places'], settings: [SettingsScreen, 'high', 'Settings'], about: [AboutScreen, 'high', 'Data and credits'], city: [CityScreen, 'high', 'Choose your city'],
};

function MapSlot() {
  const [View, set] = useState<ComponentType | null>(null);
  // The map library is the biggest download, so the cards paint first
  useEffect(() => { const t = setTimeout(() => import('./ui/Map.tsx').then((m) => set(() => m.default)).catch(() => {}), 50); return () => clearTimeout(t); }, []);
  return View ? <View /> : <div class="map" aria-hidden="true" />;
}

/** The bent-glass rim of the sheet. */
function Lens({ at }: { at: string }) {
  const el = useRef<HTMLCanvasElement>(null);
  useEffect(() => attachGlass(el.current!, 'sheet'), []);
  useEffect(() => redrawGlass('sheet'), [at]);
  return <canvas class="lens" ref={el} aria-hidden="true" />;
}

/** The map data's licences ask for this credit beside the map. It is here so that nothing covers the map itself. */
const MapCredit = () => <p class="mapcredit">Map: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a>, data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></p>;

function FeedNote() {
  const names = (l: string[]) => l.map((a) => AGENCIES[a].short).join(' and '), quiet = feedState.value.quiet, old = expired.value;
  const text = scheduleError.value || (navigator.onLine === false ? 'You are offline. Times are from the schedule.' : old.length ? `The ${names(old)} schedule on file has expired. Times may be wrong until it updates.` : quiet.length ? `The live feed from ${names(quiet)} is quiet. Its times are from the schedule.` : '');
  return text ? <p class="feednote" role="status"><Icon n="info" size={16} />{text}{scheduleError.value && <button type="button" class="link" onClick={() => loadSchedule('reload')}>Try again</button>}</p> : null;
}

function App() {
  const s = session.value, name = page.value.parts[0] ?? '', [Screen, level, title] = SCREENS[name] ?? SCREENS[''], k = page.value.path;
  useLayoutEffect(restSheet, [k, s, cityChosen.value]);
  useEffect(() => { document.title = s === 'in' ? `${title} · ${region.name} transit` : 'Transit'; }, [k, s]);
  if (s === 'checking') return <div class="ambient boot"><Loading what="Opening" /></div>;
  if (s !== 'in') return <div class="ambient boot"><main class="glass login-card"><LoginScreen /></main></div>;
  if (!cityChosen.value) return <div class="ambient boot"><main class="glass login-card"><CityScreen /></main></div>;
  return <>
    <div class="ambient" aria-hidden="true" /><MapSlot />
    {picking.value ? <div class="pickbar glass" role="status"><Icon n="pin" /><span>Tap the map to choose a place</span><button type="button" class="btn btn-small" onClick={() => { picking.value = null; }}>Cancel</button></div> : <Dock />}
    <div class={`shell at-${level} on-${name || 'home'}${picking.value ? ' is-picking' : ''}${down.value ? ' is-down' : ''}${scrolled.value ? ' is-scrolled' : ''}`} onScroll={track}>
      <div class="spacer"><i class="snap snap-down" /><i class="snap snap-rest" /></div>
      <main class="sheet">
        <div class="pane glass" aria-hidden="true"><Lens at={k + level} /></div>
        <Handle title={name ? title : 'Search and favourites'} />
        <div class="sheet-in"><TopNav />{name && !['near', 'routes', 'alerts', 'trip'].includes(name) && <button type="button" class="backlink" onClick={back}><Icon n="back" size={20} />Back</button>}<FeedNote /><div class="screen" key={k}><Screen /></div>{name !== 'trip' && <MapCredit />}</div>
      </main>
    </div>
    <WhereHelp />
    <div class="toasts" role="status">{toast.value && <p class="toast" key={toast.value.id}>{toast.value.text}</p>}</div>
  </>;
}

effect(() => { const d = document.documentElement; d.classList.add('theme-swap'); d.dataset.theme = dark.value ? 'dark' : 'light'; tintGlass(dark.value); requestAnimationFrame(() => requestAnimationFrame(() => d.classList.remove('theme-swap'))); });
// Safari may run this before the styles are here. The panel would then be placed by a layout without them, and open lowered
const start = () => render(<App />, document.getElementById('app')!), styles = document.querySelector<HTMLLinkElement>('link[rel=stylesheet]');
if (styles && !styles.sheet) for (const e of ['load', 'error']) styles.addEventListener(e, start, { once: true }); else start();
checkSession(); if (cityChosen.peek()) loadSchedule();
if ('serviceWorker' in navigator && import.meta.env.PROD) addEventListener('load', () => {
  // Files that arrived before the service worker did are not in its store yet, and without them the app would not open offline
  const keep = (r: ServiceWorkerRegistration) => r.active?.postMessage([...performance.getEntriesByType('resource').map((e) => e.name), `${location.origin}/data/${region.id}/net.json`]);
  navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((r) => { keep(r); setTimeout(() => keep(r), 8000); }).catch(() => {});
});
