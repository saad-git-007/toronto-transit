// Small pieces used on several screens.
import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { agencies, files, live, needRoutes, now, region, stops, want } from '../data.ts';
import { AGENCIES } from '../lib/regions.ts';
import { headsign, isRail, stopsAway, vehicleName, type LiveCall } from '../lib/live.ts';
import type { Alert } from '../lib/gtfsrt.ts';
import { effectName, isMajor } from '../lib/alerts.ts';
import { agencyOf, ownId } from '../lib/regions.ts';
import { modeOf, routeInk, shortOf, tagOf } from './look.ts';
import { metresBetween } from '../lib/stops.ts';
import { clock } from '../lib/time.ts';
import type { Leg } from '../lib/planner.ts';
import { Icon } from './icons.tsx';

export const minutes = (s: number) => Math.max(0, Math.round(s / 60));
export const span = (s: number) => { const m = minutes(s); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim(); };
/** "Due" under 45 s, minutes for an hour, then the clock. */
export const until = (t: number, at = now.value) => { const s = t - at; return s < 45 ? 'Due' : s < 3600 ? `${Math.max(1, Math.floor(s / 60))} min` : clock(t); };
export const metres = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
export const stopName = (id: string) => stops.value?.get(id)?.name ?? 'Stop ' + ownId(id);

/** Loads route files and keeps their live data coming while the component is on screen. */
export function useRoutes(ids: string[], vehicles: string[] = []) {
  const k = ids.join(), v = vehicles.join();
  useEffect(() => { if (!k) return; needRoutes(k.split(',')); return want({ routes: k.split(','), vehicles: v ? v.split(',') : [] }); }, [k, v]);
}
export const loaded = (ids: string[]) => ids.every((id) => files.value.has(id));

export function RouteBadge({ id, branch, big }: { id: string; branch?: string; big?: boolean }) {
  const mode = modeOf(id), { color, ink } = routeInk(id), tag = tagOf(id), text = branch || shortOf(id), line = agencyOf(id) === 'ttc' && isRail(id);
  return <span class={`rb${mode === 'bus' || mode === 'streetcar' ? '' : ' rb-rail'}${big ? ' rb-big' : ''}`} style={color ? { '--badge': color, '--badge-ink': ink } : undefined}><Icon n={mode} size={big ? 19 : 15} />{mode === 'streetcar' && <span class="sr-only">Streetcar </span>}{line && <span class="sr-only">Line </span>}{tag && tag !== text && <small class="rb-tag">{tag} </small>}{text}</span>;
}

/** Every time on screen carries one of these: an icon and a word, never colour alone. */
export function Mark({ c }: { c: Pick<LiveCall, 'live' | 'state' | 'route'> }) {
  if (c.state === 'cancelled') return <span class="mark mark-bad"><Icon n="close" size={13} />Cancelled</span>;
  if (!c.live) return <span class="mark"><Icon n="clock" size={13} />Scheduled</span>;
  return <span class="mark mark-live"><Icon n="live" size={13} />{isRail(c.route) ? 'Live estimate' : 'Live'}</span>;
}

/** What the vehicle is doing now. A bus at the start of its trip stands there until it is due out. */
export function whereabouts(c: LiveCall): string {
  if (c.state === 'upcoming') { const name = vehicleName(c.vehicleId, live.value, c.call.tripId); return `${name ? `Vehicle ${name}` : 'Its vehicle'} is finishing another trip first`; }
  const n = stopsAway(c, live.value);
  if (n) return n === 1 ? '1 stop away' : `${n} stops away`;
  if (n === null) return ''; if (c.time - now.value <= 120) return 'Arriving now';
  // Nothing left before your stop can also mean a long run on a highway
  const s = stops.value?.get(c.call.stopId), v = c.vehicle; return s && v && metresBetween(s.lat, s.lon, v.lat, v.lon) < 250 ? 'Waiting to leave' : 'Your stop is next';
}

/** Nothing for the TTC's subway: its trains carry the wrong trip numbers too often to say how late one is. */
export function delayText(c: LiveCall) { if (!c.live || (isRail(c.route) && agencyOf(c.route) === 'ttc')) return ''; const m = Math.round(c.delay / 60); return m >= 2 ? `${m} min late` : m <= -2 ? `${-m} min early` : 'On time'; }

export function AlertLine({ a }: { a: Alert }) {
  // Said only when the line itself does not name the route
  const on = [...new Set(a.routes.map(shortOf))], named = on.some((n) => new RegExp(`\\b0*${n.replace(/\W/g, '\\$&')}[A-Z]?\\b`).test(a.header)), who = [tagOf(a.id), on.length && !named ? on.slice(0, 4).join(', ') + (on.length > 4 ? ' and others' : '') : ''].filter(Boolean).join(' ');
  return <details class={`alert grow${isMajor(a) ? ' alert-major' : ''}`}><summary><Icon n={isMajor(a) ? 'alert' : 'info'} size={18} /><span><b>{who && `${who}: `}{effectName(a)}.</b> {a.header.replace(/^[–-]\s*/, '')}</span></summary>{(a.description || a.url) && <div class="alert-more">{a.description.split(/\n+/).filter(Boolean).slice(0, 12).map((p) => <p>{p}</p>)}{/^https:\/\//.test(a.url) && <a href={a.url} target="_blank" rel="noopener">Read it on {new URL(a.url).hostname.replace(/^www\./, '')}</a>}</div>}</details>;
}

export function Chips({ legs }: { legs: Leg[] }) {
  const show = legs.filter((l) => !l.walk || l.end - l.start >= 90);
  return <div class="chips" role="list">{show.map((l, i) => <span role="listitem" class="chip-wrap">{i > 0 && <Icon n="go" size={12} class="chip-sep" />}{l.walk ? <span class="chip-walk"><Icon n="walk" size={15} />{minutes(l.end - l.start)}<span class="sr-only"> minute walk</span></span> : <RouteBadge id={l.routeId} branch={headsign(l.headsign, l.routeId).branch || shortOf(l.routeId)} />}</span>)}</div>;
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ComponentChildren }) { return <div class="empty"><Icon n={icon} size={26} /><b>{title}</b>{children && <p>{children}</p>}</div>; }
export const Loading = ({ what }: { what: string }) => <div class="loading" role="status"><span class="loader-dots" aria-hidden="true"><i style="--o:0" /><i style="--o:4" /><i style="--o:8" /><i style="--o:12" /></span>{what}</div>;

export function Star({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return <button type="button" class={`icon-btn star${on ? ' is-on' : ''}`} aria-pressed={on} aria-label={label} onClick={(e) => { e.stopPropagation(); if (matchMedia('(pointer: coarse)').matches) navigator.vibrate?.(8); onClick(); }}><Icon n="star" fill={on} /></button>;
}

/** A segmented control whose raised pill glides to the choice. */
export function Segments<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const i = Math.max(0, options.findIndex(([v]) => v === value));
  return <div class="seg" role="group" aria-label={label} style={{ '--count': options.length, '--active': i }}><span class="seg-pill" aria-hidden="true" />{options.map(([v, t]) => <button type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>;
}

/** Picks one agency of the region. `all` adds a first choice for every one of them. */
export function AgencyPills({ value, onChange, all, count }: { value: string; onChange: (a: string) => void; all?: boolean; count?: (a: string) => number }) {
  const list = agencies.value.filter((a) => !count || count(a)); if (region.agencies.length < 2) return null;
  return <div class="agencies" role="group" aria-label="Agency">{[...(all ? [''] : []), ...list].map((a) => <button type="button" class="pill-btn" aria-pressed={a === value} onClick={() => onChange(a)} key={a}>{a ? AGENCIES[a].short : 'All'}{count && a ? <span class="count">{count(a)}</span> : null}</button>)}</div>;
}
