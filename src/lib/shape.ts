import { decodeLine } from './planner.ts';
import { metresBetween } from './stops.ts';
import type { RouteFile } from './schedule.ts';

export interface Shape { line: [number, number][]; at: number[]; length: number }
const cache = new WeakMap<RouteFile, Map<number, Shape>>();

export function makeShape(line: [number, number][]): Shape {
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1] + metresBetween(line[i - 1][1], line[i - 1][0], line[i][1], line[i][0]));
  return { line, at, length: at[at.length - 1] || 0 };
}
export function shapeOf(file: RouteFile, g: number): Shape {
  let m = cache.get(file); if (!m) cache.set(file, (m = new Map()));
  let s = m.get(g); if (!s) m.set(g, (s = makeShape(decodeLine(file.shapes[g] || '', 5))));
  return s;
}

export function pointAt(s: Shape, d: number): [number, number] {
  if (!s.line.length) return [0, 0];
  d = Math.max(0, Math.min(s.length, d));
  let lo = 0, hi = s.at.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s.at[m] <= d) lo = m; else hi = m; }
  const span = s.at[hi] - s.at[lo], t = span ? (d - s.at[lo]) / span : 0, a = s.line[lo], b = s.line[hi];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Nearest place on the line: metres along it, and metres away from it. `near` prefers a part of a line that crosses itself. */
export function project(s: Shape, lat: number, lon: number, near?: number): { along: number; off: number } {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  let best = { along: 0, off: Infinity }, score = Infinity;
  for (let i = 1; i < s.line.length; i++) {
    const ax = (s.line[i - 1][0] - lon) * kx, ay = (s.line[i - 1][1] - lat) * ky, dx = (s.line[i][0] - lon) * kx - ax, dy = (s.line[i][1] - lat) * ky - ay;
    const len = dx * dx + dy * dy, t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy), along = s.at[i - 1] + t * (s.at[i] - s.at[i - 1]);
    const sc = off + (near === undefined ? 0 : Math.abs(along - near) * 0.05);
    if (sc < score) { score = sc; best = { along, off }; }
  }
  return best;
}

export function slice(s: Shape, from: number, to: number): [number, number][] {
  if (to < from) [from, to] = [to, from];
  return [pointAt(s, from), ...s.line.filter((_, i) => s.at[i] > from && s.at[i] < to), pointAt(s, to)];
}
