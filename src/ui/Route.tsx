import { useEffect, useMemo } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { alerts, byId, feedState, files, go, live, meta, needRoutes, now, page, region, routes, save, say, stops, stored, unreachable, unsave, want } from '../data.ts';
import { ageText, arrivalsAt, headsign, isRail, OCCUPANCY, timesAt, vehicleName, type LiveCall } from '../lib/live.ts';
import { routeView, wayNames, wayToStop } from '../lib/route.ts';
import { shapeOf } from '../lib/shape.ts';
import { alertsFor, isMajor } from '../lib/alerts.ts';
import { clock } from '../lib/time.ts';
import { refit, scene } from '../scene.ts';
import { AgencyPills, AlertLine, Empty, Loading, Mark, minutes, RouteBadge, Segments, span, Star, stopName, until, useRoutes } from './bits.tsx';
import { AGENCIES, agencyOf, ownId, type Mode } from '../lib/regions.ts';
import { shortName } from '../lib/names.ts';
import { colourOf, longOf, markOf, modeOf, routeInk, shortOf, VEHICLE, vehicleInk } from './look.ts';
import { Icon } from './icons.tsx';

const KINDS: [Mode, string][] = [['subway', 'Subway'], ['train', 'Trains'], ['lrt', 'Light rail'], ['streetcar', 'Streetcars'], ['bus', 'Buses']];
const agencyShown = stored('routes-of', '');
export function RoutesScreen() {
  const text = useSignal(''), q = text.value.trim().toLowerCase(), all = [...routes.value.values()], of = region.agencies.includes(agencyShown.value) ? agencyShown.value : region.agencies[0];
  // A search looks through every agency. Without one, the list is one agency's
  const list = q ? all.filter((r) => shortName(r.short).toLowerCase().startsWith(q) || r.short.toLowerCase().startsWith(q) || `${shortOf(r.id)} ${longOf(r.id)}`.toLowerCase().includes(q)) : all.filter((r) => agencyOf(r.id) === of);
  useEffect(() => { scene.value = { key: 'routes', lines: [], stops: [], vehicles: [] }; return want({ routes: [], vehicles: [], everyAlert: true }); }, []);
  const group = (name: string, rows: typeof all) => rows.length > 0 && <section aria-label={name} key={name}><h2>{name}</h2><div class="rows">{rows.map((r) => <a class="row" href={`#/route/${r.id}`} key={r.id}><RouteBadge id={r.id} big /><span>{longOf(r.id)}</span>{alertsFor(alerts.value, r.id, [], now.value).some(isMajor) && <span class="flag"><Icon n="alert" size={14} />Alert</span>}<Icon n="go" size={16} /></a>)}</div></section>;
  return <><h1>Routes</h1><div class="field"><label for="rq">Find a route</label><input id="rq" type="search" inputmode="search" placeholder="Number or name" autocomplete="off" value={text.value} onInput={(e) => { text.value = e.currentTarget.value; }} /></div>
    {!q && <AgencyPills value={of} onChange={(a) => { agencyShown.value = a; }} count={(a) => all.filter((r) => agencyOf(r.id) === a).length} />}
    {!all.length ? <Loading what="Loading routes" /> : !list.length ? <Empty icon="route" title="No route matches">Type a number or a street name.</Empty>
      : q ? region.agencies.map((a) => group(AGENCIES[a].name, list.filter((r) => agencyOf(r.id) === a))) : KINDS.map(([m, name]) => group(name, list.filter((r) => modeOf(r.id) === m)))}</>;
}

export function RouteScreen() {
  const id = page.value.parts[1] ?? '', r = routes.value.get(id), file = files.value.get(id), m = meta.value;
  useRoutes([id]);
  const favId = 'route:' + id, fav = byId.value.get(favId), fd = fav?.kind === 'route' ? fav.data : undefined;
  const dir = +(page.value.q.get('dir') ?? fd?.dir ?? r?.dirs[0]?.d ?? 0), stop = page.value.q.get('stop') ?? (fd && fd.dir === dir ? fd.stop : '') ?? '';
  const view = useMemo(() => (file && m ? routeView(m, file, dir, live.value, now.value, stop) : null), [file, m, dir, stop, live.value, now.value]);
  // Where you can get on this way. The main branch's last stop counts when another branch goes on from there
  const boards = useMemo(() => new Set(file?.patterns.filter((p) => p.d === dir).flatMap((p) => p.s.slice(0, -1).filter((_, i) => !p.np?.includes(i)).map((k) => file.stops[k]))), [file, dir]);
  // Stops that only the route's other branches serve this way
  const others = useMemo(() => { if (!file || !view) return []; const shown = new Set(view.stops.map((s) => s.id)); return [...boards].filter((s) => !shown.has(s)); }, [boards, view?.pattern]);
  // Only choosing a stop changes what is saved. Looking the other way does not
  const face = (d: number) => go(`/route/${id}?dir=${d}`, true), set = (d: number, s: string) => { go(`/route/${id}?dir=${d}${s ? `&stop=${s}` : ''}`, true); if (fav) save({ id: favId, kind: 'route', data: { ...fd!, dir: d, stop: s || undefined } }, true); };
  const one = VEHICLE[modeOf(id)], cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  /** "Vehicle 1037", or just what it is where the feed gives no painted number, as Milton's does not. */
  const called = (v: string) => { const n = vehicleName(v, live.value); return n ? `Vehicle ${n}` : cap(one); };
  const picked = useSignal('');
  // Each vehicle's live time to the stop you chose. Vehicles that have passed it have none
  const calls = stop && m && file ? arrivalsAt(m, [file], [stop], live.value, now.value).filter((c) => c.call.dir === dir) : [], etas = new Map<string, string>();
  let due = '';
  // Not a bus that comes back later on another trip: it has passed your stop for now
  function keys(c: LiveCall) { return [c.vehicle?.id, c.call.tripId, ...(isRail(id) ? [c.vehicleId] : [])]; }
  for (const c of calls) if (c.live) for (const k of keys(c)) if (k && !etas.has(k)) etas.set(k, until(c.time));
  useEffect(() => {
    if (!file || !view) return;
    const p = file.patterns[view.pattern]; if (!p) return;
    const line = shapeOf(file, p.g).line;
    // Calls come in order of arrival, so the first that is on the map is the next one here
    let way: [number, number][] = [];
    for (const c of calls) { const v = c.live && !due && view.placed.find((v) => keys(c).includes(v.id)); if (v) { due = v.id; way = wayToStop(file, c.call, { lat: v.lat, lon: v.lon, seq: c.vehicle?.seq }, stops.value?.get(stop)); } }
    // Tapping another vehicle shows its path instead, if it is still on its way to your stop
    const mine = view.placed.find((v) => v.id === picked.value), its = mine && calls.find((c) => keys(c).includes(mine.id)), other = mine && its ? wayToStop(file, its.call, { lat: mine.lat, lon: mine.lon, seq: its.vehicle?.seq }, stops.value?.get(stop)) : []; if (other.length) way = other;
    scene.value = { key: `route${id}${dir}|${view.pattern}`, lines: [{ coords: line, color: colourOf(id), kind: 'ride' }, { coords: way, color: vehicleInk(id), kind: 'way' }], stops: p.s.map((s) => stops.value?.get(file.stops[s])).filter((s) => !!s).map((s) => ({ lat: s.lat, lon: s.lon, name: s.name, id: s.id, kind: s.id === stop ? 'board' : 'stop', sign: modeOf(id) })),
      vehicles: view.placed.map((v) => ({ id: v.id, lat: v.lat, lon: v.lon, bearing: v.bearing, label: headsign(v.headsign, id).branch || markOf(id), tone: v.id === picked.value ? 'mine' : 'next', picked: v.id === picked.value, age: v.age, estimated: v.estimated, mode: modeOf(id), agency: agencyOf(id), eta: etas.get(v.id), due: v.id === due, ...routeInk(id), bunched: v.bunched, title: `${called(v.id)}, near ${stopName(v.next)}, ${v.estimated ? 'estimated position' : ageText(v.age)}${v.bunched ? ', bunched' : ''}` })), fit: line, onVehicle: (v) => { picked.value = v === picked.value ? '' : v; } };
  }, [view, stop, picked.value, stops.value]);
  if (!r && routes.value.size) return <Empty icon="route" title={`No route ${ownId(id)}`}><a href="#/routes">See all routes</a></Empty>;
  if (r && !file && unreachable.value.has(id)) return <><div class="head"><RouteBadge id={id} big /><h1>{longOf(id)}</h1></div><Empty icon="route" title={navigator.onLine ? 'This route could not be loaded' : 'This route is not on your phone yet'}>{navigator.onLine ? 'Its schedule did not arrive. The app keeps trying.' : 'Open it once with a connection. After that it works offline too.'}<br /><button type="button" class="btn" onClick={() => needRoutes([id])}>Try again</button></Empty></>;
  if (!r || !file || !view) return <><h1>Route {shortOf(id)}</h1><Loading what="Loading the route" /></>;
  const star = () => { if (fav) unsave(favId); else save({ id: favId, kind: 'route', data: { route: id, dir, stop: stop || undefined } }).then((ok) => { if (ok) say(stop ? 'Route saved, with your stop and direction.' : 'Route saved with this direction. Choose your usual stop to see its times on Home.'); }); };
  const many = one === 'bus' ? 'buses' : one + 's', own = AGENCIES[agencyOf(id)], hasLive = !!own.live.trips;
  // Until the first answer, nobody knows whether anything is running
  const waiting = hasLive && !timesAt(live.value, id) && !feedState.value.quiet.includes(agencyOf(id));
  const next = calls.slice(0, 4), long = [...view.gaps].sort((a, b) => b.seconds - a.seconds)[0], bunches = view.placed.filter((p) => p.bunched).length, notes = alertsFor(alerts.value, id, [], now.value), L = view.length || 1;
  return <>
    <div class="head"><RouteBadge id={id} big /><h1>{longOf(id)}</h1><Star on={!!fav} label={fav ? 'Remove from favourites' : 'Save this route'} onClick={star} /></div>
    {r.dirs.length > 1 && <Segments label="Direction" value={dir} options={wayNames(file, r.dirs.map((d) => d.d)).map((name, i) => [r.dirs[i].d, name])} onChange={(d) => { face(d); refit.value++; }} />}
    <p class="lead">To {headsign(file.patterns[view.pattern]?.h ?? '', id).towards}{view.headway ? `. Scheduled about every ${minutes(view.headway)} min` : ''}.</p>
    {feedState.value.backup && !isRail(id) && <p class="note note-warn"><Icon n="info" size={16} />The main TTC feed is quiet. These positions come from the older backup feed.</p>}
    {view.placed.length ? <div class="tiles"><div class="tile"><b>{view.placed.length}</b><span>{view.placed.length === 1 ? one : many} now</span></div><div class={`tile${long?.long ? ' tile-warn' : ''}`}><b>{long ? span(long.seconds) : '–'}</b><span>longest gap</span></div>{!isRail(id) && <div class={`tile${bunches ? ' tile-warn' : ''}`}><b>{bunches || 'None'}</b><span>bunched</span></div>}</div> : <p class="note"><Icon n="info" size={16} />{waiting ? `Looking for live ${many}.` : hasLive ? `${isRail(id) && ![...live.value.trips.values()].some((t) => t.routeId === id) ? `The live feed has no ${many} on this line right now, so times come from the schedule.` : `No ${one} is on its way in this direction right now.`}` : `${own.short} has no live positions here yet, so times come from its schedule.`}</p>}
    {view.placed.length > 0 && <div class="line-strip" role="img" aria-label={`${view.placed.length} vehicles along the route`}><div class="line-in"><span class="line-rail" />{view.gaps.filter((g) => g.long).map((g) => { const a = view.placed.find((p) => p.id === g.behind)!, b = view.placed.find((p) => p.id === g.ahead)!; return <span class="line-gap" style={{ left: `${(a.along / L) * 100}%`, width: `${((b.along - a.along) / L) * 100}%` }} />; })}{view.placed.map((p) => <span class={`line-v${p.bunched ? ' is-bunched' : ''}${p.id === picked.value ? ' is-picked' : ''}`} style={{ left: `${(p.along / L) * 100}%` }} />)}</div><div class="line-ends"><span>{stopName(view.stops[0].id)}</span><span>{stopName(view.stops[view.stops.length - 1].id)}</span></div></div>}
    <div class="field"><label for="ustop">Your usual stop</label><select id="ustop" value={stop} onChange={(e) => set(dir, e.currentTarget.value)}><option value="">Choose a stop</option>{view.stops.filter((s, i, l) => boards.has(s.id) && l.findIndex((x) => x.id === s.id) === i).map((s) => <option value={s.id} key={s.id}>{stopName(s.id)}</option>)}{others.length > 0 && <optgroup label="Other branches">{others.map((s) => <option value={s} key={s}>{stopName(s)}</option>)}</optgroup>}</select>{!stop && view.placed.length > 0 && <p class="fine">Choose one to see how long each {one} will take to reach it.</p>}</div>
    {stop && <section aria-label="Next at your stop" class="card"><p class="sub">Next at {stopName(stop)}</p>{next.length ? next.map((c) => <div class="later-row" key={c.call.tripId}><span>{headsign(c.call.headsign, id).branch || shortOf(id)}</span><b>{until(c.time)}</b><span>{clock(c.time)}</span><Mark c={c} /></div>) : <p class="fine">Nothing due in the next 90 minutes.</p>}</section>}
    {notes.map((a) => <AlertLine key={a.id} a={a} />)}
    {hasLive && <section aria-labelledby="run-h"><h2 id="run-h">{many[0].toUpperCase() + many.slice(1)}, front to back</h2>
      {stop && etas.size > 0 && <p class="fine">Times are to {stopName(stop)}.</p>}
      {view.placed.length ? <ol class="runs">{view.placed.map((p, i) => { const g = view.gaps[i - 1]; return <>{g && <li class={`run-gap${g.long ? ' is-long' : ''}`} aria-label="Gap"><Icon n={g.long ? 'alert' : 'clock'} size={14} />{p.bunched && g.metres < 300 ? `Bunched, ${Math.round(g.metres / 10) * 10} m apart` : g.seconds < 60 ? 'Less than a minute behind' : `${g.long ? 'Long gap, about ' : 'About '}${span(g.seconds)} behind`}</li>}<li class="run"><button type="button" aria-pressed={p.id === picked.value} onClick={() => { picked.value = p.id === picked.value ? '' : p.id; }}><RouteBadge id={id} branch={headsign(p.headsign, id).branch} /><span><b>{stopName(p.next)}</b><small>{isRail(id) ? 'Next station' : called(p.id) === cap(one) ? 'Next stop' : called(p.id)}{p.estimated ? ', position estimated' : ''}{p.occupancy !== null && OCCUPANCY[p.occupancy] ? `, ${OCCUPANCY[p.occupancy].toLowerCase()}` : ''}</small></span>{etas.get(p.id) && <strong class="run-eta">{p.estimated ? '~' : ''}{etas.get(p.id)}</strong>}</button></li></>; })}</ol>
        : waiting ? <Loading what={`Looking for live ${many}`} /> : <Empty icon={modeOf(id)} title="No live vehicles in this direction">{isRail(id) ? 'The live feed for trains often goes quiet for a moment. Scheduled times still show at each stop.' : 'The route may not be running now. Scheduled times still show at each stop.'}</Empty>}
      {view.offLine.length > 0 && <p class="fine">{view.offLine.length} more {view.offLine.length === 1 ? 'vehicle is' : 'vehicles are'} off the main line, on a branch or a detour.</p>}
      {!isRail(id) && view.placed.length > 1 && <p class="fine">Gaps are measured along the main branch at the scheduled pace, so they are estimates.</p>}
    </section>}
  </>;
}
