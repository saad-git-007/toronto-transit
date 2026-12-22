// The phone dock: a pill of shortcuts at the top of the map that opens downward into a panel. Links work as plain links.
import { useEffect, useRef, useState } from 'preact/hooks';
import { page } from '../data.ts';
import { attachGlass } from './glass.ts';
import { Icon } from './icons.tsx';

const BAR = [['home', '/', 'Home'], ['near', '/near', 'Nearby'], ['route', '/routes', 'Routes'], ['alert', '/alerts', 'Alerts']] as const;
const MORE = [['search', '/plan', 'Plan a trip'], ['city', '/city', 'Change city'], ['pin', '/places', 'Saved places'], ['gear', '/settings', 'Settings and backup'], ['info', '/about', 'Data and credits']] as const;
const isAt = (href: string) => { const p = '/' + (page.value.parts[0] ?? ''); return p === href || (href === '/near' && p === '/stop') || (href === '/routes' && p === '/route'); };

/** The marker behind the current section. It glides to the next one, stretching a little on the way like a drop of water. */
function Pill({ at }: { at: number }) {
  const el = useRef<HTMLElement>(null), was = useRef(at);
  useEffect(() => {
    const from = was.current; if (at < 0 || at === from) return;
    was.current = at; if (from < 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const far = Math.min(Math.abs(at - from), 3); el.current!.animate([{ scale: '1 1' }, { scale: `${1 + far * 0.09} ${1 - far * 0.035}`, offset: 0.3 }, { scale: '1 1' }], { duration: 420, easing: 'ease-out' });
  }, [at]);
  return <i class={`pill${at < 0 ? ' is-off' : ''}`} style={{ '--at': at < 0 ? Math.max(was.current, 0) : at }} ref={el} aria-hidden="true" />;
}

export function Dock() {
  const [open, setOpen] = useState(false), root = useRef<HTMLElement>(null), more = useRef<HTMLButtonElement>(null), byKey = useRef(false), lens = useRef<HTMLCanvasElement>(null);
  useEffect(() => attachGlass(lens.current!, 'dock'), []);
  useEffect(() => { setOpen(false); }, [page.value]);
  useEffect(() => {
    if (!open) return;
    if (byKey.current) root.current!.querySelector<HTMLElement>('.dock-row')?.focus({ preventScroll: true });
    const away = (e: Event) => { if (!root.current!.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); requestAnimationFrame(() => more.current?.focus({ preventScroll: true })); } };
    document.addEventListener('pointerdown', away); document.addEventListener('focusin', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return <nav class={`dock${open ? ' is-open' : ''}`} aria-label="Sections" style={{ '--n': MORE.length }} ref={root}><div class="dock-shell"><canvas class="lens dock-lens" ref={lens} aria-hidden="true" />
    <div class="dock-bar">
      <Pill at={BAR.some(([, h]) => isAt(h)) ? BAR.findIndex(([, h]) => isAt(h)) : MORE.some(([, h]) => isAt(h)) ? BAR.length : -1} />
      {BAR.map(([icon, href, name]) => <a class="dock-item" href={'#' + href} aria-current={isAt(href) ? 'page' : undefined}><Icon n={icon} /><span>{name}</span></a>)}
      <button type="button" class="dock-item" ref={more} aria-expanded={open} aria-controls="dock-panel" aria-current={MORE.some(([, h]) => isAt(h)) ? 'true' : undefined} onClick={(e) => { byKey.current = e.detail === 0; setOpen(!open); }}><span class="dock-dots" aria-hidden="true"><i /><i /><i /><b /><b /></span><span>{open ? 'Close' : 'More'}</span></button>
    </div>
    <div class="dock-panel" id="dock-panel" inert={!open}>{MORE.map(([icon, href, name], i) => <a class="dock-row" style={{ '--i': i }} href={'#' + href} aria-current={isAt(href) ? 'page' : undefined} onClick={() => setOpen(false)}><Icon n={icon} size={20} />{name}</a>)}</div>
  </div></nav>;
}
export function TopNav() {
  const all = [...BAR, ...MORE.slice(1)];
  return <nav class="topnav" aria-label="Sections"><Pill at={all.findIndex(([, h]) => isAt(h))} />{all.map(([icon, href, name]) => <a href={'#' + href} aria-current={isAt(href) ? 'page' : undefined} aria-label={name} title={name}><Icon n={icon} size={20} /></a>)}</nav>;
}
