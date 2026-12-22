import { covers, declutter, edge, type Size } from '../lib/declutter.ts';
import { useEffect, useRef } from 'preact/hooks';
import { effect, signal } from '@preact/signals';
import { LngLatBounds, Map as GL, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { askedAgain, dark, go, here, inCity, locate, locating, me as live, page, region, routes, say, stops } from '../data.ts';
import { FEED_MAX_AGE } from '../lib/live.ts';
import type { Mode } from '../lib/regions.ts';
import { copyMap, showGlass } from './glass.ts';
import { down, lowerSheet, sheetTop } from './sheet.tsx';
import { nightStyle } from './night.ts';
import { picking, refit, scene, type Scene, type SceneVehicle } from '../scene.ts';
import { modeSvg, SOLID } from './icons.tsx';
import { signOf } from './look.ts';

setWorkerUrl(workerUrl);
/** The map opens flat. Liberty carries a `building-3d` layer from zoom 14 up, so tilting it by hand shows the buildings. */
const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const SKY = { light: { 'sky-color': '#a9cdf5', 'horizon-color': '#eef4fb', 'fog-color': '#eef2f5', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75 }, dark: { 'sky-color': '#0a1226', 'horizon-color': '#24345a', 'fog-color': '#1a2440', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75 } };
/** The map's own bus stops are only pictures. Ours take their place, and open when tapped. */
const OURS = ['any', ['==', ['get', 'class'], 'bus'], ['in', ['get', 'subclass'], ['literal', ['bus_stop', 'subway', 'tram_stop']]]];
const bare = (s: StyleSpecification): StyleSpecification => ({ ...s, layers: s.layers.map((l) => (l.id.startsWith('poi_') && 'filter' in l && l.filter ? { ...l, filter: ['all', l.filter, ['!', OURS]] } as unknown as typeof l : l)) });
const dress = (night: boolean) => (_: unknown, next: StyleSpecification): StyleSpecification => ({ ...(night ? nightStyle(bare(next)) : bare(next)), sky: SKY[night ? 'dark' : 'light'] });
/** A stop's sign: a white bus, streetcar or train on a blue square, drawn once at three times its size so it stays sharp. */
const SIGNS: Mode[] = ['bus', 'streetcar', 'lrt', 'subway', 'train'];
function sign(n: Mode) {
  const c = document.createElement('canvas').getContext('2d')!; c.canvas.width = c.canvas.height = 90; c.scale(3, 3);
  c.fillStyle = '#fff'; c.beginPath(); c.roundRect(0.5, 0.5, 29, 29, 8.5); c.fill(); c.fillStyle = '#1b67e3'; c.beginPath(); c.roundRect(2.5, 2.5, 25, 25, 6.5); c.fill();
  c.translate(5.7, 5.7); c.scale(0.775, 0.775); c.fillStyle = '#fff'; c.fill(new Path2D(SOLID[n]), 'evenodd'); return c.getImageData(0, 0, 90, 90);
}
/** Logos for the markers, by agency. The others show only what kind of vehicle it is, in their own colour. */
const LOGOS: Record<string, { src: string; w: number; h: number }> = { ttc: { src: '/logos/ttc.svg', w: 36, h: 14 } };
const [W, S, E, N] = region.box, // Wide enough that a long line still fits in the part above the panel
  BOUNDS: [[number, number], [number, number]] = [[W - 1.6, S - 3.2], [E + 1.6, N + 1.4]];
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
    const map = new GL({ container: el.current!, style: STYLE, transformStyle: dress(dark.peek()), center: region.centre, zoom: 11.6, pitch: 0, maxPitch: 85, attributionControl: false, maxBounds: BOUNDS });
    // The map's credit is a line in the panel (MapCredit in main.tsx), because the owner wants the map clear
    map.addControl(new NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
    (window as any).__map = map;
    let drawn = '', ready = false, gone = false, lastFit = '', shownDark = dark.peek(), framed: [number, number][] = [], touched = false;
    type Mark = { m: Marker; el: HTMLButtonElement; v: SceneVehicle; look: string; sizes: Size[]; w: number; h: number; dx: number; dy: number };
    const markers = new Map<string, Mark>(), where = (x: Mark) => { const p = map.project(x.m.getLngLat()); return { x: p.x + x.dx, y: p.y + x.dy }; };
    const me = document.createElement('div'); me.className = 'me'; me.setAttribute('role', 'img'); me.setAttribute('aria-label', 'You are here');
    const meMarker = new Marker({ element: me });

    // The live-position dot shares the zoom buttons' panel. The map stays centred on you until you move it or open something else
    const spot = document.createElement('button'), following = signal(false); spot.type = 'button'; spot.className = 'spot'; spot.innerHTML = '<span></span>';
    el.current!.querySelector('.maplibregl-ctrl-group')!.append(spot);
    const centre = (p: { lat: number; lon: number }) => frame([[p.lon - 0.004, p.lat - 0.003], [p.lon + 0.004, p.lat + 0.003]]);
    // The position may come long after the tap, when the phone asks you first. The map goes there unless you have moved on
    let owed = false; const arrive = (p: { lat: number; lon: number }) => {
      owed = false; if (!inCity(p)) { say(`You are outside the ${region.name} map.`); return; }
      centre(p); following.value = true;
    };
    spot.onclick = () => { owed = true; locate(); };
    const stopSpot = effect(() => { spot.className = `spot${live.value ? ' is-live' : ''}${following.value ? ' is-following' : ''}${locating.value ? ' is-busy' : ''}`; spot.setAttribute('aria-label', live.value ? 'Centre on my live position' : 'Show my live position'); spot.title = spot.getAttribute('aria-label')!; spot.setAttribute('aria-pressed', String(following.value)); });

    const layers = () => {
      if (map.getSource('lines')) return;
      map.addSource('lines', { type: 'geojson', data: fc([]) }); map.addSource('stops', { type: 'geojson', data: fc([]), promoteId: 'id' }); hidden = new Set();
      const round = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
      const way = { type: 'line' as const, source: 'lines', filter: ['==', ['get', 'kind'], 'way'] as any, layout: round };
      map.addLayer({ ...way, id: 'way-glow', paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 10, 15, 22], 'line-opacity': 0.24, 'line-blur': 2 } });
      map.addLayer({ ...way, id: 'way', paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 15, 5], 'line-opacity': 0.7 } });
      map.addLayer({ id: 'ride-case', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'ride'], layout: round, paint: { 'line-color': css('--map-case'), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 5, 15, 11], 'line-opacity': ['case', ['get', 'faded'], 0.3, 0.9] } });
      map.addLayer({ id: 'ride', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'ride'], layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 7], 'line-opacity': ['case', ['get', 'faded'], 0.4, 1] } });
      map.addLayer({ id: 'walk', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'walk'], layout: round, paint: { 'line-color': css('--map-walk'), 'line-width': 4, 'line-dasharray': [0.1, 1.9] } });
      map.addSource('all', { type: 'geojson', data: fc([]) }); for (const n of SIGNS) if (!map.hasImage(n + '-sign')) map.addImage(n + '-sign', sign(n), { pixelRatio: 3 });
      const big = ['in', ['get', 'kind'], ['literal', ['end', 'board', 'alight']]], image = ['concat', ['get', 'sign'], '-sign'], size = (...z: number[]) => ['interpolate', ['linear'], ['zoom'], 10, z[0], 14, z[1], 17, z[2]] as any;
      // Close up, every stop. Further out only the ones this screen is about, thinned where they would pile up
      map.addLayer({ id: 'all-sign', type: 'symbol', source: 'all', minzoom: 15, layout: { 'icon-image': image as any, 'icon-size': size(0.5, 0.55, 0.8), 'icon-padding': 1, 'text-field': ['step', ['zoom'], '', 15, ['case', ['in', ['get', 'sign'], ['literal', ['subway', 'lrt', 'train']]], ['get', 'name'], ''], 16.5, ['get', 'name']], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 1.2], 'text-max-width': 10, 'text-optional': true }, paint: { 'text-color': css('--map-ink'), 'text-halo-color': css('--map-case'), 'text-halo-width': 1.6 } });
      map.addLayer({ id: 'stop-sign', type: 'symbol', source: 'stops', filter: ['all', ['!', ['get', 'place']], ['!', big]] as any, layout: { 'icon-image': image as any, 'icon-size': size(0.48, 0.7, 0.95), 'icon-padding': 0 }, paint: { 'icon-opacity': ['case', ['boolean', ['feature-state', 'under'], false], 0, 1] } });
      map.addLayer({ id: 'stop-sign-big', type: 'symbol', source: 'stops', filter: ['all', ['!', ['get', 'place']], big] as any, layout: { 'icon-image': image as any, 'icon-size': size(0.85, 1, 1.2), 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
      map.addLayer({ id: 'place-dot', type: 'circle', source: 'stops', filter: ['get', 'place'] as any, paint: { 'circle-color': css('--map-stop'), 'circle-stroke-color': css('--map-walk'), 'circle-radius': 9, 'circle-stroke-width': 4.5 } });
      map.addLayer({ id: 'stop-name', type: 'symbol', source: 'stops', filter: ['any', ['in', ['get', 'kind'], ['literal', ['end', 'board', 'alight']]], ['>=', ['zoom'], 15.5]], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-anchor': 'top', 'text-offset': [0, 1.45], 'text-max-width': 11, 'text-optional': true, 'symbol-sort-key': ['match', ['get', 'kind'], 'end', 0, 'board', 1, 'alight', 2, 3] }, paint: { 'text-color': css('--map-ink'), 'text-halo-color': css('--map-case'), 'text-halo-width': 1.8 } });
    };

    /** The vehicle's heading as it looks on the turned, tilted map, by projecting a point just ahead of it. */
    const heading = (v: SceneVehicle) => {
      if (v.bearing === null) return null;
      const h = (v.bearing * Math.PI) / 180, a = map.project([v.lon, v.lat]), z = map.project([v.lon + (Math.sin(h) * 0.0004) / Math.cos((v.lat * Math.PI) / 180), v.lat + Math.cos(h) * 0.0004]); return Math.atan2(z.x - a.x, a.y - z.y);
    };
    /** Gives every marker the largest size at which it covers no other, and turns its arrow. The arrow grows out of the marker's edge, which is nearer when it points up or down than sideways. */
    const arrange = () => {
      const list = [...markers.values()], far = map.getZoom() < 12.2;
      const spots = list.map(({ m, v, sizes }) => { const p = map.project(m.getLngLat()), main = v.picked || v.due || v.tone === 'mine'; return { x: p.x, y: p.y, turn: heading(v), rank: v.picked ? 3 : v.due ? 2 : main ? 1 : 0, from: far && !main ? 1 : 0, to: main ? 1 : 3, sizes }; });
      const placed = declutter(spots); placed.forEach(({ size, dx, dy }, i) => {
        const x = list[i], v = x.v, { w, h } = x.sizes[size], was = x.el.dataset.size, turn = spots[i].turn, arrow = x.el.children[0] as HTMLElement;
        if (was !== String(size)) { x.el.dataset.size = String(size); if (was && !reduced()) for (const e of [arrow, x.el.children[1]]) e.animate([{ scale: String(Math.min(1.6, Math.max(0.6, x.w / w))) }, { scale: '1' }], { duration: 180, easing: 'cubic-bezier(.16,1,.3,1)' }); }
        const frame = size === 3 ? 0 : v.estimated ? 10 : 5; x.w = w - frame; x.h = h - frame; if (dx !== x.dx || dy !== x.dy) { x.dx = dx; x.dy = dy; x.m.setOffset([dx, dy]); }
        if (turn !== null) { arrow.style.rotate = `${(turn * 180) / Math.PI}deg`; arrow.style.setProperty('--r', `${edge(x.w, x.h, turn)}px`); }
      });
      // A stop's sign half hidden behind a vehicle only adds clutter. Your own stop and the ends of a trip always show
      if (!map.getSource('stops')) return;
      const z = map.getZoom(), side = 30 * (z < 14 ? 0.48 + 0.055 * Math.max(0, z - 10) : 0.7 + 0.083 * Math.min(3, z - 14)) - 4, under = new Set<string>();
      for (const s of scene.peek().stops) if (s.id && (s.kind === 'stop' || s.kind === 'via')) { const q = map.project([s.lon, s.lat]); if (spots.some((v, i) => covers(v, placed[i], q.x, q.y, side))) under.add(s.id); }
      for (const id of new Set([...under, ...hidden])) if (under.has(id) !== hidden.has(id)) map.setFeatureState({ source: 'stops', id }, { under: under.has(id) });
      hidden = under;
    };
    let hidden = new Set<string>(), soon = 0; const later = () => { soon ||= requestAnimationFrame(() => { soon = 0; arrange(); }); };
    /** How big a marker with this text is at each size, frame included. The smallest is only an arrow, or a dot when the heading is unknown. */
    const measured = new Map<string, Size[]>(), measure = (b: HTMLElement, key: string, frame: number): Size[] => {
      let s = measured.get(key); if (s) return s;
      const was = b.dataset.size, body = b.children[1] as HTMLElement; s = [28, 20, 15].map((arrow, i) => { b.dataset.size = String(i); return { w: body.offsetWidth + frame, h: body.offsetHeight + frame, arrow }; }); s.push({ w: 18, h: 18, arrow: 0 });
      if (was) b.dataset.size = was; else delete b.dataset.size; measured.set(key, s); return s;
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
        const step = Math.log2(Math.min(w / Math.max(x1 - x0, 1), h / Math.max(y1 - y0, 1))); map.jumpTo({ zoom: Math.min(16, Math.max(7, map.getZoom() + Math.max(-2, Math.min(2, step)) * 0.9)) });
      }
      // One last centring after the final zoom
      const s = pts.map((q) => map.project(q)), c = map.project(map.getCenter()), xs = s.map((q) => q.x), ys = s.map((q) => q.y);
      const to = { center: map.unproject([c.x + (Math.min(...xs) + Math.max(...xs)) / 2 - mid[0], c.y + (Math.min(...ys) + Math.max(...ys)) / 2 - mid[1]]), zoom: map.getZoom() };
      map.jumpTo(was); map.easeTo({ ...to, duration: reduced() ? 0 : 700 });
    };

    const vehicle = (v: SceneVehicle, onVehicle?: (id: string) => void) => {
      let x = markers.get(v.id);
      if (!x) {
        const b = document.createElement('button'), logo = LOGOS[v.agency]; b.type = 'button';
        b.innerHTML = `<span class="veh-arrow"><svg viewBox="0 0 28 30" aria-hidden="true"><path d="M14 2 26 28 14 19.5 2 28z" /><path d="M14 2 26 28 14 19.5 2 28z" /></svg></span><span class="veh-body${logo ? ' has-logo' : ''}">${logo ? `<span class="veh-logo"><img src="${logo.src}" width="${logo.w}" height="${logo.h}" alt="" draggable="false"></span>` : ''}${modeSvg[v.mode]}<b></b><i class="veh-eta"></i></span><span class="veh-tag"></span>`;
        x = { v, look: '', sizes: [], w: 52, h: 25, dx: 0, dy: 0, el: b, m: new Marker({ element: b }).setLngLat([v.lon, v.lat]).addTo(map) };
        markers.set(v.id, x);
      }
      const { el: b, m } = x; x.v = v;
      b.className = `veh veh-${v.tone}${v.due ? ' veh-due' : ''}${v.picked ? ' veh-picked' : ''}${v.bunched ? ' veh-bunched' : ''}${v.estimated ? ' veh-est' : ''}${v.age > FEED_MAX_AGE ? ' veh-old' : ''} maplibregl-marker`;
      b.onclick = onVehicle ? (e) => { e.stopPropagation(); onVehicle(v.id); } : null; b.tabIndex = 0;
      if (v.color) { b.style.setProperty('--badge', v.color); b.style.setProperty('--badge-ink', v.ink || '#fff'); }
      b.style.zIndex = v.picked ? '5' : v.due ? '4' : v.tone === 'mine' ? '3' : v.tone === 'next' ? '2' : '1';
      b.toggleAttribute('data-still', v.bearing === null);
      // A train's place is worked out from station times, so its time is marked as approximate
      const eta = v.eta ? (v.estimated ? '~' : '') + v.eta : '', look = `${v.label}|${eta}|${v.tone}|${v.agency in LOGOS}|${v.estimated}`;
      if (look !== x.look) { const body = b.children[1] as HTMLElement; x.look = look; body.querySelector('b')!.textContent = v.label; body.querySelector('i')!.textContent = eta; x.sizes = measure(b, look, v.estimated ? 10 : 5); }
      (b.children[2] as HTMLElement).textContent = v.estimated && !eta ? 'estimated' : '';
      b.setAttribute('aria-label', `${v.label}. ${v.due ? 'Next to arrive. ' : ''}${v.eta ? `${v.eta} to your stop. ` : ''}${v.title}`);
      if (onVehicle) b.setAttribute('aria-pressed', String(!!v.picked)); else b.removeAttribute('aria-pressed');
      m.setLngLat([v.lon, v.lat]);
    };

    const draw = (s: Scene) => {
      if (!ready || gone) return;
      // Most ticks move only vehicles. Lines and stops are sent to the map again only when they differ
      const now = JSON.stringify([s.lines, s.stops]); if (now !== drawn) {
      drawn = now;
      (map.getSource('lines') as GeoJSONSource).setData(fc(s.lines.filter((l) => l.coords.length > 1).map((l) => ({ type: 'Feature', properties: { kind: l.kind, color: l.color, faded: !!l.faded }, geometry: { type: 'LineString', coordinates: l.coords } }))));
      (map.getSource('stops') as GeoJSONSource).setData(fc(s.stops.map((p) => ({ type: 'Feature', properties: { kind: p.kind, name: p.name, id: p.id || '', place: !!p.place, sign: p.sign ?? 'bus' }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }))));
      map.setFilter('all-sign', ['!', ['in', ['get', 'id'], ['literal', s.stops.map((p) => p.id || '')]]]);
      }
      const on = new Set(s.vehicles.map((v) => v.id));
      for (const [id, x] of markers) if (!on.has(id)) { x.m.remove(); markers.delete(id); }
      s.vehicles.forEach((v) => vehicle(v, s.onVehicle)); arrange(); map.triggerRepaint();
      const k = `${s.key}|${refit.value}`;
      if (s.fit?.length && k !== lastFit) {
        lastFit = k;
        frame(s.fit);
      } else if (!lastFit) { lastFit = 'downtown'; frame([[region.centre[0] - 0.03, region.centre[1] - 0.02], [region.centre[0] + 0.03, region.centre[1] + 0.02]]); }
    };
    // Vehicles under the panel or the dock would only shine through the glass and get in the way of the text
    const cover = () => { const over = ['.pane', '.dock-bar'].map((q) => document.querySelector(q)?.getBoundingClientRect()).filter((r) => !!r?.width) as DOMRect[]; for (const x of markers.values()) { const q = where(x); x.el.toggleAttribute('data-under', over.some((r) => q.x > r.left && q.x < r.right && q.y - x.h / 2 > r.top - 4 && q.y < r.bottom)); } };
    document.addEventListener('scroll', cover, { capture: true, passive: true });
    const everyStop = () => { const list = stops.value?.all(); if (ready && list && routes.value.size) (map.getSource('all') as GeoJSONSource).setData(fc(list.map((p) => { const s = signOf(p.routes); return { type: 'Feature', properties: { id: p.id, name: s === 'bus' || s === 'streetcar' ? p.name : p.name.split(/ - |, (?:north|south|east|west)bound/)[0], sign: s }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }; }))); }, stopAll = effect(everyStop);
    map.on('style.load', () => { layers(); ready = true; drawn = ''; everyStop(); draw(scene.value); });
    // The glass sheet needs a copy of each frame, and the frame is only readable right here
    map.on('render', () => { cover(); const red = css('--badge'); copyMap(map.getCanvas(), [...markers.values()].map((x) => { const { v, w, h } = x; return { ...where(x), w, h, color: v.age > FEED_MAX_AGE ? '#5b6678' : v.color || red }; })); });
    for (const e of ['zoom', 'rotate', 'pitch', 'moveend'] as const) map.on(e, later);
    // The app's own typeface can arrive after the first markers were measured
    document.fonts.ready.then(() => { measured.clear(); markers.forEach((x) => { x.look = ''; }); draw(scene.value); });
    map.on('load', () => { el.current?.classList.add('is-ready'); showGlass(); });
    map.on('click', (e) => {
      const pick = picking.value; if (pick) { pick({ lat: e.lngLat.lat, lon: e.lngLat.lng }); return; }
      const box: [[number, number], [number, number]] = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
      // The sign nearest the finger, unless it is the stop already open
      const away = (x: { geometry: unknown }) => { const q = map.project((x.geometry as { coordinates: [number, number] }).coordinates); return Math.hypot(q.x - e.point.x, q.y - e.point.y); };
      const [f] = map.queryRenderedFeatures(box, { layers: ['stop-sign-big', 'stop-sign', 'all-sign'] }).filter((x) => x.properties.id && !(page.value.parts[0] === 'stop' && page.value.parts[1] === x.properties.id)).sort((a, b) => away(a) - away(b));
      if (f) go('/stop/' + f.properties.id); else lowerSheet();
    });
    const stopScene = effect(() => { refit.value; draw(scene.value); });
    const stopTheme = effect(() => { const d = dark.value; if (d === shownDark) return; shownDark = d; ready = false; map.setStyle(STYLE, { transformStyle: dress(d), diff: false }); });
    map.on('movestart', (e) => { if ((e as { originalEvent?: unknown }).originalEvent) { touched = true; following.value = owed = false; lowerSheet(); } });
    // Lowering the panel frees half the screen, so show the same thing larger, unless the map was moved by hand
    const stopDown = effect(() => { down.value; if (ready && framed.length && !touched) frame(framed); });
    let shownPage = page.peek(); const stopPage = effect(() => { if (page.value !== shownPage) { shownPage = page.value; following.value = owed = false; } });
    const stopMe = effect(() => { const h = live.value ?? here.value; if (live.value && owed) arrive(live.value); else if (h && live.value && following.peek()) centre(h); if (h) meMarker.setLngLat([h.lon, h.lat]).addTo(map); else meMarker.remove(); });
    if (askedAgain()) spot.click();
    return () => { gone = true; cancelAnimationFrame(soon); document.removeEventListener('scroll', cover, { capture: true }); stopScene(); stopTheme(); stopDown(); stopMe(); stopPage(); stopSpot(); stopAll(); map.remove(); };
  }, []);
  return <div class="map" ref={el} role="region" aria-label="Live map" />;
}
