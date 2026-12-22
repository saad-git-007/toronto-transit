import { describe, expect, it } from 'vitest';
import type { TripUpdate, Vehicle } from '../src/lib/gtfsrt.ts';
import { arrivalsAt, freshness, headsign, noLive, resolveCall, rideOf, stopsAway, vehicleName, type Live } from '../src/lib/live.ts';
import { missed, rank, retime, type Option } from '../src/lib/options.ts';
import { alertsFor } from '../src/lib/alerts.ts';
import { makeShape, pointAt, project } from '../src/lib/shape.ts';
import { mainPattern, placeTrain, routeView, wayNames, wayToStop } from '../src/lib/route.ts';
import { callsAt, type Meta, type RouteFile } from '../src/lib/schedule.ts';
import { serviceDayStart } from '../src/lib/time.ts';

const day = serviceDayStart('20261222'), H = 3600, now = day + 8 * H;
const meta: Meta = { region: 'gta', feeds: {}, builtAt: '', exceptions: [], calendar: [{ id: 'w', days: [1, 1, 1, 1, 1, 1, 1], start: '20261201', end: '20270102' }] };
// A straight line east, 4 stops about 800 m apart
const line = '_ogiG~vpcN??_}@??_}@??_}@';
const make = (id: string): RouteFile => ({ id, stops: ['A', 'B', 'C', 'D'], shapes: [line], patterns: [{ d: 0, h: `East - ${id} Test towards D Station`, g: 0, q: 1, s: [0, 1, 2, 3], x: [0, 800, 1600, 2400], n: 5 }], profiles: [[0, [300, 300, 300]]], trips: { w: [['t0', 8 * H - 600, 0], ['t1', 8 * H, 0], ['t2', 8 * H + 600, 0], ['t3', 8 * H + 1200, 0]] } });
const file = make('63');
const upd = (tripId: string, stops: [string, number, number][], o: Partial<TripUpdate> = {}): TripUpdate => ({ tripId, routeId: '63', relationship: 0, vehicleId: 'v' + tripId, timestamp: now - 20, stops: stops.map(([stopId, seq, time]) => ({ stopId, seq, time, skipped: false })), ...o });
const veh = (tripId: string, o: Partial<Vehicle> = {}): Vehicle => ({ id: 'v' + tripId, tripId, routeId: '63', relationship: 0, lat: 43.65, lon: -79.4, bearing: 90, speed: 8, timestamp: now - 20, stopId: '', seq: 0, status: 2, occupancy: 1, ...o });
const state = (trips: TripUpdate[], vehicles: Vehicle[] = [], o: Partial<Live> = {}): Live => ({ trips: new Map(trips.map((t) => [t.tripId, t])), byTrip: new Map(vehicles.filter((v) => v.tripId).map((v) => [v.tripId, v])), byId: new Map(vehicles.map((v) => [v.id, v])), at: { 'ttc/trips': now - 10, 'ttc/vehicles': now - 10, 'ttc/subway': now - 10 }, ...o });
const callB = (id: string) => callsAt(meta, file, ['B'], now - H, now + H).find((c) => c.tripId === id)!;

describe('what may be called live', () => {
  it('a fresh prediction for a vehicle on the trip', () => { expect(resolveCall(callB('t1'), file, state([upd('t1', [['B', 2, now + 400]])], [veh('t1')]), now)).toMatchObject({ live: true, state: 'running', time: now + 400, delay: 100 }); });
  it('says when the vehicle is still on another trip', () => { expect(resolveCall(callB('t2'), file, state([upd('t2', [['B', 2, now + 950]])]), now)).toMatchObject({ live: true, state: 'upcoming' }); });
  it('never an old feed', () => { expect(resolveCall(callB('t1'), file, state([upd('t1', [['B', 2, now + 400]])], [], { at: { 'ttc/trips': now - 200 } }), now)).toMatchObject({ live: false, state: 'scheduled', time: now + 300 }); });
  it('never an old report inside a fresh feed', () => { expect(resolveCall(callB('t1'), file, state([upd('t1', [['B', 2, now + 400]], { timestamp: now - 1700 })]), now).live).toBe(false); });
  it('never a prediction that has passed', () => { expect(resolveCall(callB('t1'), file, state([upd('t1', [['B', 2, now - 60]])], [veh('t1')]), now)).toMatchObject({ live: false, state: 'passed' }); });
  it('nothing for another day\'s run of the same trip', () => { expect(resolveCall(callB('t1'), file, state([upd('t1', [['B', 2, now + 24 * H]])]), now)).toMatchObject({ live: false, state: 'scheduled' }); });
  it('knows a vehicle that has left the stop behind', () => { expect(resolveCall(callB('t1'), file, state([upd('t1', [['C', 3, now + 100]])], [veh('t1')]), now).state).toBe('passed'); });
  it('knows a CTrain that has left the station behind, though it sends no positions', () => {
    const red = make('cal.201'), call = callsAt(meta, red, ['B'], now - H, now + H).find((c) => c.tripId === 't1')!, is = (stops: [string, number, number][]) => resolveCall(call, red, state([upd('t1', stops, { routeId: 'cal.201', timestamp: 0 })], [], { at: { 'cal/trips': now - 10 } }), now).state;
    expect(is([['C', 3, now + 60]])).toBe('passed'); expect(is([['A', 1, now + 30]])).toBe('scheduled'); expect(is([['B', 2, now + 60]])).toBe('running');
    expect(is([['C', 3, now + 24 * H]])).toBe('scheduled'); // tomorrow's run of the same trip
  });
  it('marks cancelled trips', () => { expect(resolveCall(callB('t1'), file, state([upd('t1', [], { relationship: 3 })]), now).state).toBe('cancelled'); });
});

describe('the subway, whose trains carry the numbers of other trips', () => {
  const two = make('2'), at = (trips: TripUpdate[], board = ['B'], o: Partial<Live> = {}) => arrivalsAt(meta, [two], board, state(trips, [], o), now, 2400);
  const train = (id: string, stops: [string, number, number][]) => upd(id, stops, { routeId: '2', timestamp: 0 });
  // The timetable has trains at B 5 minutes after t0 to t3 leave: at -5, 5, 15 and 25 minutes
  it('shows every train the feed has there, whatever its number', () => { expect(at([train('t3', [['B', 2, now + 60]]), train('t0', [['A', 1, now + 200], ['B', 2, now + 500]])]).map((c) => [c.live, (c.time - now) / 60])).toEqual([[true, 1], [true, 500 / 60], [false, 15], [false, 25]]); });
  it('does not show a train twice, once live and once from the timetable', () => { expect(at([train('t3', [['B', 2, now + 290]])]).map((c) => c.live)).toEqual([true, false, false]); });
  it('falls back to the timetable with an old feed or none for this station', () => { for (const got of [at([train('t3', [['B', 2, now + 60]])], ['B'], { at: { 'ttc/subway': now - 300 } }), at([train('t3', [['C', 3, now + 60]])])]) { expect(got.length).toBe(3); expect(got.some((c) => c.live)).toBe(false); } });
  it('offers no train that ends there', () => { expect(at([train('t1', [['D', 4, now + 60]])], ['D'])).toEqual([]); });
  it('says when you get off, from the feed or from the running time', () => {
    const ride = (stops: [string, number, number][]) => arrivalsAt(meta, [two], ['B'], state([train('t3', stops)]), now, 600, ['D'])[0];
    expect(ride([['B', 2, now + 60], ['D', 4, now + 700]]).alightTime).toBe(now + 700); expect(ride([['B', 2, now + 60]]).alightTime).toBe(now + 660);
  });
});

describe('a bus that waits at a terminal', () => {
  const waits = (o: object = {}) => { const u = upd('t1', [['A', 1, now - 600], ['B', 2, now + 840]], o); u.stops[0].leaves = now + 540; return state([u], [veh('t1')]); }, call = callsAt(meta, file, ['A'], now - H, now + H).find((c) => c.tripId === 't1')!;
  it('is there until it leaves, and is shown with that time', () => { expect(resolveCall(call, file, waits(), now)).toMatchObject({ live: true, state: 'running', time: now + 540, delay: 540 }); });
  it('is no stops away', () => { const l = waits(); expect(stopsAway(resolveCall(call, file, l, now), l)).toBe(0); });
});

describe('a bus more than 45 minutes late', () => {
  const later = now + 50 * 60, l = { ...state([upd('t1', [['B', 2, later + 120]], { timestamp: later - 20 })]), at: { 'ttc/trips': later - 10, 'ttc/vehicles': later - 10 } }, is = (live: Live, to?: string[]) => arrivalsAt(meta, [file], ['B'], live, later, 1200, to).filter((c) => c.call.tripId === 't1');
  it('still shows, once, and can be ridden', () => { expect(is(l).map((c) => [c.live, c.time, c.delay])).toEqual([[true, later + 120, 47 * 60]]); expect(is(l, ['D'])[0].alightTime).toBe(later + 120 + 600); });
  it('is not made up when the feed says nothing of it', () => { expect(is({ ...l, trips: new Map() })).toEqual([]); });
});

describe('the train you are on', () => {
  const on = (trips: TripUpdate[], route = '2', v = 'v9') => rideOf(state(trips), route, 'a', v)?.tripId, t = (id: string, vehicleId: string, routeId = '2') => upd(id, [['B', 2, now + 60]], { routeId, vehicleId });
  it('is found again after the TTC gives it a new number', () => { expect(on([t('a', 'v9')])).toBe('a'); expect(on([t('b', 'v9')])).toBe('b'); });
  it('is not another train that took its old number', () => { expect(on([t('a', 'v8'), t('b', 'v9')])).toBe('b'); expect(on([t('a', 'v8')])).toBeUndefined(); });
  it('is not a train of another line with that number', () => { expect(on([t('b', 'v9', '1')])).toBeUndefined(); });
  it('goes by the trip on a bus, and on a train whose number was not known', () => { expect(on([t('b', 'v9', '63')], '63')).toBeUndefined(); expect(on([t('a', 'v7', '63')], '63')).toBe('a'); expect(on([t('a', 'v7')], '2', '')).toBe('a'); });
});

it('says when you get off at a stop where the bus then stands', () => {
  const f: RouteFile = { ...file, profiles: [[0, [300, 420, 300], [[2, 120]]]] }, at = (from: string, to?: string) => callsAt(meta, f, [from], now, now + 900, to ? [to] : undefined).find((c) => c.tripId === 't1')!;
  expect(at('A', 'C').alight!.time).toBe(now + 600); expect(at('C').time).toBe(now + 720);
});

describe('a loop that calls at one stop twice', () => {
  const loop: RouteFile = { ...make('63'), patterns: [{ d: 0, h: 'Loop', g: 0, q: 1, s: [0, 1, 2, 0], x: [0, 800, 1600, 2400], n: 5 }], stops: ['A', 'B', 'C'] };
  const start = callsAt(meta, loop, ['A'], now - H, now + H).find((c) => c.tripId === 't0')!;
  it('does not take the end of the trip for its start', () => {
    for (const seq of [4, 0]) { // with stop numbers and without
      const l = state([upd('t0', [['C', seq && 3, now + 60], ['A', seq, now + 360]])], [veh('t0')]);
      expect(resolveCall(start, loop, l, now).state).toBe('passed'); expect(arrivalsAt(meta, [loop], ['A'], l, now, 60).filter((c) => c.live)).toEqual([]);
    }
  });
  it('still knows the first call while the whole trip is ahead', () => { for (const seq of [1, 0]) expect(resolveCall(start, loop, state([upd('t0', [['A', seq, now + 30], ['B', seq && 2, now + 90], ['C', seq && 3, now + 150], ['A', seq && 4, now + 400]])], [veh('t0')]), now)).toMatchObject({ live: true, time: now + 30 }); });
});

describe('vehicle numbers', () => {
  it('are the painted ones, and never a long code', () => {
    const l = state([upd('t1', [], { vehicleLabel: '2309' })], [veh('t0', { label: '1037' })]);
    expect(vehicleName('vt0', l)).toBe('1037'); expect(vehicleName('burlington.0f1e2d3c-aaaa-bbbb', l, 't1')).toBe('2309'); expect(vehicleName('burlington.0f1e2d3c-aaaa-bbbb', l)).toBe(''); expect(vehicleName('', l)).toBe(''); expect(vehicleName('yrt.1234', l)).toBe('1234');
  });
});

describe('stops away', () => {
  const callC = callsAt(meta, file, ['C'], now - H, now + H).find((c) => c.tripId === 't0')!, away = (stops: [string, number, number][], v: Partial<Vehicle> = {}) => { const l = state([upd('t0', stops)], [veh('t0', v)]); return stopsAway(resolveCall(callC, file, l, now), l); };
  it('counts the stops still ahead of the bus', () => { expect(away([['A', 1, now - 200], ['B', 2, now + 60], ['C', 3, now + 300]])).toBe(1); });
  it('works for agencies that number no stops', () => { expect(away([['A', 0, now + 10], ['B', 0, now + 60], ['C', 0, now + 300]])).toBe(2); });
  it('is not misled by a vehicle that counts stops its own way', () => { expect(away([['B', 2, now + 60], ['C', 3, now + 300]], { seq: 31 })).toBe(1); });
});

describe('arrivals', () => {
  it('keeps a late vehicle and drops passed and past scheduled ones', () => {
    const got = arrivalsAt(meta, [file], ['B'], state([upd('t0', [['B', 2, now + 60]]), upd('t1', [['B', 2, now - 90]])], [veh('t0'), veh('t1')]), now, 1500);
    expect(got.map((c) => [c.call.tripId, c.live])).toEqual([['t0', true], ['t2', false], ['t3', false]]);
  });
  it('adds trips that only the live feed knows', () => {
    const got = arrivalsAt(meta, [file], ['B'], state([upd('extra', [['B', 2, now + 120], ['C', 3, now + 300]], { relationship: 8 })]), now, 200);
    expect(got.map((c) => c.call.tripId)).toEqual(['extra']);
  });
  it('is all scheduled with no feed at all', () => { expect(arrivalsAt(meta, [file], ['B'], noLive(), now).every((c) => !c.live)).toBe(true); });
});

describe('route view', () => {
  const at = (id: string, lon: number, o: Partial<Vehicle> = {}) => veh(id, { lat: 43.65, lon, ...o });
  const s = makeShape([[-79.4, 43.65], [-79.39, 43.65], [-79.37, 43.65]]);
  const f: RouteFile = { ...file, shapes: ['_ogiG~jpcN?o}@?_|B'] };
  it('projects onto the line and back', () => { const p = project(s, 43.651, -79.38); expect(p.off).toBeCloseTo(110.5, 0); expect(pointAt(s, p.along)[0]).toBeCloseTo(-79.38, 4); });
  it('flags bunching only for moving vehicles away from the ends', () => {
    const view = (sp: number) => { const g: RouteFile = { ...f }; const l = state([], [at('t0', -79.385, { speed: sp }), at('t1', -79.387), at('t2', -79.396)]); return routeView(meta, { ...g, shapes: [enc([[43.65, -79.4], [43.65, -79.37]])] }, 0, l, now); };
    expect(view(8).placed.map((p) => p.bunched)).toEqual([true, true, false]);
    expect(view(0).placed.map((p) => p.bunched)).toEqual([false, false, false]);
    expect(view(8).gaps).toHaveLength(2); expect(view(8).headway).toBe(600);
  });
  it('works out the next stop from the position, not from the stop number in the vehicle feed', () => {
    const g: RouteFile = { ...f, shapes: [enc([[43.65, -79.4], [43.65, -79.37]])] }, l = state([], [at('t0', -79.396, { stopId: 'A' }), at('t1', -79.38, { stopId: '7767' })]), next = Object.fromEntries(routeView(meta, g, 0, l, now).placed.map((p) => [p.tripId, p.next]));
    expect(next.t0).toBe('B'); expect(next.t1).toBe('C');
  });
  it('shows the version of a route that covers the most ground, or one that serves the chosen stop', () => {
    const [p] = file.patterns, g: RouteFile = { ...file, stops: ['A', 'B', 'C', 'D', 'E', 'F'], patterns: [{ ...p, n: 9, s: [1, 2], x: [0, 800] }, { ...p, n: 5 }, { ...p, n: 1, s: [0, 4, 5], x: [0, 900, 1900] }] };
    expect(mainPattern(g, 0)).toBe(1); expect(mainPattern(g, 0, 'B')).toBe(1); expect(mainPattern(g, 0, 'E')).toBe(2);
    expect(mainPattern(g, 0, 'F')).toBe(1); // the end of the line, where nobody boards
    expect(mainPattern(g, 1)).toBe(-1);
  });
  it('draws the way from a vehicle to a stop, and nothing when that would be wrong', () => {
    const g: RouteFile = { ...f, shapes: [enc([[43.65, -79.4], [43.65, -79.37]])] }, c = { pattern: 0, index: 2, stopId: 'C', dir: 0 }, end = -79.4 + 0.03 * (1600 / 2400), way = wayToStop(g, c, { lat: 43.6501, lon: -79.396 });
    expect(way[0]).toEqual([-79.396, 43.6501]); expect(way[way.length - 1][0]).toBeCloseTo(end, 4); expect(way.every(([x], i) => !i || x >= way[i - 1][0] - 1e-6)).toBe(true);
    expect(wayToStop(g, c, { lat: 43.6501, lon: -79.396 }, { lat: 43.6501, lon: end + 0.0006 }).at(-1)![0]).toBeCloseTo(end + 0.0006, 5); // ends beside the stop itself
    expect(wayToStop(g, c, { lat: 43.65, lon: -79.372 })).toEqual([]); // already past the stop
    expect(wayToStop(g, c, { lat: 43.653, lon: -79.396 })).toEqual([]); // 330 m off its line, on a detour
    expect(wayToStop(g, { ...c, pattern: -1, index: 9 }, { lat: 43.65, lon: -79.396 }).length).toBeGreaterThan(1); // a trip only the live feed knows
    expect(wayToStop(g, { ...c, stopId: 'B' }, { lat: 43.65, lon: -79.396 })).toEqual([]); // the stop does not match the pattern
  });
  it('places a train between stations', () => {
    const g: RouteFile = { ...make('1'), shapes: [enc([[43.65, -79.4], [43.65, -79.37]])] };
    const p = placeTrain(g, upd('t1', [['B', 2, now + 150], ['C', 3, now + 450]], { routeId: '1' }), now)!;
    expect(p.next).toBe('B'); expect(p.lon).toBeCloseTo(-79.395, 3);
  });
});
function enc(pts: [number, number][]) { let out = '', a = 0, b = 0; const put = (v: number) => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); }; for (const [x, y] of pts) { const i = Math.round(x * 1e5), j = Math.round(y * 1e5); put(i - a); put(j - b); a = i; b = j; } return out; }

describe('options', () => {
  const stop = (stopId: string, time: number, name = stopId) => ({ name, stopId, lat: 0, lon: 0, time });
  const ride = (route: string, from: string, to: string, a: number, b: number) => ({ mode: 'BUS', walk: false, start: a, end: b, distance: 0, line: [], via: [], routeId: route, routeShort: route, headsign: '', direction: '', color: '', textColor: '', agency: 'TTC', tripFrom: null, tripTo: null, from: stop(from, a), to: stop(to, b) });
  const walk = (s: number, a: number) => ({ ...ride('', '', '', a, a + s), mode: 'WALK', walk: true });
  const it1 = { start: now, end: now + 1500, transfers: 0, walkSeconds: 300, walkMetres: 300, legs: [walk(300, now), ride('63', 'B', 'C', now + 300, now + 600)] };
  const ctx = (live: Live) => ({ meta, files: new Map([['63', file]]), live, alerts: [], now });
  it('knows the arrival of what is left of a trip that ends on foot', () => {
    const w = (a: number, b: number) => ({ ...ride('', '', '', a, b), mode: 'WALK', walk: true, routeId: '' }), whole = { start: now, end: now + 2000, transfers: 0, walkSeconds: 300, walkMetres: 0, legs: [w(now, now + 180), ride('63', 'B', 'C', now + 300, now + 600), w(now + 600, now + 720)] } as any;
    const o = retime(whole, ctx(state([])), now + 900, 2); expect(o.rides).toEqual([]); expect(o.arriveAt).toBe(now + 900 + 120);
  });
  it('sees when the last vehicle that fits has gone', () => {
    const one = { start: now + 300, end: now + 600, transfers: 0, walkSeconds: 0, walkMetres: 0, legs: [ride('63', 'B', 'C', now + 300, now + 600)] } as any;
    expect(missed(retime(one, ctx(state([])), now))).toBe(false); expect(missed(retime(one, ctx(state([])), now + 3000))).toBe(true);
    // Without the schedule nobody can tell, so the way stays open
    expect(missed(retime(one, { ...ctx(state([])), files: new Map() }, now + 3000))).toBe(false);
  });
  it('uses the first vehicle you can walk to', () => {
    const o = retime(it1, ctx(state([upd('t1', [['B', 2, now + 200]]), upd('t2', [['B', 2, now + 800], ['C', 3, now + 1000]])], [veh('t1'), veh('t2')])), now);
    expect(o.rides[0].chosen).toMatchObject({ call: { tripId: 't2' }, live: true }); expect(o.arriveAt).toBe(now + 1000); expect(o.leaveAt).toBe(now + 800 - 300 - 60);
  });
  it('flags a tight transfer', () => {
    const two = { ...it1, legs: [ride('63', 'A', 'B', now, now + 300), walk(60, now + 300), ride('63', 'C', 'D', now + 600, now + 900)] };
    const o = retime(two, ctx(state([upd('t1', [['A', 1, now + 5], ['B', 2, now + 480]])], [veh('t1')])), now);
    expect(o.rides[1].tight).toBe(true); expect(o.tight).toBe(o.rides[1]);
  });
  it('labels, de-duplicates and pins', () => {
    const o = (id: string, arriveAt: number, walkSeconds: number, transfers: number, waitOutside: number) => ({ id, arriveAt, walkSeconds, transfers, waitOutside, labels: [] } as unknown as Option);
    const r = rank([o('a', 100, 600, 1, 300), o('a', 90, 600, 1, 300), o('b', 400, 60, 1, 400), o('c', 500, 500, 0, 0), o('d', 600, 700, 2, 500), o('late', 99999, 0, 0, 0)], 'd');
    expect(r.map((x) => x.id)).toEqual(['d', 'a', 'b', 'c']); expect(r.map((x) => x.labels)).toEqual([[], ['Arrives first'], ['Least walking'], ['Least waiting outside', 'Fewest transfers']]);
  });
});

describe('small things', () => {
  it('splits headsigns', () => {
    expect(headsign('South - 63A Ossington towards Liberty Village')).toEqual({ heading: 'South', branch: '63A', towards: 'Liberty Village' });
    expect(headsign('Line 2 (Bloor-Danforth) towards Kipling Station').towards).toBe('Kipling Station');
  });
  it('fades with age but stays visible', () => { expect(freshness(10)).toBe(1); expect(freshness(150)).toBeCloseTo(0.5); expect(freshness(9999)).toBe(0.35); });
  it('keeps alerts to the rides they touch', () => {
    const a = (effect: number, entities: any[]) => ({ id: JSON.stringify(entities) + effect, periods: [], entities, routes: [], stops: [], trips: [], cause: 1, effect, header: '', description: '', url: '' });
    const list = [a(7, [{ route: '63', stop: 'Z', trip: '' }]), a(4, [{ route: '63', stop: 'Z', trip: '' }]), a(7, [{ route: '63', stop: '', trip: '' }]), a(9, [{ route: '', stop: 'B', trip: '' }]), a(4, [{ route: '29', stop: 'B', trip: '' }]), a(11, [{ route: '63', stop: '', trip: '' }])];
    expect(alertsFor(list, '63', ['B'], now)).toEqual([list[1], list[2], list[3]]);
  });
});

describe('names of the two directions', () => {
  const go = (h: [string, string], a: [number, number][], b: [number, number][], id = 'cal.23') => wayNames({ ...make(id), shapes: [enc(a), enc(b)], patterns: h.map((x, d) => ({ d, h: x, g: d, q: 1, s: [0, 1], x: [0, 2400], n: 1 })) }, [0, 1]);
  const up: [number, number][] = [[51, -114], [51.05, -114]], ring: [number, number][] = [[51, -114], [51.02, -114], [51.02, -113.97], [51, -113.97], [51, -114]];
  it('are the signs when those differ', () => { expect(go(['North Terminal', 'South Terminal'], up, [...up].reverse())).toEqual(['North Terminal', 'South Terminal']); });
  it('are the way it goes when both have one sign', () => { expect(go(['52 St E', '52 St E'], up, [...up].reverse())).toEqual(['Northbound', 'Southbound']); });
  it('say which way round a loop goes', () => { expect(go(['A - Bay Ridges', 'B - Bay Ridges'], ring, [...ring].reverse(), 'drt.101')).toEqual(['Clockwise', 'Counter-clockwise']); });
});
