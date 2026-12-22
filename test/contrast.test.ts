// Text must stay readable on glass whatever map is behind it, at the brightest and darkest point of every layer.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/styles.css', 'utf8');
const block = (sel: string) => { const i = css.indexOf(sel + ' {'), body = css.slice(i, css.indexOf('\n}', i)); return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*((?:[^;()]|\((?:[^()]|\([^()]*\))*\))+);/g)].map((m) => [m[1], m[2].trim()])); };
type C = [number, number, number, number];
const parse = (s: string): C => { if (s[0] === '#') { const h = s.length === 4 ? [...s.slice(1)].map((c) => c + c).join('') : s.slice(1); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).concat(1) as C; } const [r, g, b, a = 1] = s.match(/[\d.]+/g)!.map(Number); return [r / 255, g / 255, b / 255, a]; };
const over = (t: C, b: C): C => [0, 1, 2].map((i) => t[i] * t[3] + b[i] * (1 - t[3])).concat(1) as C;
const lum = (c: C) => { const [r, g, b] = c.map((u) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: C, b: C) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const colours = (s: string) => s.match(/rgba?\([^)]*\)|#[0-9a-f]{3,6}/g)!;

const light = block(':root'), dark = { ...light, ...block("html[data-theme='dark']") };
// What the frosting can average the map to, measured on nine tilted views of the 3D map from zoom 11 to 16: the lightest
// ground, the lake, tower walls or the brightest streets, and a vehicle marker right behind the text
const THEMES: [string, Record<string, string>, string[]][] = [['light', light, ['#f8f4f0', '#9ebdff', '#8a8884', '#6488e0']], ['dark', dark, ['#0f182a', '#6e7b6f', '#797570', '#4e76d1']]];

describe.each(THEMES)('%s theme', (_, v, maps) => {
  const [bloomA, , bloomB] = v['--glass'].match(/rgba\([^)]*\)|transparent/g)!, base = colours(v['--glass']).slice(2), sheen = colours(v['--sheen'])[0];
  const grounds = maps.flatMap((m) => base.flatMap((g) => [[], [bloomA], [bloomB]].map((x) => [g, ...x].reduce((b, l) => over(parse(l), b), parse(m)))));
  const on: Record<string, string[]> = { sheet: [], card: ['--card', 'sheen'], 'raised card': ['--card-hi', 'sheen'], well: ['--well'], live: ['--card-hi', 'sheen', '--live-soft'], warning: ['--card-hi', 'sheen', '--warn-soft'], 'warning on sheet': ['--warn-soft'], bad: ['--card', '--bad-soft'] };
  const inks: Record<string, string[]> = { live: ['--live'], warning: ['--warn'], 'warning on sheet': ['--warn', '--text'], bad: ['--bad'], well: ['--text', '--muted'] };
  it.each(Object.keys(on))('text on %s reads at 4.5:1 or better', (k) => {
    for (const g of grounds) { const bg = on[k].reduce((b, l) => over(parse(l === 'sheen' ? sheen : v[l]), b), g); for (const ink of inks[k] ?? ['--text', '--muted', '--accent']) expect(ratio(parse(v[ink]), bg), `${ink} on ${k}`).toBeGreaterThanOrEqual(4.5); }
  });
  it('buttons, badges and the dock read at 4.5:1 or better', () => {
    for (const f of colours(v['--face'])) expect(ratio(parse(v['--on-face']), parse(f)), 'button ' + f).toBeGreaterThanOrEqual(4.5);
    // Closed, the dock lies over the map alone
    for (const m of maps) for (const f of colours(v['--dock-clear'])) for (const top of [[], ['--card-hi']]) for (const ink of ['--dock-ink', '--accent']) expect(ratio(parse(v[ink]), [f, ...top.map((t) => v[t])].reduce((b, l) => over(parse(l), b), parse(m))), `${ink} on clear dock over ${m}`).toBeGreaterThanOrEqual(4.5);
    // Open, it covers the panel, so anything can pass under it: a blue button, a red badge, a card, or rows of text
    const under = [...colours(v['--face']), v['--badge'], v['--glass-solid']].map(parse).concat([over([...parse(v['--text']).slice(0, 3), 0.4] as C, parse(v['--glass-solid']))]);
    for (const u of under) for (const f of colours(v['--dock'])) for (const top of [[], ['--card']]) for (const ink of ['--dock-ink', '--accent']) expect(ratio(parse(v[ink]), [f, ...top.map((t) => v[t])].reduce((b, l) => over(parse(l), b), u)), `${ink} on dock ${f}`).toBeGreaterThanOrEqual(4.5);
    expect(ratio(parse(v['--badge-ink']), parse(v['--badge']))).toBeGreaterThanOrEqual(4.5);
  });
  it('buttons and fields have an edge of 3:1 or better against the glass or card around them', () => {
    for (const g of grounds) for (const around of [[], ['--card']]) { const out = around.reduce((b, l) => over(parse(v[l]), b), g); for (const fill of ['--card-hi', '--well']) expect(ratio(over(parse(v['--ctl-line']), over(parse(v[fill]), out)), out), `${fill} on ${around[0] ?? 'sheet'}`).toBeGreaterThanOrEqual(3); }
  });
  it('a disabled button can still be read', () => { for (const g of grounds) for (const around of [[], ['--card']]) expect(ratio(parse(v['--muted']), [...around, '--well'].reduce((b, l) => over(parse(v[l]), b), g))).toBeGreaterThanOrEqual(4.5); });
  it('an old position is greyed, never too faint to read, and its time stays readable', () => { expect(ratio(parse('#ffffff'), parse('#5b6678'))).toBeGreaterThanOrEqual(4.5); expect(ratio(parse('#10131a'), parse('#ffffff'))).toBeGreaterThanOrEqual(4.5); });
  it('vehicles stand out from the map by their white outline or their own colour', () => { for (const m of maps) expect(Math.max(ratio(parse('#ffffff'), parse(m)), ratio(parse(v['--badge']), parse(m))), m).toBeGreaterThanOrEqual(3); });
});
it('no colour depends on a deleted theme', () => { expect(css).not.toMatch(/data-look/); });

// The map puts a marker in its place with `transform`. The separate scale, rotate and translate properties apply on top of
// that and move the whole marker across the map, so they may only be used on what is inside it
it('no style shifts a map marker away from its place', () => {
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel, body]) => sel.split(',').some((q) => /(^|[\s>])\.(veh|me)(-(?!body|arrow|logo|eta|tag)[a-z]+)?(:[a-z-]+)*$/.test(q.trim())) && /(^|[;\s])(scale|rotate|translate|transform)\s*:/.test(body));
  expect(rules.map(([, sel]) => sel.trim())).toEqual([]);
});
