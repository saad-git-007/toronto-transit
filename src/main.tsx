import { render, type ComponentType } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import '@fontsource-variable/manrope';
import './styles.css';
import { back, checkSession, dark, expired, feedState, live, loadSchedule, now, page, scheduleError, session, toast } from './data.ts';
import { effect } from '@preact/signals';
import { FEED_MAX_AGE } from './lib/live.ts';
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

const SCREENS: Record<string, [ComponentType, 'low' | 'mid' | 'high', string]> = {
  '': [HomeScreen, 'mid', 'Home'], plan: [PlanScreen, 'mid', 'Plan a trip'], trip: [TripScreen, 'low', 'Your trip'], near: [NearScreen, 'low', 'Nearby'], routes: [RoutesScreen, 'high', 'Routes'], route: [RouteScreen, 'low', 'Route'],
  stop: [StopScreen, 'low', 'Stop'], alerts: [AlertsScreen, 'high', 'Alerts'], places: [PlacesScreen, 'high', 'Saved places'], settings: [SettingsScreen, 'high', 'Settings'], about: [AboutScreen, 'high', 'Data and credits'],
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
  useEffect(() => attachGlass(el.current!), []);
  useEffect(redrawGlass, [at]);
  return <canvas class="lens" ref={el} aria-hidden="true" />;
}

function FeedNote() {
  const l = live.value, quiet = l.tripsAt > 0 && now.value - Math.max(l.tripsAt, l.subwayAt) > FEED_MAX_AGE;
  const text = scheduleError.value || (navigator.onLine === false ? 'You are offline. Times are from the schedule.' : expired.value ? 'The TTC schedule on file has expired. Times may be wrong until it updates.' : feedState.value.failing || quiet ? 'The TTC live feed is quiet. Times are from the schedule.' : '');
  return text ? <p class="feednote" role="status"><Icon n="info" size={16} />{text}{scheduleError.value && <button type="button" class="link" onClick={loadSchedule}>Try again</button>}</p> : null;
}

function App() {
  const s = session.value, name = page.value.parts[0] ?? '', [Screen, level, title] = SCREENS[name] ?? SCREENS[''], scroller = useRef<HTMLElement>(null), k = page.value.path;
  useEffect(() => { scroller.current?.scrollTo(0, 0); document.title = s === 'in' ? `${title} · Toronto transit` : 'Toronto transit'; }, [k, s]);
  if (s === 'checking') return <div class="ambient boot"><Loading what="Opening" /></div>;
  if (s !== 'in') return <div class="ambient boot"><main class="glass login-card"><LoginScreen /></main></div>;
  return <>
    <div class="ambient" aria-hidden="true" /><MapSlot />
    {picking.value ? <div class="pickbar glass" role="status"><Icon n="pin" /><span>Tap the map to choose a place</span><button type="button" class="btn btn-small" onClick={() => { picking.value = null; }}>Cancel</button></div> : null}
    <div class={`shell at-${level}${picking.value ? ' is-picking' : ''}`} ref={scroller as any}>
      <div class="spacer" />
      <main class={`sheet glass screen-${name || 'home'}`}><Lens at={k + level} /><span class="grab" aria-hidden="true" /><TopNav />{name && !['near', 'routes', 'alerts', 'trip'].includes(name) && <button type="button" class="backlink" onClick={back}><Icon n="back" size={16} />Back</button>}<FeedNote /><div class="screen" key={k}><Screen /></div></main>
    </div>
    {name !== 'trip' && <Dock />}
    <div class="toasts" role="status">{toast.value && <p class="toast" key={toast.value.id}>{toast.value.text}</p>}</div>
  </>;
}

effect(() => { const d = document.documentElement; d.classList.add('theme-swap'); d.dataset.theme = dark.value ? 'dark' : 'light'; tintGlass(dark.value); requestAnimationFrame(() => requestAnimationFrame(() => d.classList.remove('theme-swap'))); });
render(<App />, document.getElementById('app')!);
checkSession(); loadSchedule();
if ('serviceWorker' in navigator && import.meta.env.PROD) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
