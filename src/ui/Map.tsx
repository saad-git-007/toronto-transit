import { useEffect, useRef } from 'preact/hooks';
import { effect, signal } from '@preact/signals';
import { LngLatBounds, Map as GL, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { dark, go, goLive, here, locating, me as live, page, say } from '../data.ts';
import { FEED_MAX_AGE } from '../lib/live.ts';
import { copyMap, showGlass } from './glass.ts';
import { down, lowerSheet, sheetTop } from './sheet.tsx';
import { nightStyle } from './night.ts';
import { picking, refit, scene, type Scene, type SceneVehicle } from '../scene.ts';
import { busSvg, trainSvg } from './icons.tsx';

setWorkerUrl(workerUrl);
/** The map opens flat. Liberty carries a `building-3d` layer from zoom 14 up, so tilting it by hand shows the buildings. */
const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const SKY = { light: { 'sky-color': '#a9cdf5', 'horizon-color': '#eef4fb', 'fog-color': '#eef2f5', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75 }, dark: { 'sky-color': '#0a1226', 'horizon-color': '#24345a', 'fog-color': '#1a2440', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75 } };
const dress = (night: boolean) => (_: unknown, next: StyleSpecification): StyleSpecification => ({ ...(night ? nightStyle(next) : next), sky: SKY[night ? 'dark' : 'light'] });
const BOUNDS: [[number, number], [number, number]] = [[-80.4, 43.2], [-78.4, 44.3]];
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wide = () => matchMedia('(min-width: 1021px)').matches;
const sideways = () => matchMedia('(max-width: 1020px) and (max-height: 520px) and (orientation: landscape)').matches;
/** The part of the map no panel or button covers. */
const padding = () => (wide() ? { top: 60, bottom: 60, left: 530, right: 96 } : sideways() ? { top: 60, bottom: 34, left: Math.round(innerWidth * 0.54) + 62, right: 92 } : { top: (document.querySelector<HTMLElement>('.shell')?.offsetTop ?? 84) + 26, left: 72, right: 92, bottom: Math.max(0, innerHeight - sheetTop()) + 26 });

function fc(features: any[]) { return { type: 'FeatureCollection' as const, features }; }

export default function MapView() {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const map = new GL({ container: el.current!, style: STYLE, transformStyle: dress(dark.peek()), center: [-79.3925, 43.6575], zoom: 11.6, pitch: 0, maxPitch: 85, attributionControl: false, maxBounds: BOUNDS });
    // The map's credit is a line in the panel (MapCredit in main.tsx), because the owner wants the map clear
    map.addControl(new NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
    (window as any).__map = map;
    let drawn = '', ready = false, lastFit = '', shownDark = dark.peek(), framed: [number, number][] = [], touched = false;
    const markers = new Map<string, { m: Marker; el: HTMLButtonElement; v: SceneVehicle; look: string; w: number; h: number }>();
    const me = document.createElement('div'); me.className = 'me'; me.setAttribute('role', 'img'); me.setAttribute('aria-label', 'You are here');
    const meMarker = new Marker({ element: me });

    // The live-position dot shares the zoom buttons' panel. The map stays centred on you until you move it or open something else
    const spot = document.createElement('button'), following = signal(false); spot.type = 'button'; spot.className = 'spot'; spot.innerHTML = '<span></span>';
    el.current!.querySelector('.maplibregl-ctrl-group')!.append(spot);
    const centre = (p: { lat: number; lon: number }) => frame([[p.lon - 0.004, p.lat - 0.003], [p.lon + 0.004, p.lat + 0.003]]);
    spot.onclick = async () => {
      const p = await goLive(); if (!p) return;
      if (p.lon < BOUNDS[0][0] || p.lon > BOUNDS[1][0] || p.lat < BOUNDS[0][1] || p.lat > BOUNDS[1][1]) { say('You are outside the area this map covers.'); return; }
      centre(p); following.value = true;
    };
    const stopSpot = effect(() => { spot.className = `spot${live.value ? ' is-live' : ''}${following.value ? ' is-following' : ''}${locating.value ? ' is-busy' : ''}`; spot.setAttribute('aria-label', live.value ? 'Centre on my live position' : 'Show my live position'); spot.title = spot.getAttribute('aria-label')!; spot.setAttribute('aria-pressed', String(following.value)); });

    const layers = () => {
      if (map.getSource('lines')) return;
      map.addSource('lines', { type: 'geojson', data: fc([]) }); map.addSource('stops', { type: 'geojson', data: fc([]) });
      const round = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
      map.addLayer({ id: 'ride-case', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'ride'], layout: round, paint: { 'line-color': css('--map-case'), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 5, 15, 11], 'line-opacity': ['case', ['get', 'faded'], 0.3, 0.9] } });
      map.addLayer({ id: 'ride', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'ride'], layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 7], 'line-opacity': ['case', ['get', 'faded'], 0.4, 1] } });
      map.addLayer({ id: 'walk', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'walk'], layout: round, paint: { 'line-color': css('--map-walk'), 'line-width': 4, 'line-dasharray': [0.1, 1.9] } });
      map.addLayer({ id: 'stop-dot', type: 'circle', source: 'stops', paint: { 'circle-color': css('--map-stop'), 'circle-stroke-color': css('--map-walk'), 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, ['match', ['get', 'kind'], 'end', 8, 'board', 7, 'alight', 7, 'via', 2.5, 1.5], 14, ['match', ['get', 'kind'], 'end', 8, 'board', 7, 'alight', 7, 'via', 3, 4.5]], 'circle-stroke-width': ['match', ['get', 'kind'], 'end', 4, 'board', 3, 'alight', 3, 1.5] } });
      map.addLayer({ id: 'stop-name', type: 'symbol', source: 'stops', filter: ['any', ['in', ['get', 'kind'], ['literal', ['end', 'board', 'alight']]], ['>=', ['zoom'], 15.5]], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-anchor': 'top', 'text-offset': [0, 0.9], 'text-max-width': 11, 'text-optional': true, 'symbol-sort-key': ['match', ['get', 'kind'], 'end', 0, 'board', 1, 'alight', 2, 3] }, paint: { 'text-color': css('--map-ink'), 'text-halo-color': css('--map-case'), 'text-halo-width': 1.8 } });
    };

    /** Turns the arrow to the vehicle's heading as it looks on the turned, tilted map, by projecting a point just ahead of it. */
    const point = ({ el: b, v, w, h: tall }: { el: HTMLElement; v: SceneVehicle; w: number; h: number }) => {
      if (v.bearing === null) return;
      const h = (v.bearing * Math.PI) / 180, a = map.project([v.lon, v.lat]), z = map.project([v.lon + (Math.sin(h) * 0.0004) / Math.cos((v.lat * Math.PI) / 180), v.lat + Math.cos(h) * 0.0004]), turn = Math.atan2(z.x - a.x, a.y - z.y), arrow = b.children[0] as HTMLElement;
      arrow.style.rotate = `${(turn * 180) / Math.PI}deg`;
      // The arrow grows out of the marker's edge, which is nearer when it points up or down than sideways
      arrow.style.setProperty('--r', `${Math.min(w / 2 / Math.max(Math.abs(Math.sin(turn)), 0.01), tall / 2 / Math.max(Math.abs(Math.cos(turn)), 0.01))}px`);
    };
    /** fitBounds assumes a flat map. On a tilted one the near side grows and slides under the sheet, so try the view, measure where the points land and correct it. */
    const frame = (pts: [number, number][]) => {
      framed = pts; touched = false;
      const pad = padding(), was = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }, b = new LngLatBounds(pts[0], pts[0]); pts.forEach((q) => b.extend(q));
      const w = innerWidth - pad.left - pad.right, h = Math.max(60, innerHeight - pad.top - pad.bottom), mid: [number, number] = [pad.left + w / 2, pad.top + h / 2];
      map.stop(); map.jumpTo({ center: b.getCenter(), zoom: Math.min(map.cameraForBounds(b)?.zoom ?? 13, 16) });
      for (let i = 0; i < 6; i++) {
        const s = pts.map((q) => map.project(q)), x0 = Math.min(...s.map((q) => q.x)), x1 = Math.max(...s.map((q) => q.x)), y0 = Math.min(...s.map((q) => q.y)), y1 = Math.max(...s.map((q) => q.y)), c = map.project(map.getCenter());
        map.jumpTo({ center: map.unproject([c.x + (x0 + x1) / 2 - mid[0], c.y + (y0 + y1) / 2 - mid[1]]) });
        const step = Math.log2(Math.min(w / Math.max(x1 - x0, 1), h / Math.max(y1 - y0, 1))); map.jumpTo({ zoom: Math.min(16, Math.max(9, map.getZoom() + Math.max(-2, Math.min(2, step)) * 0.9)) });
      }
      // One last centring after the final zoom
      const s = pts.map((q) => map.project(q)), c = map.project(map.getCenter()), xs = s.map((q) => q.x), ys = s.map((q) => q.y);
      const to = { center: map.unproject([c.x + (Math.min(...xs) + Math.max(...xs)) / 2 - mid[0], c.y + (Math.min(...ys) + Math.max(...ys)) / 2 - mid[1]]), zoom: map.getZoom() };
      map.jumpTo(was); map.easeTo({ ...to, duration: reduced() ? 0 : 700 });
    };

    const vehicle = (v: SceneVehicle, onVehicle?: (id: string) => void) => {
      let x = markers.get(v.id);
      if (!x) {
        const b = document.createElement('button'); b.type = 'button';
        b.innerHTML = `<span class="veh-arrow"><svg viewBox="0 0 26 22" aria-hidden="true"><path d="M13 3 23 20H3z" /><path d="M13 3 23 20H3z" /></svg></span><span class="veh-body">${v.rail ? trainSvg : busSvg}<b></b><i class="veh-eta"></i></span><span class="veh-tag"></span>`;
        x = { v, look: '', w: 52, h: 25, el: b, m: new Marker({ element: b }).setLngLat([v.lon, v.lat]).addTo(map) };
        markers.set(v.id, x);
      }
      const { el: b, m } = x; x.v = v;
      b.className = `veh veh-${v.tone}${v.due ? ' veh-due' : ''}${v.bunched ? ' veh-bunched' : ''}${v.estimated ? ' veh-est' : ''}${v.age > FEED_MAX_AGE ? ' veh-old' : ''} maplibregl-marker`;
      b.onclick = onVehicle ? (e) => { e.stopPropagation(); onVehicle(v.id); } : null; b.tabIndex = v.tone === 'other' ? -1 : 0;
      if (v.color) { b.style.setProperty('--badge', v.color); b.style.setProperty('--badge-ink', v.ink || '#fff'); }
      b.style.zIndex = v.due ? '4' : v.tone === 'mine' ? '3' : v.tone === 'next' ? '2' : '1';
      const arrow = b.children[0] as HTMLElement; arrow.style.display = v.bearing === null ? 'none' : '';
      // A train's place is worked out from station times, so its time is marked as approximate
      const eta = v.eta ? (v.estimated ? '~' : '') + v.eta : '', look = `${v.label}|${eta}|${v.tone}`;
      if (look !== x.look) { const body = b.children[1] as HTMLElement; x.look = look; body.querySelector('b')!.textContent = v.label; body.querySelector('i')!.textContent = eta; x.w = body.offsetWidth; x.h = body.offsetHeight; }
      (b.children[2] as HTMLElement).textContent = v.estimated && !eta ? 'estimated' : ''; point(x);
      b.setAttribute('aria-label', `${v.label}. ${v.due ? 'Next to arrive. ' : ''}${v.eta ? `${v.eta} to your stop. ` : ''}${v.title}`);
      m.setLngLat([v.lon, v.lat]);
    };

    const draw = (s: Scene) => {
      if (!ready) return;
      // Most ticks move only vehicles. Lines and stops are sent to the map again only when they differ
      const now = JSON.stringify([s.lines, s.stops]); if (now !== drawn) {
      drawn = now;
      (map.getSource('lines') as GeoJSONSource).setData(fc(s.lines.filter((l) => l.coords.length > 1).map((l) => ({ type: 'Feature', properties: { kind: l.kind, color: l.color, faded: !!l.faded }, geometry: { type: 'LineString', coordinates: l.coords } }))));
      (map.getSource('stops') as GeoJSONSource).setData(fc(s.stops.map((p) => ({ type: 'Feature', properties: { kind: p.kind, name: p.name, id: p.id || '' }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }))));
      }
      const on = new Set(s.vehicles.map((v) => v.id));
      for (const [id, x] of markers) if (!on.has(id)) { x.m.remove(); markers.delete(id); }
      s.vehicles.forEach((v) => vehicle(v, s.onVehicle)); map.triggerRepaint();
      const k = `${s.key}|${refit.value}`;
      if (s.fit?.length && k !== lastFit) {
        lastFit = k;
        frame(s.fit);
      } else if (!lastFit) { lastFit = 'downtown'; frame([[-79.42, 43.635], [-79.36, 43.675]]); }
    };
    // Vehicles under the panel or the dock would only shine through the glass and get in the way of the text
    const cover = () => { const over = ['.pane', '.dock-bar'].map((q) => document.querySelector(q)?.getBoundingClientRect()).filter((r) => !!r?.width) as DOMRect[]; for (const x of markers.values()) { const q = map.project(x.m.getLngLat()); x.el.toggleAttribute('data-under', over.some((r) => q.x > r.left && q.x < r.right && q.y - x.h / 2 > r.top - 4 && q.y < r.bottom)); } };
    document.addEventListener('scroll', cover, { capture: true, passive: true });
    map.on('style.load', () => { layers(); ready = true; drawn = ''; draw(scene.value); });
    // The glass sheet needs a copy of each frame, and the frame is only readable right here
    map.on('render', () => { cover(); const red = css('--badge'); copyMap(map.getCanvas(), [...markers.values()].map(({ m, v, w, h }) => { const p = map.project(m.getLngLat()), k = v.tone === 'other' ? 0.82 : 1; return { x: p.x, y: p.y, w: w * k, h: h * k, color: v.age > FEED_MAX_AGE ? '#5b6678' : v.color || red, alpha: v.tone === 'other' ? 0.6 : 1 }; })); });
    map.on('rotate', () => markers.forEach(point)); map.on('pitch', () => markers.forEach(point)); map.on('moveend', () => markers.forEach(point));
    map.on('load', () => { el.current?.classList.add('is-ready'); showGlass(); });
    map.on('click', (e) => {
      const pick = picking.value; if (pick) { pick({ lat: e.lngLat.lat, lon: e.lngLat.lng }); return; }
      const box: [[number, number], [number, number]] = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
      const f = map.queryRenderedFeatures(box, { layers: ['stop-dot'] }).find((x) => x.properties.id);
      if (f && page.value.parts[0] !== 'stop') go('/stop/' + f.properties.id); else lowerSheet();
    });
    const stopScene = effect(() => { refit.value; draw(scene.value); });
    const stopTheme = effect(() => { const d = dark.value; if (d === shownDark) return; shownDark = d; ready = false; map.setStyle(STYLE, { transformStyle: dress(d), diff: false }); });
    map.on('movestart', (e) => { if ((e as { originalEvent?: unknown }).originalEvent) { touched = true; following.value = false; lowerSheet(); } });
    // Lowering the panel frees half the screen, so show the same thing larger, unless the map was moved by hand
    const stopDown = effect(() => { down.value; if (ready && framed.length && !touched) frame(framed); });
    let shownPage = page.peek(); const stopPage = effect(() => { if (page.value !== shownPage) { shownPage = page.value; following.value = false; } });
    const stopMe = effect(() => { const h = live.value ?? here.value; if (h && live.value && following.peek()) centre(h); if (h) meMarker.setLngLat([h.lon, h.lat]).addTo(map); else meMarker.remove(); });
    return () => { document.removeEventListener('scroll', cover, { capture: true }); stopScene(); stopTheme(); stopDown(); stopMe(); stopPage(); stopSpot(); map.remove(); };
  }, []);
  return <div class="map" ref={el} role="region" aria-label="Live map" />;
}
