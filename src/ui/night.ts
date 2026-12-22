// Liberty is a daytime style, and OpenFreeMap's dark styles have no 3D buildings. This recolours Liberty for the night:
// every layer, label and building stays, and only its colours change. Hues lean to blue and keep a trace of their own.
import type { StyleSpecification } from 'maplibre-gl';

type Hsla = [number, number, number, number];
export function readColour(s: string): Hsla | null {
  const n = (s.match(/-?[\d.]+/g) ?? []).map(Number);
  if (/^hsla?\(/.test(s)) return [n[0], n[1], n[2], n[3] ?? 1];
  let r: number, g: number, b: number, a = 1;
  if (/^#([\da-f]{3}|[\da-f]{6})$/i.test(s)) { const h = s.length === 4 ? [...s.slice(1)].map((c) => c + c).join('') : s.slice(1); [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); }
  else if (/^rgba?\(/.test(s)) { [r, g, b] = n.slice(0, 3).map((u) => u / 255); a = n[3] ?? 1; }
  else return null;
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), l = (hi + lo) / 2, d = hi - lo;
  if (!d) return [0, 0, l * 100, a];
  const h = hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, (d / (1 - Math.abs(2 * l - 1))) * 100, l * 100, a];
}
const show = (h: number, s: number, l: number, a: number) => `hsla(${Math.round(h)},${Math.round(s)}%,${Math.round(l * 10) / 10}%,${a})`;

/** `kind` says how the colour is used, because a white road and a white label must not end up the same. */
export function nightColour(colour: string, kind: 'land' | 'water' | 'road' | 'casing' | 'building' | 'text' | 'halo'): string {
  const c = readColour(colour); if (!c) return colour;
  const [h, s, l, a] = c, tinted = s > 25 && l < 92;
  switch (kind) {
    case 'water': return show(218, 48, 11, a);
    case 'building': return show(221, 24, 34, a);
    case 'casing': return show(222, 30, 13, a);
    case 'road': return tinted ? show(h, Math.min(s, 34), 28, a) : show(221, 20, 25 + l * 0.08, a);
    case 'text': return tinted ? show(h, Math.min(s, 55), 85, a) : show(219, 30, 88 - l * 0.12, a);
    case 'halo': return show(222, 36, 10, Math.max(a, 0.85));
    // Parks and fields are yellow-green by day, which turns olive when darkened, so they move to a cooler green
    default: return tinted ? show(h > 45 && h < 170 ? 155 : h, Math.min(s, 20), 20, a) : show(222, 26, 18 + (100 - l) * 0.08, a);
  }
}
export function nightStyle(style: StyleSpecification): StyleSpecification {
  const walk = (v: unknown, kind: Parameters<typeof nightColour>[1]): unknown => typeof v === 'string' ? nightColour(v, kind) : Array.isArray(v) ? v.map((x) => walk(x, kind)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, kind)])) : v;
  return { ...style, layers: style.layers.map((layer) => {
    const water = /water/.test(layer.id) && layer.type !== 'symbol', paint: Record<string, unknown> = {};
    for (const [k, v] of Object.entries((layer as { paint?: object }).paint ?? {})) {
      const kind = k.endsWith('halo-color') ? 'halo' : k === 'text-color' ? 'text' : layer.type === 'fill-extrusion' || /building/.test(layer.id) ? 'building' : water ? 'water' : layer.type === 'line' ? (/casing/.test(layer.id) ? 'casing' : 'road') : 'land';
      paint[k] = k.endsWith('color') ? walk(v, kind) : v;
    }
    // Pictures cannot be recoloured, so shaded relief and patterns step back instead
    if (layer.type === 'raster') paint['raster-opacity'] = 0.08; else if ('fill-pattern' in paint) paint['fill-opacity'] = 0.15; else if (layer.type === 'symbol' && layer.layout?.['icon-image']) paint['icon-opacity'] = 0.75;
    // Highway shields are white pictures. At night only their number stays, in light text
    if (/shield/.test(layer.id)) Object.assign(paint, { 'icon-opacity': 0, 'text-color': 'hsl(219,30%,80%)', 'text-halo-color': 'hsl(222,36%,10%)', 'text-halo-width': 1.4 });
    return { ...layer, paint } as typeof layer;
  }) };
}
