// Small pieces used on several screens.
import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { files, live, needRoutes, now, routes, stops, want } from '../data.ts';
import { headsign, isRail, type LiveCall } from '../lib/live.ts';
import type { Alert } from '../lib/gtfsrt.ts';
import { effectName, isMajor } from '../lib/alerts.ts';
import { inkOn } from '../lib/ink.ts';
import { clock } from '../lib/time.ts';
import type { Leg } from '../lib/planner.ts';
import { Icon } from './icons.tsx';

export const minutes = (s: number) => Math.max(0, Math.round(s / 60));
export const span = (s: number) => { const m = minutes(s); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim(); };
/** "Due" under 45 s, minutes for an hour, then the clock. */
export const until = (t: number, at = now.value) => { const s = t - at; return s < 45 ? 'Due' : s < 3600 ? `${Math.max(1, Math.floor(s / 60))} min` : clock(t); };
export const metres = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
export const stopName = (id: string) => stops.value?.get(id)?.name ?? 'Stop ' + id;

/** Loads route files and keeps their live data coming while the component is on screen. */
export function useRoutes(ids: string[], vehicles: string[] = []) {
  const k = ids.join(), v = vehicles.join();
  useEffect(() => { if (!k) return; needRoutes(k.split(',')); return want({ routes: k.split(','), vehicles: v ? v.split(',') : [] }); }, [k, v]);
}
export const loaded = (ids: string[]) => ids.every((id) => files.value.has(id));

export function RouteBadge({ id, branch, big }: { id: string; branch?: string; big?: boolean }) {
  const r = routes.value.get(id), rail = isRail(id);
  return <span class={`rb${rail ? ' rb-rail' : ''}${r?.type === 0 && !rail ? ' rb-car' : ''}${big ? ' rb-big' : ''}`} style={rail && r ? { '--line-bg': '#' + r.color, '--line-ink': '#' + inkOn(r.color, r.text) } : undefined}><Icon n={rail ? 'train' : 'bus'} size={big ? 18 : 14} />{rail && <span class="sr-only">Line </span>}{branch || r?.short || id}</span>;
}

/** Every time on screen carries one of these: an icon and a word, never colour alone. */
export function Mark({ c }: { c: Pick<LiveCall, 'live' | 'state' | 'route'> }) {
  if (c.state === 'cancelled') return <span class="mark mark-bad"><Icon n="close" size={13} />Cancelled</span>;
  if (!c.live) return <span class="mark"><Icon n="clock" size={13} />Scheduled</span>;
  return <span class="mark mark-live"><Icon n="live" size={13} />{isRail(c.route) ? 'Live estimate' : 'Live'}</span>;
}

export function delayText(c: LiveCall) { if (!c.live) return ''; const m = Math.round(c.delay / 60); return m >= 2 ? `${m} min late` : m <= -2 ? `${-m} min early` : 'On time'; }

export function Heading({ text }: { text: string }) { const h = headsign(text); return <>{h.heading && <span class="dir">{h.heading}</span>} {h.towards ? `to ${h.towards}` : ''}</>; }

export function AlertLine({ a }: { a: Alert }) {
  return <details class={`alert grow${isMajor(a) ? ' alert-major' : ''}`}><summary><Icon n={isMajor(a) ? 'alert' : 'info'} size={18} /><span><b>{effectName(a)}.</b> {a.header.replace(/^[–-]\s*/, '')}</span></summary>{(a.description || a.url) && <div class="alert-more">{a.description.split(/\n+/).filter(Boolean).slice(0, 12).map((p) => <p>{p}</p>)}{/^https:\/\//.test(a.url) && <a href={a.url} target="_blank" rel="noopener">Read it on ttc.ca</a>}</div>}</details>;
}

export function Chips({ legs }: { legs: Leg[] }) {
  const show = legs.filter((l) => !l.walk || l.end - l.start >= 90);
  return <div class="chips" role="list">{show.map((l, i) => <span role="listitem" class="chip-wrap">{i > 0 && <Icon n="go" size={12} class="chip-sep" />}{l.walk ? <span class="chip-walk"><Icon n="walk" size={15} />{minutes(l.end - l.start)}<span class="sr-only"> minute walk</span></span> : <RouteBadge id={l.routeId} branch={headsign(l.headsign).branch || l.routeShort} />}</span>)}</div>;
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
export const liveAge = (route: string) => now.value - (isRail(route) ? live.value.subwayAt : live.value.vehiclesAt);
