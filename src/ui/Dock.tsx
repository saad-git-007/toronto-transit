// The phone dock: a pill of shortcuts that opens upward into a panel. Links work as plain links.
import { useEffect, useRef, useState } from 'preact/hooks';
import { page } from '../data.ts';
import { bendMap, canBend } from './glass.ts';
import { Icon } from './icons.tsx';

const BAR = [['home', '/', 'Home'], ['near', '/near', 'Nearby'], ['route', '/routes', 'Routes'], ['alert', '/alerts', 'Alerts']] as const;
const MORE = [['search', '/plan', 'Plan a trip'], ['pin', '/places', 'Saved places'], ['gear', '/settings', 'Settings and backup'], ['info', '/about', 'Data and credits']] as const;
const isAt = (href: string) => { const p = '/' + (page.value.parts[0] ?? ''); return p === href || (href === '/near' && p === '/stop') || (href === '/routes' && p === '/route'); };

/** Chromium only: filters that bend the page under the dock's rim, one for the bar and one for the open panel. */
function Bends({ w, h }: { w: number; h: number }) {
  return <svg class="bend-defs" aria-hidden="true"><defs>{([['bend-bar', h - 66, 33], ['bend-open', 0, 30]] as const).map(([id, top, r]) => <filter id={id} x="0" y="0" width={w} height={h} filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur in="SourceGraphic" stdDeviation="7" result="soft" /><feImage href={bendMap(w, h, top, r, 24)} x="0" y="0" width={w} height={h} result="bend" /><feDisplacementMap in="soft" in2="bend" scale="70" xChannelSelector="R" yChannelSelector="G" /></filter>)}</defs></svg>;
}

export function Dock() {
  const [open, setOpen] = useState(false), root = useRef<HTMLElement>(null), more = useRef<HTMLButtonElement>(null), byKey = useRef(false), shell = useRef<HTMLDivElement>(null), [size, setSize] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (!canBend) return;
    const watch = new ResizeObserver(() => { const b = shell.current; if (b?.offsetWidth) setSize((s) => (s && s[0] === b.offsetWidth && s[1] === b.offsetHeight ? s : [b.offsetWidth, b.offsetHeight])); });
    watch.observe(shell.current!); return () => watch.disconnect();
  }, []);
  useEffect(() => { setOpen(false); }, [page.value]);
  useEffect(() => {
    if (!open) return;
    if (byKey.current) root.current!.querySelector<HTMLElement>('.dock-row')?.focus({ preventScroll: true });
    const away = (e: Event) => { if (!root.current!.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); requestAnimationFrame(() => more.current?.focus({ preventScroll: true })); } };
    document.addEventListener('pointerdown', away); document.addEventListener('focusin', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return <nav class={`dock${open ? ' is-open' : ''}`} aria-label="Sections" ref={root}>{size && <Bends w={size[0]} h={size[1]} />}<div class={`dock-shell${size ? ' can-bend' : ''}`} ref={shell}>
    <div class="dock-panel" id="dock-panel" inert={!open}>{MORE.map(([icon, href, name], i) => <a class="dock-row" style={{ '--i': i }} href={'#' + href} aria-current={isAt(href) ? 'page' : undefined} onClick={() => setOpen(false)}><Icon n={icon} size={20} />{name}</a>)}</div>
    <div class="dock-bar">
      {BAR.map(([icon, href, name]) => <a class="dock-item" href={'#' + href} aria-current={isAt(href) ? 'page' : undefined}><Icon n={icon} /><span>{name}</span></a>)}
      <button type="button" class="dock-item" ref={more} aria-expanded={open} aria-controls="dock-panel" aria-current={MORE.some(([, h]) => isAt(h)) ? 'true' : undefined} onClick={(e) => { byKey.current = e.detail === 0; setOpen(!open); }}><span class="dock-dots" aria-hidden="true"><i /><i /><i /></span><span>{open ? 'Close' : 'More'}</span></button>
    </div>
  </div></nav>;
}
export function TopNav() {
  return <nav class="topnav" aria-label="Sections">{[...BAR, ...MORE.slice(1)].map(([icon, href, name]) => <a href={'#' + href} aria-current={isAt(href) ? 'page' : undefined} aria-label={name} title={name}><Icon n={icon} size={20} /></a>)}</nav>;
}
