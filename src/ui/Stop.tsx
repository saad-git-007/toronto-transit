import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { alerts, api, byId, files, live, meta, now, page, save, say, stops, unsave } from '../data.ts';
import { arrivalsAt, headsign, isRail, OCCUPANCY, stopsAway, type LiveCall } from '../lib/live.ts';
import { alertsAtStop, isAccess, isMajor } from '../lib/alerts.ts';
import { clock } from '../lib/time.ts';
import { scene, type SceneVehicle } from '../scene.ts';
import { ageText } from '../lib/live.ts';
import { wayToStop } from '../lib/route.ts';
import { vehicleInk } from './Plan.tsx';
import { AlertLine, delayText, Empty, Loading, Mark, RouteBadge, Star, until, useRoutes } from './bits.tsx';

export function StopScreen() {
  const id = page.value.parts[1] ?? '', s = stops.value?.get(id), ids = s?.routes ?? [], m = meta.value;
  useRoutes(ids);
  const fs = ids.map((r) => files.value.get(r)).filter((x) => !!x), ready = !!m && !!s && fs.length === ids.length, list = ready ? arrivalsAt(m, fs, [id], live.value, now.value) : [];
  const rail = ids.some(isRail), quiet = rail && ready && !list.some((c) => c.live && isRail(c.route)), backup = useSignal<{ line: string; direction: string; minutes: number[]; at: number }[]>([]);
  // The subway feed has nothing here: ask the TTC's next-train service instead
  useEffect(() => { if (!quiet) return; let on = true; const ask = () => api('next-train/' + id).then((r) => r.json()).then((l) => { if (on && Array.isArray(l)) backup.value = l.map((x: any) => ({ ...x, at: now.value })); }).catch(() => {}); const t = setTimeout(ask, 2500), i = setInterval(ask, 30000); return () => { on = false; clearTimeout(t); clearInterval(i); }; }, [quiet, id]);
  const groups = new Map<string, LiveCall[]>();
  for (const c of list) { const h = headsign(c.call.headsign), k = `${c.route}|${h.branch}|${h.towards}`; groups.set(k, [...(groups.get(k) ?? []), c]); }
  // The path on the map belongs to the next one to arrive, until you tap another
  const picked = useSignal(''); useEffect(() => { picked.value = ''; }, [id]);
  useEffect(() => {
    if (!s) return;
    const soon = list.filter((c) => c.vehicle && c.state === 'running').slice(0, 6), vehicles: SceneVehicle[] = soon.map((c, i) => ({ id: c.vehicle!.id, lat: c.vehicle!.lat, lon: c.vehicle!.lon, bearing: c.vehicle!.bearing, label: headsign(c.call.headsign).branch || c.route, tone: i < 2 || c.vehicle!.id === picked.value ? 'mine' : 'next', picked: c.vehicle!.id === picked.value, age: now.value - c.vehicle!.timestamp, estimated: false, rail: false, eta: c.live ? until(c.time) : undefined, due: c.live && c === soon.find((x) => x.live), title: `Position ${ageText(now.value - c.vehicle!.timestamp)}` }));
    const wayOf = (c: LiveCall) => { const f = files.value.get(c.route); return f ? wayToStop(f, c.call, c.vehicle!, s) : []; }, mine = soon.find((c) => c.vehicle!.id === picked.value), shown = mine ?? soon.find((c) => c.live), way = shown ? wayOf(shown) : [];
    const onVehicle = (v: string) => { const c = soon.find((x) => x.vehicle!.id === v); picked.value = v === picked.value ? '' : v; if (picked.value && c && !wayOf(c).length) say('No path to show. This one is at the stop, or off its usual streets.'); };
    scene.value = { key: `stop${id}${soon.length ? 'v' : ''}${mine ? picked.value : ''}`, onVehicle, lines: shown ? [{ coords: way, color: vehicleInk(shown.route), kind: 'way' }] : [], stops: [{ lat: s.lat, lon: s.lon, name: s.name, kind: 'end', id, rail }], vehicles, fit: [[s.lon - 0.003, s.lat - 0.002], [s.lon + 0.003, s.lat + 0.002], ...way, ...(mine ? [mine] : soon.slice(0, 2)).map((c) => [c.vehicle!.lon, c.vehicle!.lat] as [number, number])] };
  }, [s, live.value, now.value, ready, picked.value]);
  if (!stops.value) return <Loading what="Loading stops" />;
  if (!s) return <Empty icon="near" title={`Stop ${id} is not in the schedule`}><a href="#/near">See nearby stops</a></Empty>;
  const favId = 'stop:' + id, fav = byId.value.get(favId), notes = alertsAtStop(alerts.value, id, ids, now.value).sort((a, b) => +isMajor(b) - +isMajor(a));
  return <>
    <div class="head"><h1>{s.name}</h1><Star on={!!fav} label={fav ? 'Remove from favourites' : 'Save this stop'} onClick={() => { if (fav) unsave(favId); else save({ id: favId, kind: 'stop', data: { stop: id, name: s.name } }).then((ok) => { if (ok) say('Stop saved to Home.'); }); }} /></div>
    <p class="lead">Stop {s.code}{s.wheelchair ? ', accessible' : ''}</p>
    {notes.filter((a) => isMajor(a) || isAccess(a)).slice(0, 4).map((a) => <AlertLine key={a.id} a={a} />)}
    {!ready ? <Loading what="Loading arrivals" /> : !list.length && !backup.value.length ? <Empty icon="clock" title="Nothing due in the next 90 minutes" /> : null}
    {quiet && backup.value.length > 0 && <section class="card" aria-label="Next trains"><p class="sub">From the TTC's next-train service</p>{backup.value.map((b) => <div class="arr-row"><RouteBadge id={b.line} /><span class="arr-to">{b.direction}</span><b>{b.minutes.length ? b.minutes.slice(0, 3).join(', ') + ' min' : 'No times'}</b></div>)}<p class="fine">Whole minutes only. The main subway feed has nothing for this station right now.</p></section>}
    <div class="stack stagger">{[...groups.values()].sort((a, b) => a[0].time - b[0].time).map((g) => { const c = g[0], h = headsign(c.call.headsign), away = stopsAway(c, live.value), v = c.vehicle; return <article class="card arr" key={c.route + c.call.headsign}>
      <a class="arr-head" href={`#/route/${c.route}?dir=${c.call.dir}&stop=${id}`}><RouteBadge id={c.route} branch={h.branch} big /><span class="arr-to">{h.heading && <small>{h.heading}</small>}{h.towards}</span><span class="vehicle-eta"><strong>{c.state === 'cancelled' ? clock(c.time) : until(c.time)}</strong><Mark c={c} /></span></a>
      {c.live && <p class="facts">{c.state === 'upcoming' ? <span>Vehicle {c.vehicleId} is finishing another trip first</span> : <>{away !== null && !isRail(c.route) && <span>{away === 0 ? 'Arriving now' : away === 1 ? '1 stop away' : `${away} stops away`}</span>}{v?.occupancy != null && OCCUPANCY[v.occupancy] && <span>{OCCUPANCY[v.occupancy]}</span>}</>}<span>{delayText(c)}</span></p>}
      {g.length > 1 && <div class="later">{g.slice(1, 4).map((x) => <div class="later-row" key={x.call.tripId}><b>{x.state === 'cancelled' ? '–' : until(x.time)}</b><span>{clock(x.time)}</span><Mark c={x} /></div>)}</div>}
    </article>; })}</div>
    {notes.filter((a) => !isMajor(a) && !isAccess(a)).slice(0, 4).map((a) => <AlertLine key={a.id} a={a} />)}
  </>;
}
