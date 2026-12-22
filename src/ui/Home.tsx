import { useEffect } from 'preact/hooks';
import { activeTrip, alerts, byHour, files, go, here, inCity, live, locate, locating, meta, mine, now, region, routes, stops, used, type Saved } from '../data.ts';
import { ownId, REGIONS } from '../lib/regions.ts';
import { longOf, shortOf, signOf } from './look.ts';
import { arrivalsAt, headsign, isRail, type LiveCall } from '../lib/live.ts';
import { alertsFor, isMajor } from '../lib/alerts.ts';
import { clock, cityHour } from '../lib/time.ts';
import { find, query } from '../plan.ts';
import { scene } from '../scene.ts';
import { Empty, Loading, Mark, metres, minutes, RouteBadge, stopName, until, useRoutes } from './bits.tsx';
import { SearchForm } from './Plan.tsx';
import { Icon } from './icons.tsx';

const nextAt = (route: string, stop: string, alight?: string, dir?: number, from = now.value): LiveCall[] => {
  const f = files.value.get(route); if (!f || !meta.value) return [];
  return arrivalsAt(meta.value, [f], [stop], live.value, now.value, 90 * 60, alight ? [alight] : undefined).filter((c) => c.state !== 'cancelled' && c.time >= from && (dir === undefined || c.call.dir === dir));
};

function FavCard({ s }: { s: Saved }) {
  const t = now.value;
  if (s.kind === 'trip') {
    const d = s.data, f = d.first, ready = !f || files.value.has(f.route), c = f ? nextAt(f.route, f.stop, f.alight, undefined, t + f.walk)[0] : undefined;
    const bad = f ? alertsFor(alerts.value, f.route, [f.stop, f.alight], t).filter(isMajor) : [];
    const open = async (reverse: boolean) => {
      used(s.id);
      let from = d.from, to = d.to, fromHere = !!d.fromHere;
      if (reverse) { [from, to] = [d.to, d.from]; fromHere = false; }
      else if (fromHere) { const h = await locate(); if (h) from = { name: 'Current location', ...h }; else fromHere = false; }
      query.value = { from, to, fromHere, when: 'now', time: 0 }; go('/plan'); find();
    };
    const leave = c && f ? c.time - f.walk - 60 - t : 0;
    return <article class="card fav"><button type="button" class="fav-main" onClick={() => open(false)}>
      <span class="fav-title"><b>{d.to.name}</b><small>from {d.fromHere ? 'where you are' : d.from.name}</small></span>
      {f ? !ready ? <span class="fav-status"><span class="skeleton" /></span> : c ? <span class="fav-status"><RouteBadge id={f.route} branch={headsign(c.call.headsign, f.route).branch} /><span class="fav-when">{leave < 60 ? 'Leave now' : `Leave in ${minutes(leave)} min`}<small>{until(c.time)} at {f.stopName}</small></span><Mark c={c} /></span> : <span class="fav-status"><small>Nothing due in the next 90 minutes</small></span> : <span class="fav-status"><small>Tap to check the best ways now</small></span>}
      {bad.length > 0 && <span class="flag"><Icon n="alert" size={14} />{shortOf(f!.route)} {bad[0].effect === 4 ? 'detour' : 'service problem'}</span>}
    </button><button type="button" class="icon-btn" aria-label={`Reverse: ${d.to.name} to ${d.from.name}`} onClick={() => open(true)}><Icon n="swap" /></button></article>;
  }
  if (s.kind === 'route') {
    const d = s.data, r = routes.value.get(d.route), next = d.stop ? nextAt(d.route, d.stop, undefined, d.dir).slice(0, 3) : [], bad = alertsFor(alerts.value, d.route, d.stop ? [d.stop] : [], t).filter(isMajor), count = isRail(d.route) ? [...live.value.trips.values()].filter((x) => x.routeId === d.route).length : [...live.value.byTrip.values()].filter((x) => x.routeId === d.route).length;
    return <article class="card fav"><button type="button" class="fav-main" onClick={() => { used(s.id); go(`/route/${d.route}?dir=${d.dir}${d.stop ? `&stop=${d.stop}` : ''}`); }}>
      <span class="fav-title fav-title-row"><RouteBadge id={d.route} big /><b>{longOf(d.route)}</b><small>{headsign(r?.dirs.find((x) => x.d === d.dir)?.h ?? '', d.route).heading}</small></span>
      {d.stop ? <Times list={next} at={stopName(d.stop)} ready={files.value.has(d.route)} /> : <span class="fav-status"><small>{count ? `${count} vehicles running` : 'Open the live map'}</small></span>}
      {bad.length > 0 && <span class="flag"><Icon n="alert" size={14} />{bad[0].effect === 4 ? 'Detour' : 'Service problem'}</span>}
    </button></article>;
  }
  if (s.kind === 'stop') {
    const info = stops.value?.get(s.data.stop), ids = info?.routes ?? [], fs = ids.map((id) => files.value.get(id)).filter((x) => !!x), next = meta.value ? arrivalsAt(meta.value, fs, [s.data.stop], live.value, t).filter((c) => c.state !== 'cancelled').slice(0, 3) : [];
    return <article class="card fav"><button type="button" class="fav-main" onClick={() => { used(s.id); go('/stop/' + s.data.stop); }}><span class="fav-title"><b>{s.data.name}</b><small>Stop {info?.code || ownId(s.data.stop)}</small></span><Times list={next} ready={fs.length === ids.length} badges /></button></article>;
  }
  return null;
}
function Times({ list, at, ready, badges }: { list: LiveCall[]; at?: string; ready: boolean; badges?: boolean }) {
  if (!ready) return <span class="fav-status"><span class="skeleton" /></span>;
  if (!list.length) return <span class="fav-status"><small>Nothing due in the next 90 minutes</small></span>;
  return <span class="fav-status fav-times">{list.map((c) => <span class="time">{badges && <RouteBadge id={c.route} branch={headsign(c.call.headsign, c.route).branch} />}<b>{until(c.time)}</b><Mark c={c} /></span>)}{at && <small>{at}</small>}</span>;
}

/** Routes whose live data the cards need. */
const favRoutes = (list: Saved[]) => [...new Set(list.flatMap((s) => (s.kind === 'trip' ? [s.data.first?.route ?? ''] : s.kind === 'route' ? [s.data.route] : s.kind === 'stop' ? stops.value?.get(s.data.stop)?.routes ?? [] : [])).filter(Boolean))].sort();

export function HomeScreen() {
  const favs = byHour(mine.value.filter((s) => s.kind !== 'place'), cityHour(now.value)), places = mine.value.filter((s) => s.kind === 'place'), a = activeTrip.value, h = here.value;
  useRoutes(favRoutes(favs));
  const near = h && stops.value ? stops.value.around(h.lat, h.lon, 500, 40) : [];
  useEffect(() => { scene.value = { key: 'home' + (h ? `${h.lat.toFixed(3)}${h.lon.toFixed(3)}` : ''), lines: [], stops: near.map((s) => ({ lat: s.lat, lon: s.lon, name: s.name, id: s.id, kind: 'stop', sign: signOf(s.routes) })), vehicles: [], fit: h ? [[h.lon - 0.004, h.lat - 0.003], [h.lon + 0.004, h.lat + 0.003]] : undefined }; }, [h, stops.value]);
  const goTo = async (p: { name: string; lat: number; lon: number }) => { const l = await locate(); query.value = { ...query.value, from: l ? { name: 'Current location', ...l } : query.value.from, fromHere: !!l, to: p, when: 'now', time: 0 }; go('/plan'); find(); };
  return <>
    <h1 class="sr-only">Home</h1>
    {REGIONS.length > 1 && <a class="in-city" href="#/city"><Icon n="city" size={18} /><b>{region.name}</b><span>Change</span></a>}
    {a && <a class="card resume" href="#/trip"><Icon n="route" /><span><b>Trip to {a.to.name}</b><small>Tap to keep following it</small></span><Icon n="go" size={18} /></a>}
    <SearchForm />
    {places.length > 0 && <div class="places" aria-label="Saved places">{places.map((p) => <button type="button" class="pill-btn" onClick={() => goTo(p.data as any)}><Icon n={(p.data as any).icon === 'home' ? 'home' : (p.data as any).icon === 'work' ? 'work' : 'pin'} size={16} />{(p.data as any).name}</button>)}</div>}
    <section aria-labelledby="fav-h"><h2 id="fav-h">Favourites</h2>{favs.length ? <div class="stack">{favs.map((s) => <FavCard key={s.id} s={s} />)}</div> : <Empty icon="star" title="No favourites yet">Search for a trip, open a route or a stop, then tap its star. It will show here with live times.</Empty>}</section>
    <section aria-labelledby="near-h"><h2 id="near-h">Nearby stops</h2>{h ? <NearList limit={4} /> : <button type="button" class="btn btn-wide" onClick={() => locate()} disabled={locating.value}><Icon n="here" />{locating.value ? 'Finding you…' : 'Show stops near me'}</button>}</section>
  </>;
}

/** Which side of the street: both stops of a pair often have the same name. */
const way = (c?: LiveCall) => { if (!c) return ''; const h = headsign(c.call.headsign, c.route); return h.heading ? `, ${h.heading.toLowerCase()}bound` : h.towards ? `, to ${h.towards}` : ''; };
/** Stops around you, one card per stop, with the next two arrivals. */
export function NearList({ limit }: { limit: number }) {
  const h = here.value!, all = stops.value?.around(h.lat, h.lon, 800, 60) ?? [], list = all.slice(0, limit);
  useRoutes([...new Set(list.flatMap((s) => s.routes))].sort());
  if (!stops.value) return <Loading what="Loading stops" />;
  if (!inCity(h)) return <Empty icon="near" title={`You are outside the ${region.name} map`}><a href="#/city">Choose another city</a></Empty>;
  if (!list.length) return <Empty icon="near" title="No stops within 800 m">Search for a trip instead.</Empty>;
  return <div class="stack">{list.map((s) => {
    const fs = s.routes.map((r) => files.value.get(r)).filter((x) => !!x), next = meta.value ? arrivalsAt(meta.value, fs, [s.id], live.value, now.value, 3600).filter((c) => c.state !== 'cancelled').slice(0, 2) : [];
    return <a class="card fav fav-main" href={'#/stop/' + s.id} key={s.id}><span class="fav-title"><b>{s.name}</b><small>{metres(s.metres)} away, stop {s.code || ownId(s.id)}{way(next[0])}</small></span><Times list={next} ready={fs.length === s.routes.length} badges /></a>;
  })}</div>;
}
export function NearScreen() {
  const h = here.value;
  useEffect(() => { const near = h && stops.value ? stops.value.around(h.lat, h.lon, 800, 80) : []; scene.value = { key: 'near' + (h ? h.at : ''), lines: [], stops: near.map((s) => ({ lat: s.lat, lon: s.lon, name: s.name, id: s.id, kind: 'stop', sign: signOf(s.routes) })), vehicles: [], fit: h ? [[h.lon - 0.005, h.lat - 0.004], [h.lon + 0.005, h.lat + 0.004]] : undefined }; }, [h, stops.value]);
  return <><div class="head head-list"><h1>Nearby</h1>{h && <button type="button" class="icon-btn icon-btn-s" aria-label="Find me again" aria-busy={locating.value} onClick={() => { if (!locating.value) locate(true); }}><Icon n="refresh" /></button>}</div>{h ? <NearList limit={12} /> : <Empty icon="near" title="Stops around you"><span>Your location is used on this device to find stops. It is asked for only when you tap.</span><br /><button type="button" class="btn btn-primary" onClick={() => locate()} disabled={locating.value}><Icon n="here" />{locating.value ? 'Finding you…' : 'Use my location'}</button></Empty>}</>;
}
