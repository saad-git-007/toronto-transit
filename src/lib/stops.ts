import type { StopLookup } from './match.ts';

export interface StopsFile { id: string[]; code: string[]; name: string[]; lat: number[]; lon: number[]; routes: string[]; wheelchair: number[] }
export interface Stop { id: string; code: string; name: string; lat: number; lon: number; routes: string[]; wheelchair: boolean }
export interface StopIndex extends StopLookup { get(id: string): Stop | undefined; around(lat: number, lon: number, metres: number, limit: number): (Stop & { metres: number })[]; all(): Stop[]; size: number }

export function metresBetween(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const k = Math.PI / 180, x = (bLon - aLon) * k * Math.cos(((aLat + bLat) / 2) * k), y = (bLat - aLat) * k;
  return Math.hypot(x, y) * 6371000;
}

export function stopIndex(f: StopsFile): StopIndex {
  const byId = new Map(f.id.map((id, i) => [id, i]));
  const make = (i: number): Stop => ({ id: f.id[i], code: f.code[i], name: f.name[i], lat: f.lat[i], lon: f.lon[i], routes: f.routes[i].split(' '), wheelchair: !!f.wheelchair[i] });
  const scan = (lat: number, lon: number, metres: number) => {
    const dLat = metres / 110540, dLon = metres / 80000, out: [number, number][] = [];
    for (let i = 0; i < f.id.length; i++) {
      if (Math.abs(f.lat[i] - lat) > dLat || Math.abs(f.lon[i] - lon) > dLon) continue;
      const m = metresBetween(lat, lon, f.lat[i], f.lon[i]);
      if (m <= metres) out.push([i, m]);
    }
    return out.sort((a, b) => a[1] - b[1]);
  };
  return {
    size: f.id.length,
    all: () => f.id.map((_, i) => make(i)),
    get: (id) => { const i = byId.get(id); return i === undefined ? undefined : make(i); },
    around: (lat, lon, metres, limit) => scan(lat, lon, metres).slice(0, limit).map(([i, m]) => ({ ...make(i), metres: m })),
    near: (lat, lon, metres, routeId) => scan(lat, lon, metres).filter(([i]) => f.routes[i].split(' ').includes(routeId)).map(([i]) => f.id[i]),
  };
}
