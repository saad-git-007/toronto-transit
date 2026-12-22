import { describe, expect, it } from 'vitest';
import { nightColour, nightStyle, readColour } from '../src/ui/night.ts';
const lum = (s: string) => { const [h, sat, l] = readColour(s)!, a = (sat / 100) * Math.min(l / 100, 1 - l / 100), f = (n: number) => { const k = (n + h / 30) % 12, u = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(0) + 0.7152 * f(8) + 0.0722 * f(4); };
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('night version of the map', () => {
  it('reads every colour format Liberty uses', () => { expect(readColour('#fff')).toEqual([0, 0, 100, 1]); expect(readColour('#ff0000')).toEqual([0, 100, 50, 1]); expect(readColour('rgba(0,0,255,0.5)')).toEqual([240, 100, 50, 0.5]); expect(readColour('hsl(35,8%,85%)')).toEqual([35, 8, 85, 1]); expect(readColour('viewport')).toBeNull(); });
  it('keeps street and place names readable on land, roads, water and buildings', () => { for (const t of ['#333', '#000', '#765', '#495e91', '#2b5c2b']) for (const [g, k] of [['#f8f4f0', 'land'], ['#fff', 'road'], ['#fea', 'road'], ['rgb(158,189,255)', 'water'], ['hsl(35,8%,85%)', 'building']] as const) expect(ratio(nightColour(t, 'text'), nightColour(g, k)), `${t} on ${k}`).toBeGreaterThanOrEqual(4.5); });
  it('shows highway numbers without their white shields', () => {
    const out = nightStyle({ version: 8, sources: {}, layers: [{ id: 'highway-shield-non-us', type: 'symbol', source: 'x', layout: { 'icon-image': 'road_3', 'text-field': '401' } }] } as any) as any;
    expect(out.layers[0].paint['icon-opacity']).toBe(0); expect(ratio(out.layers[0].paint['text-color'], out.layers[0].paint['text-halo-color'])).toBeGreaterThan(7);
  });
  it('keeps roads lighter than the land and leaves expressions, heights and layers alone', () => {
    expect(lum(nightColour('#fff', 'road'))).toBeGreaterThan(lum(nightColour('#f8f4f0', 'land')));
    const style = { version: 8, sources: {}, layers: [{ id: 'building-3d', type: 'fill-extrusion', source: 'x', minzoom: 14, paint: { 'fill-extrusion-height': ['get', 'render_height'], 'fill-extrusion-color': 'hsl(35,8%,85%)' } }, { id: 'road', type: 'line', source: 'x', paint: { 'line-color': ['interpolate', ['linear'], ['zoom'], 5, '#fff', 9, '#fea'], 'line-width': 3 } }] } as any, out = nightStyle(style) as any;
    expect(out.layers).toHaveLength(2); expect(out.layers[0].paint['fill-extrusion-height']).toEqual(['get', 'render_height']); expect(out.layers[0].minzoom).toBe(14); expect(out.layers[1].paint['line-color'].slice(0, 4)).toEqual(['interpolate', ['linear'], ['zoom'], 5]); expect(out.layers[1].paint['line-width']).toBe(3); expect(style.layers[0].paint['fill-extrusion-color']).toBe('hsl(35,8%,85%)');
  });
});
