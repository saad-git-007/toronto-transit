import { useEffect, useMemo } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { alerts, byId, feedState, files, go, live, meta, now, page, routes, save, say, stops, unsave } from '../data.ts';
import { ageText, arrivalsAt, headsign, isRail, OCCUPANCY } from '../lib/live.ts';
import { routeView, wayToStop } from '../lib/route.ts';
import { shapeOf } from '../lib/shape.ts';
import { alertsFor, isMajor } from '../lib/alerts.ts';
import { clock } from '../lib/time.ts';
import { refit, scene } from '../scene.ts';
import { AlertLine, Empty, Heading, Loading, Mark, minutes, RouteBadge, Segments, span, Star, stopName, until, useRoutes } from './bits.tsx';
import { colourOf, lineInk, vehicleInk } from './Plan.tsx';
import { Icon } from './icons.tsx';

export function RoutesScreen() {
  const text = useSignal(''), q = text.value.trim().toLowerCase(), all = [...routes.value.values()], list = q ? all.filter((r) => r.short.toLowerCase().startsWith(q) || r.long.toLowerCase().includes(q)) : all;
  useEffect(() => { scene.value = { key: 'routes', lines: [], stops: [], vehicles: [] }; }, []);
  const group = (name: string, rows: typeof all) => rows.length > 0 && <section aria-label={name}><h2>{name}</h2><div class="rows">{rows.map((r) => <a class="row" href={`#/route/${r.id}`} key={r.id}><RouteBadge id={r.id} big /><span>{r.long}</span>{alertsFor(alerts.value, r.id, [], now.value).some(isMajor) && <span class="flag"><Icon n="alert" size={14} />Alert</span>}<Icon n="go" size={16} /></a>)}</div></section>;
  return <><h1>Routes</h1><div class="field"><label for="rq">Find a route</label><input id="rq" type="search" inputmode="search" placeholder="Number or name" autocomplete="off" value={text.value} onInput={(e) => { text.value = e.currentTarget.value; }} /></div>
    {!all.length ? <Loading what="Loading routes" /> : !list.length ? <Empty icon="route" title="No route matches">Type a number such as 63, or a street name.</Empty> : <>{group('Subway and light rail', list.filter((r) => isRail(r.id)))}{group('Streetcars', list.filter((r) => r.type === 0 && !isRail(r.id)))}{group('Buses', list.filter((r) => r.type === 3))}</>}</>;
}

export function RouteScreen() {
  const id = page.value.parts[1] ?? '', r = routes.value.get(id), file = files.value.get(id), m = meta.value;
  useRoutes([id]);
  const favId = 'route:' + id, fav = byId.value.get(favId), fd = fav?.kind === 'route' ? fav.data : undefined;
  const dir = +(page.value.q.get('dir') ?? fd?.dir ?? r?.dirs[0]?.d ?? 0), stop = page.value.q.get('stop') ?? (fd && fd.dir === dir ? fd.stop : '') ?? '';
  const view = useMemo(() => (file && m ? routeView(m, file, dir, live.value, now.value, stop) : null), [file, m, dir, stop, live.value, now.value]);
  // Stops that only the route's other branches serve this way
  const others = useMemo(() => { if (!file || !view) return []; const shown = new Set(view.stops.map((s) => s.id)); return [...new Set(file.patterns.filter((p) => p.d === dir).flatMap((p) => p.s.slice(0, -1).map((k) => file.stops[k])))].filter((s) => !shown.has(s)); }, [file, dir, view?.pattern]);
  const set = (d: number, s: string) => { go(`/route/${id}?dir=${d}${s ? `&stop=${s}` : ''}`, true); if (fav) save({ id: favId, kind: 'route', data: { ...fd!, dir: d, stop: s || undefined } }, true); };
  const picked = useSignal('');
  // Each vehicle's live time to the stop you chose. Vehicles that have passed it have none
  const calls = stop && m && file ? arrivalsAt(m, [file], [stop], live.value, now.value).filter((c) => c.call.dir === dir) : [], etas = new Map<string, string>();
  let due = '';
  for (const c of calls) if (c.live) for (const k of [c.vehicle?.id, c.vehicleId, c.call.tripId]) if (k && !etas.has(k)) etas.set(k, until(c.time));
  useEffect(() => {
    if (!file || !view) return;
    const p = file.patterns[view.pattern]; if (!p) return;
    const line = shapeOf(file, p.g).line;
    // Calls come in order of arrival, so the first that is on the map is the next one here
    let way: [number, number][] = [];
    for (const c of calls) { const v = c.live && !due && view.placed.find((v) => v.id === c.vehicle?.id || v.id === c.vehicleId || v.id === c.call.tripId); if (v) { due = v.id; way = wayToStop(file, c.call, { lat: v.lat, lon: v.lon, seq: c.vehicle?.seq }, stops.value?.get(stop)); } }
    // Tapping another vehicle shows its path instead, if it is still on its way to your stop
    const mine = view.placed.find((v) => v.id === picked.value), its = mine && calls.find((c) => [c.vehicle?.id, c.vehicleId, c.call.tripId].includes(mine.id)), other = mine && its ? wayToStop(file, its.call, { lat: mine.lat, lon: mine.lon, seq: its.vehicle?.seq }, stops.value?.get(stop)) : []; if (other.length) way = other;
    scene.value = { key: `route${id}${dir}|${view.pattern}`, lines: [{ coords: line, color: colourOf(id), kind: 'ride' }, { coords: way, color: vehicleInk(id), kind: 'way' }], stops: p.s.map((s) => stops.value?.get(file.stops[s])).filter((s) => !!s).map((s) => ({ lat: s.lat, lon: s.lon, name: s.name, id: s.id, kind: s.id === stop ? 'board' : 'stop', rail: isRail(id) })),
      vehicles: view.placed.map((v) => ({ id: v.id, lat: v.lat, lon: v.lon, bearing: v.bearing, label: headsign(v.headsign).branch || r?.short || id, tone: v.id === picked.value ? 'mine' : 'next', picked: v.id === picked.value, age: v.age, estimated: v.estimated, rail: isRail(id), eta: etas.get(v.id), due: v.id === due, ...lineInk(id), bunched: v.bunched, title: `Vehicle ${v.id}, near ${stopName(v.next)}, ${v.estimated ? 'estimated position' : ageText(v.age)}${v.bunched ? ', bunched' : ''}` })), fit: line, onVehicle: (v) => { picked.value = v === picked.value ? '' : v; } };
  }, [view, stop, picked.value, stops.value]);
  if (!r && routes.value.size) return <Empty icon="route" title={`No route ${id}`}><a href="#/routes">See all routes</a></Empty>;
  if (!r || !file || !view) return <><h1>Route {id}</h1><Loading what="Loading the route" /></>;
  const star = () => { if (fav) unsave(favId); else save({ id: favId, kind: 'route', data: { route: id, dir, stop: stop || undefined } }).then((ok) => { if (ok) say(stop ? 'Route saved, with your stop and direction.' : 'Route saved with this direction. Choose your usual stop to see its times on Home.'); }); };
  const next = calls.slice(0, 4), long = [...view.gaps].sort((a, b) => b.seconds - a.seconds)[0], bunches = view.placed.filter((p) => p.bunched).length, notes = alertsFor(alerts.value, id, [], now.value), L = view.length || 1;
  return <>
    <div class="head"><RouteBadge id={id} big /><h1>{r.long}</h1><Star on={!!fav} label={fav ? 'Remove from favourites' : 'Save this route'} onClick={star} /></div>
    {r.dirs.length > 1 && <Segments label="Direction" value={dir} options={r.dirs.map((d) => [d.d, headsign(d.h).heading || headsign(d.h).towards])} onChange={(d) => { set(d, ''); refit.value++; }} />}
    <p class="lead">To {headsign(file.patterns[view.pattern]?.h ?? '').towards}{view.headway ? `. Scheduled about every ${minutes(view.headway)} min` : ''}.</p>
    {feedState.value.backup && !isRail(id) && <p class="note note-warn"><Icon n="info" size={16} />The main TTC feed is quiet. These positions come from the older backup feed.</p>}
    {view.placed.length ? <div class="tiles"><div class="tile"><b>{view.placed.length}</b><span>{isRail(id) ? 'train' : 'vehicle'}{view.placed.length === 1 ? '' : 's'} now</span></div><div class={`tile${long?.long ? ' tile-warn' : ''}`}><b>{long ? span(long.seconds) : '–'}</b><span>longest gap</span></div>{!isRail(id) && <div class={`tile${bunches ? ' tile-warn' : ''}`}><b>{bunches || 'None'}</b><span>bunched</span></div>}</div> : <p class="note"><Icon n="info" size={16} />No {isRail(id) ? 'train' : 'vehicle'} is going this way right now. The next times are below.</p>}
    {view.placed.length > 0 && <div class="line-strip" role="img" aria-label={`${view.placed.length} vehicles along the route`}><div class="line-in"><span class="line-rail" />{view.gaps.filter((g) => g.long).map((g) => { const a = view.placed.find((p) => p.id === g.behind)!, b = view.placed.find((p) => p.id === g.ahead)!; return <span class="line-gap" style={{ left: `${(a.along / L) * 100}%`, width: `${((b.along - a.along) / L) * 100}%` }} />; })}{view.placed.map((p) => <span class={`line-v${p.bunched ? ' is-bunched' : ''}${p.id === picked.value ? ' is-picked' : ''}`} style={{ left: `${(p.along / L) * 100}%` }} />)}</div><div class="line-ends"><span>{stopName(view.stops[0].id)}</span><span>{stopName(view.stops[view.stops.length - 1].id)}</span></div></div>}
    <div class="field"><label for="ustop">Your usual stop</label><select id="ustop" value={stop} onChange={(e) => set(dir, e.currentTarget.value)}><option value="">Choose a stop</option>{view.stops.slice(0, -1).map((s) => <option value={s.id} key={s.id}>{stopName(s.id)}</option>)}{others.length > 0 && <optgroup label="Other branches">{others.map((s) => <option value={s} key={s}>{stopName(s)}</option>)}</optgroup>}</select>{!stop && view.placed.length > 0 && <p class="fine">Choose one to see how long each {isRail(id) ? 'train' : 'vehicle'} will take to reach it.</p>}</div>
    {stop && <section aria-label="Next at your stop" class="card"><p class="sub">Next at {stopName(stop)}</p>{next.length ? next.map((c) => <div class="later-row" key={c.call.tripId}><span>{headsign(c.call.headsign).branch || r.short}</span><b>{until(c.time)}</b><span>{clock(c.time)}</span><Mark c={c} /></div>) : <p class="fine">Nothing due in the next 90 minutes.</p>}</section>}
    {notes.map((a) => <AlertLine key={a.id} a={a} />)}
    <section aria-labelledby="run-h"><h2 id="run-h">{isRail(id) ? 'Trains, front to back' : 'Vehicles, front to back'}</h2>
      {stop && etas.size > 0 && <p class="fine">Times are to {stopName(stop)}.</p>}
      {view.placed.length ? <ol class="runs">{view.placed.map((p, i) => { const g = view.gaps[i - 1]; return <>{g && <li class={`run-gap${g.long ? ' is-long' : ''}`} aria-label="Gap"><Icon n={g.long ? 'alert' : 'clock'} size={14} />{p.bunched && g.metres < 300 ? `Bunched, ${Math.round(g.metres / 10) * 10} m apart` : g.seconds < 60 ? 'Less than a minute behind' : `${g.long ? 'Long gap, about ' : 'About '}${span(g.seconds)} behind`}</li>}<li class="run"><button type="button" aria-pressed={p.id === picked.value} onClick={() => { picked.value = p.id === picked.value ? '' : p.id; }}><RouteBadge id={id} branch={headsign(p.headsign).branch} /><span><b>{stopName(p.next)}</b><small>{isRail(id) ? 'Next station' : `Vehicle ${p.id}`}{p.estimated ? ', position estimated' : ''}{p.occupancy !== null && OCCUPANCY[p.occupancy] ? `, ${OCCUPANCY[p.occupancy].toLowerCase()}` : ''}</small></span>{etas.get(p.id) && <strong class="run-eta">{p.estimated ? '~' : ''}{etas.get(p.id)}</strong>}</button></li></>; })}</ol>
        : <Empty icon="bus" title="No live vehicles in this direction">{isRail(id) ? 'The subway feed often goes quiet for a moment. Scheduled times still show at each stop.' : 'The route may not be running now. Scheduled times still show at each stop.'}</Empty>}
      {view.offLine.length > 0 && <p class="fine">{view.offLine.length} more {view.offLine.length === 1 ? 'vehicle is' : 'vehicles are'} off the main line, on a branch or a detour.</p>}
      {!isRail(id) && view.placed.length > 1 && <p class="fine">Gaps are measured along the main branch at the scheduled pace, so they are estimates.</p>}
    </section>
  </>;
}
