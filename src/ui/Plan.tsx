import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { activeTrip, agencies, api, byId, inCity, mine, files, go, here, live, locate, locating, meta, now, nowSec, planner, region, routes, save, saved, say, stops, unsave, used, type PlaceFav, type Saved, type TripFav } from '../data.ts';
import { geocode, type Place } from '../lib/planner.ts';
import { norm, rankPlaces, searchLandmarks, searchStops } from '../lib/places.ts';
import { signature, type Option } from '../lib/options.ts';
import { headsign } from '../lib/live.ts';
import { AGENCIES } from '../lib/regions.ts';
import { colourOf, modeOf, shortOf, signOf } from './look.ts';
import { isMajor } from '../lib/alerts.ts';
import { clock, serviceDayStart, cityDate } from '../lib/time.ts';
import { favId, find, options, query, recent, remember, search, swap } from '../plan.ts';
import { emptyScene, picking, scene } from '../scene.ts';
import { AlertLine, Chips, Empty, Loading, Mark, Segments, Star, minutes, span, until, useRoutes } from './bits.tsx';
import { Icon } from './icons.tsx';


/** Start or destination: saved places and stops as you type, addresses a moment later, or a tap on the map. */
export function PlaceField({ label, value, onPick, allowHere, autofocus }: { label: string; value: Place | null; onPick: (p: Place, here?: boolean) => void; allowHere?: boolean; autofocus?: boolean }) {
  const text = useSignal(value?.name ?? ''), open = useSignal(false), found = useSignal<Place[]>([]), busy = useSignal(false), failed = useSignal(false), late = useSignal(false), active = useSignal(-1);
  const input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null), picked = useRef(false), id = 'pf-' + label.toLowerCase().replace(/\W/g, '');
  useEffect(() => { text.value = value?.name ?? ''; }, [value]);
  useEffect(() => { if (autofocus) input.current?.focus(); }, []);
  const typed = text.value.trim(), dirty = typed !== (value?.name ?? '');
  useEffect(() => {
    if (!open.value || !dirty || typed.length < 3) { found.value = []; busy.value = false; return; }
    const stop = new AbortController(); busy.value = true; failed.value = false; late.value = false;
    // Stops on this device wait a moment for the addresses, so that nothing moves under a finger
    const slow = setTimeout(() => { late.value = true; }, 1800);
    const t = setTimeout(async () => {
      try { found.value = await geocode(typed, planner.value, { signal: stop.signal }, region); busy.value = false; }
      catch (e) { if (!stop.signal.aborted) { failed.value = true; found.value = []; busy.value = false; } }
    }, 350);
    return () => { clearTimeout(t); clearTimeout(slow); stop.abort(); };
  }, [typed, open.value, dirty]);
  const places = mine.value.filter((s) => s.kind === 'place').map((s) => s.data as PlaceFav), q = dirty ? norm(typed) : '';
  const own = places.filter((p) => !q || norm(p.name).includes(q)), past = recent.value.filter((p) => inCity(p) && (!q || norm(p.name).includes(q)) && !own.some((o) => o.name === p.name)).slice(0, q ? 2 : 5);
  const near = useMemo(() => (open.value && dirty && typed.length >= 2 ? [...searchLandmarks(region.id, typed), ...(stops.value ? searchStops(stops.value.all(), typed) : [])] : []), [typed, open.value, dirty, stops.value]);
  const results = q && (!busy.value || late.value) ? rankPlaces(typed, [...found.value, ...near]) : [];
  const rows: { p: Place | null; icon: string; name: string; detail?: string; act?: () => void }[] = [
    ...(allowHere && !q ? [{ p: null, icon: 'here', name: locating.value ? 'Finding you…' : 'Use my current location', act: async () => { const h = await locate(); if (h) choose({ name: 'Current location', ...h }, true); } }] : []),
    ...own.map((p) => ({ p, icon: p.icon === 'home' ? 'home' : p.icon === 'work' ? 'work' : 'pin', name: p.name, detail: 'Saved place' })),
    ...past.map((p) => ({ p, icon: 'clock', name: p.name, detail: p.detail })),
    ...results.map((p) => ({ p, icon: 'routes' in p ? signOf((p as { routes: string[] }).routes) : p.stopId ? 'route' : 'pin', name: p.name, detail: p.detail })),
    { p: null, icon: 'map', name: 'Choose on the map', act: () => { open.value = false; input.current?.blur(); picking.value = (at) => { picking.value = null; choose({ name: 'Point on the map', detail: `${at.lat.toFixed(4)}, ${at.lon.toFixed(4)}`, ...at }); }; } },
  ];
  const choose = ({ also: _a, pull: _p, ...p }: Place, isHere = false) => { picked.current = true; open.value = false; active.value = -1; text.value = p.name; remember(p); onPick(p, isHere); input.current?.blur(); };
  const pick = (r: (typeof rows)[number]) => { if (r.act) r.act(); else if (r.p) choose(r.p); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open.value = true; active.value = (active.value + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; }
    else if (e.key === 'Enter') { e.preventDefault(); const r = rows[active.value] ?? (q ? rows.find((x) => x.p) : undefined); if (r) pick(r); }
    else if (e.key === 'Escape' && open.value) { e.stopPropagation(); open.value = false; text.value = value?.name ?? ''; }
  };
  return <div class="pf" ref={box} onFocusOut={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) { open.value = false; if (dirty && !picked.current) text.value = value?.name ?? ''; } }}>
    <label for={id}>{label}</label>
    <div class="pf-in"><input id={id} ref={input} type="text" value={text.value} placeholder={label === 'To' ? 'Where to?' : 'Address, stop or place'} autocomplete="off" spellcheck={false} enterkeyhint="search" role="combobox" aria-expanded={open.value} aria-controls={id + '-list'} aria-autocomplete="list" aria-activedescendant={active.value >= 0 ? `${id}-${active.value}` : undefined}
      onFocus={(e) => { picked.current = false; open.value = true; e.currentTarget.select(); if (innerWidth <= 1020) box.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }} onInput={(e) => { text.value = e.currentTarget.value; open.value = true; active.value = -1; }} onKeyDown={key} />
      {text.value && open.value && <button type="button" class="pf-clear" aria-label={`Clear ${label}`} onMouseDown={(e) => e.preventDefault()} onClick={() => { text.value = ''; input.current?.focus(); }}><Icon n="close" size={16} /></button>}</div>
    {open.value && <div class="pf-list" id={id + '-list'} role="listbox" aria-label={`${label} suggestions`}>
      {rows.map((r, i) => <div role="option" id={`${id}-${i}`} aria-selected={i === active.value} class="pf-row" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}><Icon n={r.icon} size={18} /><span><b>{r.name}</b>{r.detail && <small>{r.detail}</small>}</span></div>)}
      {busy.value && <Loading what="Searching addresses" />}
      {failed.value && <p class="pf-note">Address search did not answer. You can still pick a stop or choose on the map.</p>}
      {!busy.value && !failed.value && q.length >= 3 && !results.length && !own.length && <p class="pf-note">No address found. Check the spelling, or choose on the map.</p>}
    </div>}
  </div>;
}

const pad = (n: number) => String(n).padStart(2, '0');
function WhenField() {
  const q = query.value, set = (o: Partial<typeof q>) => { query.value = { ...q, ...o }; find(); };
  // The picker works in the city's time whatever the phone is set to
  const local = (t: number) => { const d = cityDate(t), s = Math.max(0, t - serviceDayStart(d)); return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor((s % 3600) / 60))}`; };
  const parse = (v: string) => { const m = /^(20\d\d)-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(v); return m ? serviceDayStart(m[1] + m[2] + m[3]) + +m[4] * 3600 + +m[5] * 60 : 0; };
  return <div class="when"><Segments label="When" value={q.when} options={[['now', 'Leave now'], ['leave', 'Leave at'], ['arrive', 'Arrive by']]} onChange={(when) => set({ when, time: q.time > nowSec() ? q.time : Math.ceil((nowSec() + 1800) / 900) * 900 })} />
    {q.when !== 'now' && <label class="when-time"><span>{q.when === 'leave' ? 'Leave at' : 'Arrive by'}</span><input type="datetime-local" value={local(q.time)} onChange={(e) => { const t = parse(e.currentTarget.value); if (t) set({ time: t }); }} /></label>}</div>;
}

export function SearchForm({ autofocus }: { autofocus?: boolean }) {
  const q = query.value;
  const set = (o: Partial<typeof q>) => { const n = { ...query.value, ...o }; query.value = n; if (n.from && n.to) { go('/plan', location.hash.startsWith('#/plan')); find(); } };
  return <div class="search">
    <div class="search-fields"><PlaceField label="From" value={q.from} allowHere onPick={(from, h) => set({ from, fromHere: !!h })} /><PlaceField label="To" value={q.to} autofocus={autofocus} onPick={(to) => { if (!query.value.from && here.value) set({ to, from: { name: 'Current location', lat: here.value.lat, lon: here.value.lon }, fromHere: true }); else set({ to }); }} /></div>
    <button type="button" class="icon-btn swap" aria-label="Swap start and destination" disabled={!q.from && !q.to} onClick={swap}><Icon n="swap" /></button>
  </div>;
}

/** What a home card needs to show this trip's status later without asking the planner again. */
export function firstRide(o: Option): TripFav['first'] {
  const r = o.rides[0]; if (!r) return undefined;
  const i = o.it.legs.indexOf(r.leg);
  return { route: r.leg.routeId, stop: r.match.call?.stopId ?? r.leg.from.stopId, stopName: r.leg.from.name, alight: r.match.call?.alight?.stopId ?? r.leg.to.stopId, walk: o.it.legs.slice(0, i).reduce((s, l) => s + l.end - l.start, 0), headsign: r.leg.headsign };
}

function OptionCard({ o, best }: { o: Option; best: boolean }) {
  const q = query.value, fav = byId.value.get(favId.value) as (Saved & { kind: 'trip' }) | undefined, pinned = fav?.data.pinned === o.id, first = o.rides[0], t = now.value;
  const leave = o.leaveAt - t, major = o.alerts.filter(isMajor);
  const start = () => { activeTrip.value = { it: o.it, from: q.from!, to: q.to!, step: 0, aboard: null, startedAt: nowSec(), ...(q.when !== 'now' && { planned: o.leaveAt }) }; go('/trip'); };
  const pin = () => {
    if (pinned) { save({ ...fav!, data: { ...fav!.data, pinned: undefined } }); return; }
    const id = favId.value; save({ id, kind: 'trip', data: { ...(fav?.data ?? { from: q.from!, to: q.to!, fromHere: q.fromHere }), pinned: o.id, first: firstRide(o) } }).then((ok) => { if (ok) say(fav ? 'Pinned to the top of this trip.' : 'Trip saved, with this option pinned.'); });
  };
  return <article class={`card option${best ? ' option-best' : ''}`}>
    <Star on={pinned} label={pinned ? 'Unpin this option' : 'Pin this option'} onClick={pin} />{(pinned || o.labels.length > 0) && <div class="labels">{pinned && <span class="label label-pin"><Icon n="star" size={12} fill />Pinned</span>}{o.labels.map((l) => <span class="label">{l}</span>)}</div>}
    <button type="button" class="option-main" onClick={start}>
      <span class="option-time"><strong>{span(o.arriveAt - o.leaveAt)}</strong><span>Arrive {clock(o.arriveAt)}</span></span>
      <Chips legs={o.it.legs} />
      <span class="option-leave">{first ? <><b>{leave < 60 ? 'Leave now' : `Leave ${leave < 3600 ? `in ${minutes(leave)} min` : `at ${clock(o.leaveAt)}`}`}</b><span>{headsign(first.leg.headsign, first.leg.routeId).branch || shortOf(first.leg.routeId)} at {clock(first.board)}</span><Mark c={first.chosen ?? { live: false, state: 'scheduled', route: first.leg.routeId }} /></> : <b>Walk all the way</b>}</span>
      <span class="option-facts"><span><Icon n="walk" size={15} />{span(o.walkSeconds)} walk</span><span><Icon n="swap" size={15} />{o.transfers === 0 ? 'No transfers' : o.transfers === 1 ? '1 transfer' : `${o.transfers} transfers`}</span>{o.waitOutside >= 90 && <span><Icon n="clock" size={15} />{span(o.waitOutside)} outside</span>}</span>
      {(major.length > 0 || o.tight || (o.uncertain && navigator.onLine)) && <span class="option-flags">{major.length > 0 && <span class="flag"><Icon n="alert" size={14} />{major.length === 1 ? `${major[0].routes[0] ? shortOf(major[0].routes[0]) : ''} ${major[0].effect === 4 ? 'detour' : 'service problem'}`.trim() : `${major.length} service problems`}</span>}{o.tight && <span class="flag"><Icon n="clock" size={14} />Tight transfer</span>}{o.uncertain && navigator.onLine && <span class="flag flag-soft"><Icon n="info" size={14} />Vehicle match uncertain</span>}</span>}
    </button>
  </article>;
}

export function PlanScreen() {
  const q = query.value, s = search.value, list = options.value, ids = useMemo(() => [...new Set(s.list.flatMap((i) => i.legs.map((l) => l.routeId)).filter(Boolean))].sort(), [s.list]);
  useRoutes(ids);
  useEffect(() => { if (q.from && q.to) find(); }, []);
  // Options get old: search again after three minutes on screen, or when the last one has gone
  useEffect(() => { if (q.when === 'now' && s.state === 'done' && now.value - s.at > (s.list.length && !list.length ? 20 : 180)) find(true); }, [now.value]);
  const m = meta.value, day = cityDate(q.when === 'now' ? now.value : q.time), ended = m && q.from && q.to ? agencies.value.filter((a) => day > m.feeds[a].end) : [], dayName = (d: string) => `${+d.slice(6)} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][+d.slice(4, 6) - 1]}`;
  const shown = list[0];
  useEffect(() => {
    if (!q.from || !q.to) { scene.value = emptyScene; return; }
    scene.value = { key: 'plan' + s.key + (shown?.id ?? ''), lines: shown ? shown.it.legs.map((l) => ({ coords: l.line, color: colourOf(l.routeId), kind: l.walk ? 'walk' as const : 'ride' as const })) : [], stops: [{ lat: q.from.lat, lon: q.from.lon, name: q.from.name, kind: 'end', place: true }, { lat: q.to.lat, lon: q.to.lon, name: q.to.name, kind: 'end', place: true }], vehicles: [], fit: shown ? shown.it.legs.flatMap((l) => l.line) : [[q.from.lon, q.from.lat], [q.to.lon, q.to.lat]] };
  }, [s.key, shown?.id, q.from, q.to]);
  const fav = byId.value.get(favId.value);
  const star = () => { if (fav) { unsave(fav.id); return; } save({ id: favId.value, kind: 'trip', data: { from: q.from!, to: q.to!, fromHere: q.fromHere, first: shown && firstRide(shown) } }).then((ok) => { if (ok) say('Trip saved to Home.'); }); };
  const alerts = [...new Map(list.flatMap((o) => o.alerts).map((a) => [a.id, a])).values()].filter(isMajor);
  return <>
    <div class="head"><h1>Plan a trip</h1>{q.from && q.to && <Star on={!!fav} label={fav ? 'Remove this trip from favourites' : 'Save this trip'} onClick={star} />}</div>
    <SearchForm autofocus={!q.to && matchMedia('(pointer: fine)').matches} /><WhenField />
    {s.state === 'busy' && !list.length && <Loading what="Finding the best ways there" />}
    {s.state === 'failed' && <Empty icon="alert" title="No answer">{s.error}<br /><button type="button" class="btn" onClick={() => find(true)}>Try again</button></Empty>}
    {s.state === 'done' && !list.length && <Empty icon="route" title="No trip found">{ended.length ? ended.map((a) => AGENCIES[a].short).join(', ') + ' trips cannot be planned for that day yet.' : 'Try another time, or a start or destination closer to a stop.'}</Empty>}
    {ended.length > 0 && <p class="note"><Icon n="info" size={16} />{ended.map((a) => `${AGENCIES[a].short}'s schedule on file ends ${dayName(m!.feeds[a].end)}`).join('. ')}. The next one is added when it comes out.</p>}
    {list.length > 0 && <section class="stagger options" aria-label="Trip options" key={s.key}>{list.map((o, i) => <OptionCard key={o.id} o={o} best={i === 0} />)}</section>}
    {alerts.length > 0 && <section aria-label="Alerts on these trips" class="alerts-in">{alerts.slice(0, 4).map((a) => <AlertLine key={a.id} a={a} />)}</section>}
    {list.length > 0 && <p class="fine">Trips planned on this device and by <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a>. {s.state === 'busy' ? 'Updating…' : <button type="button" class="link" onClick={() => find(true)}>Search again</button>}</p>}
  </>;
}
