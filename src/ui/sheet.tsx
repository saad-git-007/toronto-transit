// The panel over the map, and moving it down and up. On phones its movement is ordinary scrolling, so it follows the
// finger and keeps its momentum in every browser. The handle adds a tap, a mouse drag and the keyboard.
import { useEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';

/** Lowered, so the map has the screen. */
export const down = signal(false);
/** Its content has moved under the handle, which then needs a backing. */
export const scrolled = signal(false);
const wide = () => matchMedia('(min-width: 1021px)').matches;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const shell = () => document.querySelector<HTMLElement>('.shell');

/** Scroll positions where the panel rests: lowered, where the screen opens, and fully raised. The CSS places the markers. */
function places() {
  const s = shell()!, high = s.querySelector<HTMLElement>('.spacer')!.offsetHeight;
  return { low: 0, rest: s.querySelector<HTMLElement>('.snap-rest')!.offsetTop, high };
}
/** How far down the screen the panel starts when it is resting, so the map can frame a trip above it. */
export function sheetTop() { if (!shell()) return innerHeight / 2; const p = places(); return shell()!.offsetTop + p.high - (down.peek() ? 0 : p.rest); }

let ending = 0;
/** Moves the panel. Its resting points are off meanwhile, or the browser would pull it back to the nearest one. */
function move(y: number, smooth: boolean) {
  const s = shell()!; clearTimeout(ending);
  down.value = y < places().rest * 0.3;
  if (!smooth || calm()) { delete s.dataset.moving; s.scrollTop = y; return; }
  s.dataset.moving = 'auto'; s.scrollTo({ top: y, behavior: 'smooth' });
  ending = window.setTimeout(() => { delete s.dataset.moving; track(); }, 550);
}
export function track() { const s = shell(); if (!s) return; scrolled.value = s.scrollTop > (wide() ? 0 : places().high) + 6; if (wide() || s.dataset.moving === 'auto') return; down.value = s.scrollTop < places().rest * 0.3; }
/** Puts the panel where a newly opened screen starts. */
export function restSheet() {
  const s = shell(); if (!s) return;
  if (wide()) { down.value = false; s.scrollTop = 0; } else move(places().rest, down.peek());
}
/** Touching the map asks to see the map. Beside the map, on a wide screen, the panel is not in the way. */
export function lowerSheet() { if (shell() && !wide() && !down.peek()) move(0, true); }
export function toggleSheet() { if (wide()) { down.value = !down.value; shell()!.scrollTop = 0; } else move(down.value ? places().rest : 0, true); }

let width = innerWidth;
addEventListener('resize', () => { if (innerWidth === width || !shell()) return; width = innerWidth; if (wide()) down.value = false; else move(down.peek() ? 0 : places().rest, false); });

/** "Walk to Bloor Station", or the route number and name when a badge stands in front of the heading. */
function headingText() { const h = document.querySelector('.screen h1:not(.sr-only)'), badge = h?.previousElementSibling?.matches('.rb') ? h.previousElementSibling.textContent + ' ' : ''; return h ? (badge + h.textContent).trim() : ''; }

export function Handle({ title }: { title: string }) {
  const drag = useRef<{ y: number; from: number; moved: boolean } | null>(null), dragged = useRef(false), low = down.value;
  // The trip screen's heading changes as you go, so the lowered panel's title follows it
  const [text, setText] = useState(''), heading = low ? text || title : '';
  useEffect(() => {
    const s = shell(); if (!low || !s) return;
    const read = () => setText(headingText()), o = new MutationObserver(read); read(); o.observe(s.querySelector('.screen')?.parentElement ?? s, { subtree: true, childList: true, characterData: true }); return () => o.disconnect();
  }, [low]);
  const end = () => {
    const d = drag.current, s = shell()!; drag.current = null; if (!d?.moved) return;
    dragged.current = true;
    const p = places(), y = s.scrollTop, gone = y - d.from, stops = [p.low, p.rest, p.high];
    // It carries on to the next resting point in the direction you moved it. A nudge falls back
    move(Math.abs(gone) < 24 ? stops.reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a)) : gone > 0 ? stops.find((x) => x > y - 1) ?? p.high : [...stops].reverse().find((x) => x < y + 1) ?? 0, true);
  };
  return <button type="button" class="grab" aria-expanded={!low} aria-label={low ? `${heading}. Show the panel` : 'Lower the panel to see the map'}
    onClick={(e) => { if (dragged.current && e.detail) { dragged.current = false; return; } toggleSheet(); }}
    onPointerDown={(e) => { dragged.current = false; if (wide() || e.button) return; clearTimeout(ending); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, from: shell()!.scrollTop, moved: false }; }}
    onPointerMove={(e) => {
      const d = drag.current, s = shell()!; if (!d) return;
      if (!d.moved && Math.abs(e.clientY - d.y) < 5) return;
      d.moved = true; s.dataset.moving = 'drag';
      s.scrollTop = Math.min(d.from + d.y - e.clientY, places().high);
    }}
    onPointerUp={end} onPointerCancel={end}><b aria-hidden="true">{heading}</b></button>;
}
