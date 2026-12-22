// Following one trip: the next step, your vehicle, and only the vehicles you could catch.
import { useEffect, useState } from 'preact/hooks';
import { activeTrip, files, go, live, locate, me, now, nowSec, say, unreachable } from '../data.ts';
import { ageText, arrivalsAt, freshness, headsign, isRail, OCCUPANCY, stopsAway, timesAt, rideOf, vehicleName, type LiveCall } from '../lib/live.ts';
import { matchOf, retime, TIGHT, type Ride } from '../lib/options.ts';
import { placeTrain, wayToStop } from '../lib/route.ts';
import { findTrip } from '../lib/schedule.ts';
import { metresBetween } from '../lib/stops.ts';
import { clock } from '../lib/time.ts';
import type { Leg } from '../lib/planner.ts';
import { context, find, query } from '../plan.ts';
import { refit, scene, type SceneVehicle } from '../scene.ts';
import { AlertLine, delayText, Empty, Loading, Mark, minutes, RouteBadge, span, until, useRoutes, whereabouts } from './bits.tsx';
import { AGENCIES, agencyOf, ownId } from '../lib/regions.ts';
import { colourOf, markOf, modeOf, routeInk, shortOf, VEHICLE, vehicleInk } from './look.ts';
import { Icon } from './icons.tsx';

const label = (l: Leg) => headsign(l.headsign, l.routeId).branch || shortOf(l.routeId);

export function TripScreen() {
  const a = activeTrip.value, c = context.value;
  const ids = a ? [...new Set(a.it.legs.map((l) => l.routeId).filter(Boolean))] : [];
  const [wanted, setWanted] = useState<string[]>([]);
  useRoutes(ids, wanted);
  useEffect(() => { if (!a) go('/', true); }, [!a]);
  // Without a connection a route's file may never come. The planned times still show the way
  const ready = !!a && !!c && ids.every((id) => files.value.has(id) || unreachable.value.has(id));

  // ---- where things stand ----
  const leg = a?.it.legs[a.step], done = !!a && a.step >= a.it.legs.length;
  const mineNow = a?.aboard && leg && !leg.walk ? rideOf(live.value, leg.routeId, a.aboard, a.aboardVehicle) : undefined, onTrip = mineNow?.tripId ?? a?.aboard ?? '';
  let start = c?.now ?? 0, aboard: LiveCall | null = null, option = null as ReturnType<typeof retime> | null, nextLeg = a?.step ?? 0;
  if (ready && !done) {
    if (a!.planned && a!.planned > start) start = a!.planned;
    if (leg && !leg.walk && a!.aboard) {
      const file = c!.files.get(leg.routeId)!, m = matchOf(leg, c!);
      aboard = arrivalsHere(leg, onTrip);
      const t = mineNow, end = m.call?.alight?.stopId ?? leg.to.stopId, z = t?.stops.find((s) => s.stopId === end && s.time);
      start = z ? Math.max(z.time, c!.now) : Math.max(c!.now, a!.startedAt, leg.end); nextLeg = a!.step + 1;
    }
    option = retime(a!.it, c!, start, nextLeg);
  }
  function arrivalsHere(l: Leg, tripId: string): LiveCall | null { const f = c!.files.get(l.routeId); return f ? arrivalsAt(c!.meta, [f], [l.from.stopId], live.value, c!.now, 3600, [l.to.stopId]).find((x) => x.call.tripId === tripId) ?? null : null; }
  const ride: Ride | null = option?.rides[0] ?? null, chosen = ride?.chosen ?? null;
  const riding = !!(leg && !leg.walk && a!.aboard), rideLeg = riding ? leg! : ride?.leg ?? null, mineTrip = riding ? onTrip : chosen?.call.tripId ?? '';

  // Ask for the position of a vehicle that is still finishing another trip
  const waitingFor = chosen?.state === 'upcoming' ? chosen.vehicleId : '';
  useEffect(() => { setWanted(waitingFor ? [waitingFor] : []); }, [waitingFor]);

  // ---- map ----
  const catchable = riding ? [] : ride?.catchable.slice(0, 4) ?? [], drawKey = `${a?.step}|${mineTrip}|${catchable.map((x) => x.call.tripId).join()}`;
  useEffect(() => {
    if (!a) return;
    const vehicles: SceneVehicle[] = [], next = new Map(catchable.map((x) => [x.call.tripId, x]));
    // Before boarding: time to your stop. On board: time to where you get off
    const eta = (trip: string) => { const x = riding ? (trip === onTrip ? aboard : null) : trip === mineTrip ? chosen : next.get(trip), t = riding ? x?.alightTime : x?.time; return x?.live && t ? until(t) : undefined; };
    if (rideLeg && c) {
      const file = c.files.get(rideLeg.routeId), looks = { mode: modeOf(rideLeg.routeId), agency: agencyOf(rideLeg.routeId), ...routeInk(rideLeg.routeId) };
      const tone = (trip: string) => (trip === mineTrip ? 'mine' as const : next.has(trip) ? 'next' as const : null);
      if (file && isRail(rideLeg.routeId)) {
        // Only with a live time at your stop. Without one, the train carrying this trip's number is somewhere else on the line
        for (const u of live.value.trips.values()) { const how = tone(u.tripId); if (!how || u.routeId !== rideLeg.routeId || !(riding || eta(u.tripId))) continue; const p = placeTrain(file, u, now.value); if (!p) continue; vehicles.push({ id: u.tripId, lat: p.lat, lon: p.lon, bearing: null, label: markOf(rideLeg.routeId), tone: how, age: now.value - timesAt(live.value, rideLeg.routeId), estimated: true, ...looks, eta: eta(u.tripId), title: `${how === 'mine' ? 'Your train' : 'Train'}, estimated position` }); }
      } else if (file) {
        for (const v of live.value.byTrip.values()) { const how = tone(v.tripId), t = findTrip(file, v.tripId); if (!how || v.routeId !== rideLeg.routeId || !t) continue; const age = now.value - v.timestamp; vehicles.push({ id: v.id, lat: v.lat, lon: v.lon, bearing: v.bearing, label: headsign(file.patterns[t.pattern].h, rideLeg.routeId).branch || markOf(rideLeg.routeId), tone: how, age, estimated: false, ...looks, eta: eta(v.tripId), title: `${`${how === 'mine' ? 'Your vehicle' : 'Vehicle'} ${vehicleName(v.id, live.value)}`.trim()}, ${ageText(age)}` }); }
        const w = waitingFor && live.value.byId.get(waitingFor); if (w && !vehicles.some((v) => v.id === w.id)) vehicles.push({ id: w.id, lat: w.lat, lon: w.lon, bearing: w.bearing, label: label(rideLeg), tone: 'mine', age: now.value - w.timestamp, estimated: false, ...looks, eta: eta(mineTrip), title: `${`Your vehicle ${vehicleName(w.id, live.value)}`.trim()}, finishing another trip` });
      }
    }
    const legs = a.it.legs, rest = legs.slice(Math.min(a.step, legs.length - 1)), my = vehicles.find((v) => v.tone === 'mine'), near = leg ?? rest[0];
    if (my && !riding && my.eta) my.due = true;
    const own = rideLeg && c?.files.get(rideLeg.routeId), way = my?.due && own && chosen ? wayToStop(own, chosen.call, { lat: my.lat, lon: my.lon, seq: chosen.vehicle?.seq }, rideLeg.from) : [];
    scene.value = {
      key: `trip${a.startedAt}|${a.step}|${a.aboard ?? ''}|${my ? 'v' : ''}`,
      lines: [...legs.map((l, i) => ({ coords: l.line, color: colourOf(l.routeId), kind: l.walk ? 'walk' as const : 'ride' as const, faded: i < a.step || (l !== leg && l !== rideLeg && !l.walk && i > a.step + 1) })), ...(way.length ? [{ coords: way, color: vehicleInk(rideLeg!.routeId), kind: 'way' as const }] : [])],
      stops: [{ lat: a.from.lat, lon: a.from.lon, name: a.from.name, kind: 'end', place: true }, { lat: a.to.lat, lon: a.to.lon, name: a.to.name, kind: 'end', place: true }, ...legs.filter((l) => !l.walk).flatMap((l) => [{ lat: l.from.lat, lon: l.from.lon, name: l.from.name, kind: 'board' as const, id: l.from.stopId, sign: modeOf(l.routeId) }, ...(l === rideLeg ? l.via.map((s) => ({ lat: s.lat, lon: s.lon, name: s.name, kind: 'via' as const, sign: modeOf(l.routeId) })) : []), { lat: l.to.lat, lon: l.to.lon, name: l.to.name, kind: 'alight' as const, id: l.to.stopId, sign: modeOf(l.routeId) }])],
      vehicles,
      fit: [...(near ? near.line : []), ...(my ? [[my.lon, my.lat] as [number, number]] : []), ...(rideLeg && !riding ? [[rideLeg.from.lon, rideLeg.from.lat] as [number, number]] : [])],
    };
  }, [drawKey, live.value, now.value, a, files.value]);

  if (!a) return null;
  if (!ready) return <><h1 class="trip-title">Your trip</h1><Loading what="Loading the schedule" /></>;
  const set = (o: Partial<typeof a>) => { activeTrip.value = { ...a, ...o }; };
  const step = (by: number) => { navigator.vibrate?.(8); set({ step: Math.max(0, Math.min(a.it.legs.length, a.step + by)), aboard: null }); };
  const end = () => { activeTrip.value = null; go('/', true); };
  if (done) return <><h1 class="trip-title">You have arrived</h1><p class="lead">{a.to.name}. Arrived at {clock(now.value)}.</p><div class="actions"><button type="button" class="btn btn-primary" onClick={end}>Done</button><button type="button" class="btn" onClick={() => step(-1)}>Not yet</button></div></>;

  const walkTo = leg?.walk ? a.it.legs[a.step + 1] ?? null : null, arrive = option!.rides.length || nextLeg < a.it.legs.length ? option!.arriveAt : start;
  const file = rideLeg ? files.value.get(rideLeg.routeId)! : null, v = riding ? live.value.byTrip.get(onTrip) ?? null : chosen?.vehicle ?? (waitingFor ? live.value.byId.get(waitingFor) ?? null : null);
  const alight = rideLeg ? matchOf(rideLeg, c!).call?.alight?.stopId ?? rideLeg.to.stopId : '', ut = riding ? mineNow : null, toGo = ut ? ut.stops.filter((s) => s.time >= now.value - 20) : [], endAt = toGo.findIndex((s) => s.stopId === alight);
  const leaveIn = option!.leaveAt - now.value, at = me.value, walkM = leg?.walk && at ? metresBetween(at.lat, at.lon, leg.to.lat, leg.to.lon) : null;
  const tight = option!.rides.find((r) => r.tight || (riding && r === option!.rides[0] && r.wait < TIGHT));
  const again = () => {
    const from = riding || tight ? { name: (riding ? leg! : tight!.leg).to.name, lat: (riding ? leg! : tight!.leg).to.lat, lon: (riding ? leg! : tight!.leg).to.lon } : at ? { name: 'Current location', lat: at.lat, lon: at.lon } : a.step === 0 ? a.from : { name: leg!.from.name, lat: leg!.from.lat, lon: leg!.from.lon };
    query.value = { from: riding || !tight ? from : a.step === 0 ? a.from : from, to: a.to, fromHere: false, when: riding ? 'leave' : 'now', time: riding ? start : 0 }; go('/plan'); find(true);
  };

  return <><div class="trip-body">
    <div class="trip-now" aria-live="polite">
      {leg!.walk ? <h1>Walk to {walkTo ? leg!.to.name : a.to.name}</h1> : riding ? <h1>{endAt >= 0 ? (endAt === 0 ? 'Get off at the next stop' : `Get off in ${endAt + 1} stops`) : 'Get off at ' + leg!.to.name}</h1> : <h1>Board <RouteBadge id={leg!.routeId} branch={chosen ? headsign(chosen.call.headsign, leg!.routeId).branch : label(leg!)} big /></h1>}
      <p class="lead">{leg!.walk ? <>{span(leg!.end - leg!.start)} walk{leg!.distance ? `, ${Math.round(leg!.distance / 10) * 10} m` : ''}{walkM !== null && walkM < 5000 && <span aria-live="off">. You are about {Math.round(walkM / 10) * 10} m away</span>}{walkTo && chosen ? <>. <b>{leaveIn < 60 ? 'Leave now.' : leaveIn < 3600 ? `Leave in ${minutes(leaveIn)} min.` : `Leave at ${clock(option!.leaveAt)}.`}</b></> : '.'}</> : riding ? <>{leg!.to.name}{endAt >= 0 && <>, {until(toGo[endAt].time)} <Mark c={{ live: true, state: 'running', route: leg!.routeId }} /></>}</> : <>{leg!.from.name}</>}</p>
      <p class="trip-arrive">Arrive {clock(arrive)}</p>
    </div>

    {!riding && ride && <section class={`card vehicle${chosen?.live ? ' vehicle-live' : ''}`} aria-label="Your vehicle">
      <div class="vehicle-top"><RouteBadge id={ride.leg.routeId} branch={chosen ? headsign(chosen.call.headsign, ride.leg.routeId).branch : label(ride.leg)} big /><span class="vehicle-to">to {headsign(chosen?.call.headsign ?? ride.leg.headsign, ride.leg.routeId).towards || ride.leg.to.name}</span><span class="vehicle-eta"><strong>{until(ride.board)}</strong><Mark c={chosen ?? { live: false, state: 'scheduled', route: ride.leg.routeId }} /></span></div>
      {ride.match.level !== 'sure' && <p class="note note-warn"><Icon n="info" size={16} />{ride.match.level === 'none' ? files.value.has(ride.leg.routeId) ? 'This trip is not in the current schedule, so there is no vehicle to follow.' : 'This route is not on your phone yet, so these are the planned times.' : `${ride.match.reason}. These are the next vehicles on this route instead.`}</p>}
      {chosen && <Progress c={chosen} v={v} />}
      {!chosen && ride.match.level !== 'none' && <p class="note note-warn"><Icon n="alert" size={16} />No vehicle you could catch is due. Search again for another way.</p>}
      {ride.catchable.length > 1 && <div class="later"><p class="sub">Next ones you could catch</p>{ride.catchable.slice(1, 4).map((x) => <div class="later-row"><span>{headsign(x.call.headsign, ride.leg.routeId).branch || shortOf(ride.leg.routeId)}</span><b>{until(x.time)}</b><span>{clock(x.time)}</span><Mark c={x} /></div>)}</div>}
    </section>}

    {riding && <section class="card vehicle vehicle-live" aria-label="Your ride"><div class="vehicle-top"><RouteBadge id={leg!.routeId} branch={file && findTrip(file, onTrip) ? headsign(file.patterns[findTrip(file, onTrip)!.pattern].h, leg!.routeId).branch : label(leg!)} big /><span class="vehicle-to">to {headsign(leg!.headsign, leg!.routeId).towards || leg!.to.name}</span></div>
      {endAt >= 0 ? <ol class="ahead">{toGo.slice(0, endAt + 1).slice(-6).map((s, i, l) => <li class={i === l.length - 1 ? 'is-end' : ''}><span>{c!.stops && (c as any).stops.get(s.stopId)?.name}</span><b>{until(s.time)}</b></li>)}</ol> : <p class="note"><Icon n="clock" size={16} />No live times for this vehicle right now. The schedule says you get off at {clock(leg!.end)}.</p>}
      {v && vehicleName(v.id, live.value, v.tripId) && <p class="fine">Vehicle {vehicleName(v.id, live.value, v.tripId)}</p>}</section>}

    {tight && <div class="note note-warn note-act"><Icon n="clock" size={18} /><span><b>Tight transfer.</b> About {minutes(tight.wait)} min to change to {label(tight.leg)} at {tight.leg.from.name}.</span><button type="button" class="btn btn-small" onClick={again}>Find other ways</button></div>}
    {option!.alerts.slice(0, 3).map((x) => <AlertLine key={x.id} a={x} />)}

    <ol class="steps" aria-label="All steps">{a.it.legs.map((l, i) => { const r = option!.rides.find((x) => x.leg === l); return <li class={i < a.step ? 'is-done' : i === a.step ? 'is-now' : ''} aria-current={i === a.step ? 'step' : undefined}><span class="steps-i">{i < a.step ? <Icon n="check" size={16} /> : <Icon n={l.walk ? 'walk' : modeOf(l.routeId)} size={17} />}</span><span class="steps-t">{l.walk ? <>Walk to {i === a.it.legs.length - 1 ? a.to.name : l.to.name}<small>{span(l.end - l.start)}</small></> : <><b>{label(l)}</b> to {l.to.name}<small>{r ? `${clock(r.board)} from ${l.from.name}${r.chosen?.live ? ', live' : ', scheduled'}` : l.from.name}</small></>}</span></li>; })}</ol>
    </div>
    <div class="actionbar"><div class="actionbar-in">
      {leg!.walk ? <button type="button" class="btn btn-primary" onClick={() => step(1)}>{walkTo ? "I'm at the stop" : "I've arrived"}</button> : riding ? <button type="button" class="btn btn-primary" onClick={() => step(1)}>I got off</button> : <button type="button" class="btn btn-primary" disabled={!chosen && ride?.match.level !== 'none'} onClick={() => { navigator.vibrate?.(8); set({ aboard: chosen && (chosen.live || !isRail(leg!.routeId)) ? chosen.call.tripId : 'timetable', aboardVehicle: chosen?.live ? chosen.vehicleId : '' }); }}>I'm on board</button>}
      <button type="button" class="icon-btn" aria-label="Show my location" onClick={async () => { if (await locate()) refit.value++; }}><Icon n="here" /></button>
      <button type="button" class="icon-btn" aria-label="Find other ways" onClick={again}><Icon n="refresh" /></button>
      {(a.step > 0 || a.aboard) && <button type="button" class="icon-btn" aria-label="Go back one step" onClick={() => (a.aboard ? set({ aboard: null }) : step(-1))}><Icon n="back" /></button>}
      <button type="button" class="icon-btn" aria-label="End this trip" onClick={end}><Icon n="close" /></button>
    </div></div>
  </>;
}

/** Your vehicle's way to your stop: stops left, how old the position is, how full it is. */
function Progress({ c, v }: { c: LiveCall; v: LiveCall['vehicle'] }) {
  const away = stopsAway(c, live.value), age = v ? now.value - v.timestamp : null, span = 10, left = away === null ? null : Math.min(span, away), at = whereabouts(c), name = vehicleName(c.vehicleId, live.value, c.call.tripId);
  if (!c.live) return <p class="note"><Icon n="clock" size={16} />{AGENCIES[agencyOf(c.route)].live.trips ? `No live ${VEHICLE[modeOf(c.route)]} yet. This is the scheduled time.` : `${AGENCIES[agencyOf(c.route)].short} has no live times here yet. This is the scheduled time.`}</p>;
  return <>
    {left !== null && !isRail(c.route) && <div class="track" style={{ '--p': 1 - left / span, '--fresh': age === null ? 1 : freshness(age) }} role="img" aria-label={`${away} stops away`}><span class="track-line" /><span class="track-bus"><Icon n={modeOf(c.route)} size={16} /></span><span class="track-stop"><Icon n="flag" size={14} /></span></div>}
    <p class="facts">{isRail(c.route) ? <span>Train position is estimated from station times</span> : <>{(at || name) && <span>{at || `Vehicle ${name}`}</span>}{v?.occupancy != null && OCCUPANCY[v.occupancy] && <span>{OCCUPANCY[v.occupancy]}</span>}</>}{delayText(c) && <span>{delayText(c)}</span>}</p>
  </>;
}
