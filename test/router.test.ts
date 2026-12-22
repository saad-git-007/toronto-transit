import { describe, expect, it } from 'vitest';
import { buildNet, route, search, type Net, type NetFile } from '../src/lib/router.ts';
import type { Meta } from '../src/lib/schedule.ts';
import { serviceDayStart, setZone } from '../src/lib/time.ts';

setZone('America/Toronto');
const H = 3600, M = 60, day = serviceDayStart('20261222'); // a Tuesday
const meta: Meta = { region: 't', feeds: {}, builtAt: '', calendar: [{ id: 'wk', days: [1, 1, 1, 1, 1, 0, 0], start: '20261201', end: '20270131' }, { id: 'sa', days: [0, 0, 0, 0, 0, 1, 0], start: '20261201', end: '20270131' }], exceptions: [{ id: 'wk', date: '20261225', add: false }, { id: 'sa', date: '20261225', add: true }] };

/** Stops by place in metres east and north of a corner; lines by their stops, minutes between them and first starts in minutes. */
type Line = { id: string; at: string[]; gaps: number[]; starts: number[]; service?: string; np?: number[]; nd?: number[] };
const LAT = 43.7, KY = 111195, KX = KY * Math.cos((LAT * Math.PI) / 180);
const place = (x: number, y: number, name = '') => ({ name, lat: LAT + y / KY, lon: -79.4 + x / KX });
function net(stops: Record<string, [number, number]>, lines: Line[]): Net {
  const ids = Object.keys(stops), services = ['wk', 'sa'], routes = [...new Set(lines.map((l) => l.id))];
  const file: NetFile = { services, routes, patterns: lines.map((l) => { const s = l.starts.map((x) => x * M); return { r: routes.indexOf(l.id), d: 0, s: l.at.map((a) => ids.indexOf(a)), g: [l.gaps.map((x) => x * M)], t: [[services.indexOf(l.service ?? 'wk'), 0, s[0], ...s.slice(1).map((v, i) => v - s[i])]], np: l.np, nd: l.nd }; }) };
  const p = ids.map((i) => place(...stops[i]));
  return buildNet(file, { id: ids, name: ids.map((i) => 'Stop ' + i), lat: p.map((x) => x.lat), lon: p.map((x) => x.lon) }, meta);
}
const rides = (n: Net, q: Parameters<typeof route>[1]) => route(n, q).map((i) => i.legs.filter((l) => !l.walk).map((l) => `${l.routeId} ${l.from.stopId}-${l.to.stopId} ${(l.start - day) / M}-${(l.end - day) / M}`).join(', ') || 'walk');
const every = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

describe('one line', () => {
  const n = net({ A: [0, 0], B: [3000, 0], C: [6000, 0], D: [9000, 0] }, [{ id: 'x', at: ['A', 'B', 'C', 'D'], gaps: [5, 5, 5], starts: [480, 500, 520, 540, 25 * 60] }]);
  const from = place(0, 100, 'home'), to = place(9000, -200, 'work');
  it('rides it, with the walks at both ends and the stops on the way', () => {
    const [i] = route(n, { from, to, time: day + 8 * H - 10 * M });
    expect(i).toMatchObject({ start: day + 480 * M - 100, end: day + 495 * M + 200, transfers: 0, walkSeconds: 300, walkMetres: 375 });
    expect(i.legs.map((l) => [l.walk, l.from.name, l.to.name, l.end - l.start])).toEqual([[true, 'home', 'Stop A', 100], [false, 'Stop A', 'Stop D', 900], [true, 'Stop D', 'work', 200]]);
    expect(i.legs[1].via.map((s) => [s.stopId, s.time - day])).toEqual([['B', 485 * M], ['C', 490 * M]]); expect(i.legs[0].line).toHaveLength(2);
  });
  it('shows the next departures too, soonest first', () => { expect(rides(n, { from, to, time: day + 8 * H - 10 * M })).toEqual(['x A-D 480-495', 'x A-D 500-515', 'x A-D 520-535']); });
  it('does not offer a vehicle that cannot be reached on foot in time', () => { expect(rides(n, { from, to, time: day + 480 * M - 99 })[0]).toBe('x A-D 500-515'); expect(rides(n, { from, to, time: day + 480 * M - 100 })[0]).toBe('x A-D 480-495'); });
  it('arrives by a time, leaving as late as possible', () => {
    expect(rides(n, { from, to, time: day + 515 * M + 200, arriveBy: true })).toEqual(['x A-D 500-515', 'x A-D 480-495']);
    expect(rides(n, { from, to, time: day + 515 * M + 199, arriveBy: true })).toEqual(['x A-D 480-495']);
  });
  it('never runs a line backwards', () => { expect(rides(n, { from: to, to: from, time: day + 8 * H })).toEqual([]); });
  it('takes yesterday\'s trips after midnight, and only on days they run', () => {
    expect(rides(n, { from, to, time: day + 24.5 * H })).toEqual(['x A-D 1500-1515']);
    expect(rides(n, { from, to, time: day + 24 * H + 1515 * M + 200, arriveBy: true })[0]).toBe('x A-D 2940-2955');
    // Friday the 25th has the Saturday service, so the last weekday trip starts on the 24th and nothing follows for three days
    expect(rides(n, { from, to, time: day + 3 * 24 * H + 0.5 * H })).toEqual([`x A-D ${2 * 1440 + 1500}-${2 * 1440 + 1515}`]); expect(rides(n, { from, to, time: day + 3 * 24 * H + 8 * H })).toEqual([]);
  });
  it('looks on to the next morning when nothing runs any more', () => { expect(rides(n, { from, to, time: day + 10 * H })[0]).toBe('x A-D 1500-1515'); });
});

describe('walking', () => {
  const n = net({ A: [0, 0], B: [500, 0], C: [1500, 0] }, [{ id: 'x', at: ['A', 'B', 'C'], gaps: [2, 2], starts: every(480, 600, 10) }]);
  it('is offered for a short way, and a ride that saves nothing is not', () => { expect(rides(n, { from: place(0, 100), to: place(500, 100), time: day + 8 * H })).toEqual(['walk']); });
  it('is offered next to a ride that is quicker', () => { expect(rides(n, { from: place(0, 0), to: place(1500, 0), time: day + 8 * H - 5 * M }).slice(-1)).toEqual(['walk']); expect(rides(n, { from: place(0, 0), to: place(1500, 0), time: day + 8 * H - 5 * M })[0]).toBe('x A-C 480-484'); });
  it('is offered up to an hour and a half when nothing else goes, and never across town', () => { expect(rides(n, { from: place(0, 0), to: place(0, 5000), time: day + 8 * H })).toEqual(['walk']); expect(rides(n, { from: place(0, 0), to: place(0, 9000), time: day + 8 * H })).toEqual([]); });
  it('does not hide a slow bus on a way of more than half an hour', () => {
    const slow = net({ A: [0, 0], B: [3000, 0] }, [{ id: 's', at: ['A', 'B'], gaps: [10], starts: [530] }]); // 50 minutes to wait, 50 on foot
    expect(rides(slow, { from: place(0, 0), to: place(3000, 0), time: day + 8 * H })).toEqual(['s A-B 530-540', 'walk']);
    expect(rides(slow, { from: place(0, 0), to: place(3000, 0), time: day + 530 * M - 60 })).toEqual(['s A-B 530-540']); // the walk is no use then
  });
});

describe('changing', () => {
  // Two agencies whose stops at the terminal are 150 m apart and not linked in any file
  const stops = { A: [0, 0], T: [4000, 0], 'yrt.T': [4000, 150], 'yrt.Z': [9000, 150] } as Record<string, [number, number]>, first: Line = { id: '1', at: ['A', 'T'], gaps: [10], starts: [480, 490, 500] };
  const q = { from: place(0, 0), to: place(9000, 150), time: day + 475 * M };
  it('walks between agencies, with time to change', () => {
    const n = net(stops, [first, { id: 'yrt.20', at: ['yrt.T', 'yrt.Z'], gaps: [10], starts: [493.5, 510] }]), [i] = route(n, q);
    expect(rides(n, q)[0]).toBe('1 A-T 480-490, yrt.20 yrt.T-yrt.Z 493.5-503.5'); expect(i.transfers).toBe(1); expect(i.legs[1]).toMatchObject({ walk: true, end: day + 490 * M + 150 });
  });
  it('misses a connection that leaves less than the walk and a minute', () => { const n = net(stops, [first, { id: 'yrt.20', at: ['yrt.T', 'yrt.Z'], gaps: [10], starts: [493.4, 520] }]); expect(rides(n, q)[0]).toBe('1 A-T 500-510, yrt.20 yrt.T-yrt.Z 520-530'); });
  it('waits at home rather than at the terminal', () => { const n = net(stops, [first, { id: 'yrt.20', at: ['yrt.T', 'yrt.Z'], gaps: [10], starts: [520] }]); expect(rides(n, q)).toEqual(['1 A-T 500-510, yrt.20 yrt.T-yrt.Z 520-530']); expect(rides(n, { ...q, time: day + 531 * M, arriveBy: true })).toEqual(['1 A-T 500-510, yrt.20 yrt.T-yrt.Z 520-530']); });
  it('does not change between stops far apart', () => { expect(rides(net({ ...stops, 'yrt.T': [4000, 450] }, [first, { id: 'yrt.20', at: ['yrt.T', 'yrt.Z'], gaps: [10], starts: [500, 520] }]), q)).toEqual([]); });
  it('drops a trip with more changes that gains next to nothing, and keeps one that gains a lot', () => {
    const lines = (slow: number): Line[] => [{ id: 'direct', at: ['A', 'yrt.Z'], gaps: [slow], starts: [480] }, first, { id: 'yrt.20', at: ['yrt.T', 'yrt.Z'], gaps: [10], starts: [494] }];
    expect(rides(net(stops, lines(25)), q)).toEqual(['direct A-yrt.Z 480-505']); expect(rides(net(stops, lines(45)), q)).toHaveLength(2);
  });
  it('uses up to four vehicles', () => {
    const at = (k: number): Record<string, [number, number]> => Object.fromEntries(Array.from({ length: k + 1 }, (_, i) => ['S' + i, [i * 4000, 0]])), chain = (k: number): Line[] => Array.from({ length: k }, (_, i) => ({ id: 'r' + i, at: ['S' + i, 'S' + (i + 1)], gaps: [8], starts: every(480, 700, 10) }));
    expect(route(net(at(4), chain(4)), { from: place(0, 0), to: place(16000, 0), time: day + 8 * H })[0].transfers).toBe(3); expect(route(net(at(5), chain(5)), { from: place(0, 0), to: place(20000, 0), time: day + 8 * H })).toEqual([]);
  });
});

describe('rules of a stop', () => {
  const stops = { A: [0, 0], B: [3000, 0], C: [6000, 0] } as Record<string, [number, number]>, line = (o: Partial<Line>): Line[] => [{ id: 'x', at: ['A', 'B', 'C'], gaps: [5, 5], starts: [480], ...o }], time = day + 475 * M;
  it('honours no pick-up', () => { expect(rides(net(stops, line({ np: [1] })), { from: place(3000, 0), to: place(6000, 0), time })).toEqual(['walk']); expect(rides(net(stops, line({})), { from: place(3000, 0), to: place(6000, 0), time })).toEqual(['x B-C 485-490']); });
  it('honours no drop-off, both ways round', () => { for (const arriveBy of [false, true]) { const t = arriveBy ? day + 500 * M : time; expect(rides(net(stops, line({ nd: [1] })), { from: place(0, 0), to: place(3000, 0), time: t, arriveBy })).toEqual(['walk']); expect(rides(net(stops, line({})), { from: place(0, 0), to: place(3000, 0), time: t, arriveBy })).toEqual(['x A-B 480-485']); } });
});

describe('awkward lines', () => {
  it('rides a loop the short way, and past its start when that is the only way', () => {
    // A-B-C-D-A-B: B is served twice, and A can be both left from and arrived at
    const n = net({ A: [0, 0], B: [4000, 0], C: [4000, 4000], D: [0, 4000] }, [{ id: 'o', at: ['A', 'B', 'C', 'D', 'A', 'B'], gaps: [5, 5, 5, 5, 5], starts: [480] }]), go = (a: [number, number], b: [number, number]) => rides(n, { from: place(...a), to: place(...b), time: day + 470 * M });
    expect(go([0, 0], [4000, 0])[0]).toBe('o A-B 480-485'); expect(go([4000, 4000], [4000, 0])[0]).toBe('o C-B 490-505'); expect(go([0, 4000], [0, 0])[0]).toBe('o D-A 495-500');
  });
  it('takes the express that overtakes', () => {
    const stops = { A: [0, 0], B: [5000, 0], C: [12000, 0] } as Record<string, [number, number]>, n = net(stops, [{ id: 'x', at: ['A', 'B', 'C'], gaps: [10, 20], starts: [480] }, { id: 'x', at: ['A', 'B', 'C'], gaps: [5, 5], starts: [485] }]);
    // One pattern with two timing profiles, as in the real file
    n.count = 1; const file: NetFile = { services: ['wk', 'sa'], routes: ['x'], patterns: [{ r: 0, d: 0, s: [0, 1, 2], g: [[600, 1200], [300, 300]], t: [[0, 0, 480 * M], [0, 1, 485 * M]] }] }, m = buildNet(file, n.stops, meta);
    const q = { from: place(0, 0), to: place(12000, 0), time: day + 470 * M }; expect(rides(m, q)[0]).toBe('x A-C 485-495'); expect(rides(m, { ...q, time: day + 500 * M, arriveBy: true })[0]).toBe('x A-C 485-495');
  });
  it('gets off where the walk is shorter', () => { const n = net({ A: [0, 0], B: [5000, 0], C: [5600, 0] }, [{ id: 'x', at: ['A', 'B', 'C'], gaps: [10, 2], starts: [480] }]); expect(rides(n, { from: place(0, 0), to: place(5550, 0), time: day + 470 * M })).toEqual(['x A-C 480-492']); });
});

describe('choices', () => {
  it('keeps what is best in different ways: soonest, and least on foot', () => {
    const n = net({ A: [0, 1000], B: [10000, 1000], C: [0, 20], D: [10000, 20] }, [{ id: 'fast', at: ['A', 'B'], gaps: [10], starts: every(480, 600, 5) }, { id: 'near', at: ['C', 'D'], gaps: [50], starts: every(480, 600, 5) }]), list = route(n, { from: place(0, 0), to: place(10000, 0), time: day + 460 * M });
    expect(new Set(list.map((i) => i.legs.find((l) => !l.walk)!.routeId))).toEqual(new Set(['fast', 'near'])); expect(list[0].legs[1].routeId).toBe('fast');
  });
  it('does not fill the list with one frequent line', () => { expect(route(net({ A: [0, 0], B: [5000, 0] }, [{ id: 'x', at: ['A', 'B'], gaps: [10], starts: every(400, 700, 2) }]), { from: place(0, 0), to: place(5000, 0), time: day + 8 * H })).toHaveLength(3); });
  it('answers for places without a stop in reach, and for an empty network', () => { const n = net({ A: [0, 0], B: [5000, 0] }, [{ id: 'x', at: ['A', 'B'], gaps: [10], starts: [480] }]); expect(route(n, { from: place(0, 40000), to: place(5000, 0), time: day })).toEqual([]); expect(route(net({}, []), { from: place(0, 0), to: place(9000, 0), time: day })).toEqual([]); });
});

describe('against a plain search', () => {
  // A random town, checked with a search that knows nothing of rounds, lines or pruning: every trip, second by second
  let seed = 11; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const spots: Record<string, [number, number]> = {}; for (let i = 0; i < 60; i++) spots['S' + i] = [rnd(6500), rnd(6500)];
  const lines: Line[] = Array.from({ length: 24 }, (_, k) => { const at = Array.from({ length: 4 + rnd(6) }, () => 'S' + rnd(60)).filter((s, i, a) => s !== a[i - 1]); return { id: 'L' + k, at, gaps: at.slice(1).map(() => 2 + rnd(9)), starts: every(400 + rnd(20), 800, 7 + rnd(25)), np: rnd(3) ? undefined : [1], nd: rnd(3) ? undefined : [2] }; });
  const n = net(spots, lines), X = Object.values(spots), ids = Object.keys(spots), dist = (a: [number, number], b: [number, number]) => Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]));
  function plain(a: [number, number], b: [number, number], t0: number): number {
    const cons = lines.flatMap((l, k) => l.starts.flatMap((s, j) => { let t = s * M; return l.gaps.map((g, i) => { const c = { trip: `${k}/${j}`, i, dep: t, arr: t + g * M, a: ids.indexOf(l.at[i]), b: ids.indexOf(l.at[i + 1]), up: !l.np?.includes(i), down: !l.nd?.includes(i + 1) }; t = c.arr; return c; }); })).sort((x, y) => x.dep - y.dep || x.i - y.i);
    const ready = Array.from({ length: 5 }, () => X.map(() => Infinity)), on = new Map<string, Set<number>>(); let best = Infinity;
    X.forEach((x, s) => { const d = dist(a, x); if (d <= 1200) ready[0][s] = t0 + d; });
    for (const c of cons) { const f = on.get(c.trip) ?? new Set<number>(); on.set(c.trip, f); if (c.up) for (let k = 1; k <= 4; k++) if (ready[k - 1][c.a] <= c.dep) f.add(k); if (!c.down) continue; for (const k of f) { const d = dist(X[c.b], b); if (d <= 1200) best = Math.min(best, c.arr + d); X.forEach((x, s) => { const w = dist(X[c.b], x); if (w <= 400) ready[k][s] = Math.min(ready[k][s], c.arr + w + 60); }); } }
    return best;
  }
  it('finds the same earliest arrival for 60 random trips, and never leaves later than possible', () => {
    let found = 0;
    for (let i = 0; i < 60; i++) {
      const a: [number, number] = [rnd(6500), rnd(6500)], b: [number, number] = [rnd(6500), rnd(6500)], t0 = (420 + rnd(200)) * M, q = { from: place(...a), to: place(...b) }, want = plain(a, b, t0), got = search(n, { ...q, time: day + t0 });
      if (want > t0 + 5 * H) continue;
      found++; expect(Math.abs(t0 + got.first - want), `trip ${i}`).toBeLessThanOrEqual(3); // metres are rounded once here and once there
      const last = search(n, { ...q, time: day + want + 5, arriveBy: true }).trips, leave = Math.max(...last.filter((t) => t.end <= 0).map((t) => want + 5 + t.start)); expect(leave).toBeGreaterThanOrEqual(t0 - 5); expect(plain(a, b, leave + 65)).toBeGreaterThan(want + 5);
    }
    expect(found).toBeGreaterThan(20);
  });
});
