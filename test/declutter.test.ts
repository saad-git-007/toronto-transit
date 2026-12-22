import { describe, expect, it } from 'vitest';
import { covers, declutter, edge, type Placed, type Spot } from '../src/lib/declutter.ts';

const sizes = [{ w: 60, h: 50, arrow: 28 }, { w: 40, h: 26, arrow: 20 }, { w: 32, h: 21, arrow: 15 }, { w: 16, h: 16, arrow: 0 }], east = Math.PI / 2;
const at = (x: number, y = 0, o: Partial<Spot> = {}): Spot => ({ x, y, turn: east, rank: 0, from: 0, to: 3, sizes, ...o });
/** Pairs whose bodies cover each other, whatever the code under test thinks. */
const covering = (s: Spot[], p: Placed[]) => { let n = 0; for (let i = 0; i < s.length; i++) for (let j = 0; j < i; j++) { const a = s[i].sizes[p[i].size], b = s[j].sizes[p[j].size]; if (Math.abs(s[i].x + p[i].dx - s[j].x - p[j].dx) < (a.w + b.w) / 2 && Math.abs(s[i].y + p[i].dy - s[j].y - p[j].dy) < (a.h + b.h) / 2) n++; } return n; };
const run = (...s: Spot[]) => { const p = declutter(s); return { p, size: p.map((x) => x.size), covering: covering(s, p) }; };

describe('markers that would cover each other', () => {
  it('stay large and in place when there is room', () => { expect(declutter([at(0), at(200), at(0, 200)])).toEqual([0, 0, 0].map((size) => ({ size, dx: 0, dy: 0 }))); });
  it('shrink together, only as far as they must', () => { expect(run(at(0), at(75))).toMatchObject({ size: [1, 1], covering: 0 }); expect(run(at(0), at(57))).toMatchObject({ size: [2, 2], covering: 0 }); expect(run(at(0), at(22))).toMatchObject({ size: [3, 3], covering: 0 }); });
  it('leave the others alone', () => { expect(run(at(0), at(30), at(400)).size[2]).toBe(0); });
  it('make room for the arrow too', () => { expect(run(at(0), at(70)).size).not.toEqual([0, 0]); expect(run(at(0, 0, { turn: null }), at(70, 0, { turn: null })).size).toEqual([0, 0]); });
  it('give way to the bus you are waiting for', () => { expect(run(at(0, 0, { rank: 2, to: 1 }), at(-50, 0, { turn: null }))).toMatchObject({ size: [0, 2], covering: 0 }); });
  it('never take the time away from the bus you are waiting for', () => { expect(run(at(0, 0, { rank: 2, to: 1 }), at(4)).size).toEqual([1, 3]); });
  it('keep one size along an evenly spaced row', () => { expect(new Set(run(...Array.from({ length: 12 }, (_, i) => at(i * 24, i * 3))).size)).toEqual(new Set([3])); });
  it('step aside when they stand at one spot, but never far', () => {
    for (const n of [2, 3, 4]) { const r = run(...Array.from({ length: n }, () => at(100, 100))); expect(r.size.every((x) => x === 3)).toBe(true); expect(r.covering).toBe(0); }
    for (const p of run(...Array.from({ length: 9 }, () => at(5, 5))).p) expect(Math.max(Math.abs(p.dx), Math.abs(p.dy))).toBeLessThanOrEqual(12);
  });
  it('come out from behind the bus you are waiting for', () => { for (const [x, y] of [[8, 14], [-22, 2], [3, -9]]) { const r = run(at(0, 0, { rank: 2, to: 1 }), at(x, y)); expect(r.covering).toBe(0); expect(r.p[0]).toMatchObject({ dx: 0, dy: 0 }); expect(Math.max(Math.abs(r.p[1].dx), Math.abs(r.p[1].dy))).toBeLessThanOrEqual(24); } });
  it('finish quickly with a whole route on screen', () => { let k = 7; const r = () => (k = (k * 16807) % 2147483647) / 2147483647, l = Array.from({ length: 80 }, () => at(r() * 380, r() * 400, { turn: r() * 6 })), t = performance.now(); declutter(l); expect(performance.now() - t).toBeLessThan(60); });
});
it('knows how near the edge is', () => { expect(edge(60, 20, east)).toBeCloseTo(30); expect(edge(60, 20, 0)).toBeCloseTo(10); });
it('knows which signs a marker lies over, its arrow included', () => { const s = at(0), p = declutter([s])[0]; expect([20, 46, 90].map((x) => covers(s, p, x, 0, 10))).toEqual([true, true, false]); expect(covers(s, p, -46, 0, 10)).toBe(false); });
