import { afterEach, describe, expect, it, vi } from 'vitest';
import { dress, merge, type Known } from '../src/lib/merge.ts';
import { rank, type Option } from '../src/lib/options.ts';
import { fromTag, geocode, parsePlan, type City, type Itinerary, type Leg } from '../src/lib/planner.ts';
import { REGIONS } from '../src/lib/regions.ts';
import type { Meta, RouteFile, RouteInfo } from '../src/lib/schedule.ts';
import { serviceDayStart, setZone } from '../src/lib/time.ts';

setZone('America/Toronto');
const [gta, calgary] = REGIONS, M = 60, day = serviceDayStart('20261222'), at = (min: number) => day + min * M, iso = (min: number) => new Date(at(min) * 1000).toISOString();
const info = (id: string, agency: string, short: string, raw: string[], mode: RouteInfo['mode'] = 'bus'): RouteInfo => ({ id, agency, short, long: '', type: 3, mode, color: '112233', text: 'ffffff', raw, dirs: [] });
const table = (...r: RouteInfo[]) => new Map(r.map((x) => [x.id, x])), city: City = { region: gta, routes: table(info('go.KI', 'go', 'KI', ['11260127-GT'], 'train'), info('hsr.20', 'hsr', '20', ['5793']), info('miway.2', 'miway', '2', ['2']), info('63', 'ttc', '63', ['63'])) };
const leg = (tag: string, route: string, short: string, from: string, to: string, a: number, b: number) => ({ mode: 'BUS', scheduledStartTime: iso(a), scheduledEndTime: iso(b), startTime: iso(a), endTime: iso(b), from: { name: from, stopId: `${tag}_${from}`, lat: 43.6, lon: -79.6, scheduledDeparture: iso(a) }, to: { name: to, stopId: `${tag}_${to}`, lat: 43.7, lon: -79.5, scheduledArrival: iso(b) }, routeId: `${tag}_${route}`, routeShortName: short, agencyName: 'x', headsign: '' });
const body = (...legs: any[]) => ({ itineraries: [{ startTime: legs[0].startTime, endTime: legs[legs.length - 1].endTime, transfers: legs.length - 1, legs }] });

describe('ids from the shared planner', () => {
  it('strips the whole tag and keeps underscores inside ids', () => {
    expect(fromTag('ca-on-TTC_5962', gta)).toBe('5962'); expect(fromTag('ca-on-MiWay_0769', gta)).toBe('miway.0769'); expect(fromTag('ca-on-Oakville-Transit_964020_nov2026', gta)).toBe('oakville.964020_nov2026');
    expect(fromTag('ca-Calgary-Transit_6822', calgary)).toBe('cal.6822');
    expect(fromTag('ca-on-Durham-Region-Transit_2241_merged_94460', gta)).toBe('drt.2241');
  });
  it('knows nothing outside the region', () => { for (const id of ['ca-Calgary-Transit_6822', 'ca-Viarail_119', '5962', '', undefined]) expect(fromTag(id, gta)).toBe(''); });
  it('turns route_ids of this schedule into lasting keys, by the short name when the id is new', () => {
    const key = (tag: string, raw: string, short: string) => parsePlan(body(leg(tag, raw, short, 'a', 'b', 600, 610)), city)[0].legs[0].routeId;
    expect(key('ca-on-Metrolinx-gotransit', '11260127-GT', 'KI')).toBe('go.KI'); expect(key('ca-on-Hamilton-Street-Railway', '5793', '20')).toBe('hsr.20'); expect(key('ca-on-Hamilton-Street-Railway', '9999', '20')).toBe('hsr.20'); expect(key('ca-on-TTC', '63', '63')).toBe('63'); expect(key('ca-on-MiWay', '7', '7')).toBe('miway.7');
  });
  it('names the agency and drops trips that leave the region\'s agencies', () => {
    expect(parsePlan(body(leg('ca-on-MiWay', '2', '2', 'a', 'b', 600, 610)), city)[0].legs[0]).toMatchObject({ agency: 'MiWay', from: { stopId: 'miway.a' }, to: { stopId: 'miway.b' } });
    expect(parsePlan(body(leg('ca-on-MiWay', '2', '2', 'a', 'b', 600, 610), leg('ca-Viarail', '119-618', 'VIA Rail', 'c', 'd', 620, 700)), city)).toEqual([]);
  });
});

describe('address search', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('asks around the region\'s centre and keeps what is inside its box', async () => {
    const f = vi.fn(async (_: string) => new Response(JSON.stringify([{ type: 'STOP', id: 'ca-Calgary-Transit_6822', name: 'City Hall', lat: 51.05, lon: -114.06, areas: [] }, { type: 'STOP', id: 'other_1', name: 'Heritage', lat: 51.06, lon: -114.07, areas: [] }, { type: 'PLACE', id: 'x', name: 'City Hall', lat: 43.65, lon: -79.38, areas: [] }]))); vi.stubGlobal('fetch', f);
    const l = await geocode('city hall', undefined, undefined, calgary); expect(new URL(f.mock.calls[0][0]).searchParams.get('place')).toBe('51.0461,-114.0651'); expect(l.map((p) => [p.name, p.stopId])).toEqual([['City Hall', 'cal.6822'], ['Heritage', undefined]]);
  });
});

// Route 63 every 10 minutes from A over B to C, on a straight line
const enc = (pts: [number, number][]) => { let out = '', a = 0, b = 0; const put = (v: number) => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); }; for (const [x, y] of pts) { const i = Math.round(x * 1e5), j = Math.round(y * 1e5); put(i - a); put(j - b); a = i; b = j; } return out; };
const file: RouteFile = { id: '63', stops: ['A', 'B', 'C'], shapes: [enc([[43.65, -79.4], [43.65, -79.37]])], patterns: [{ d: 1, h: 'East - 63A Ossington towards Cee', g: 0, q: 1, s: [0, 1, 2], x: [0, 1200, 2400], n: 9 }], profiles: [[0, [5 * M, 5 * M]]], trips: { wk: Array.from({ length: 60 }, (_, i) => [`t${i}`, (480 + i * 10) * M, 0]) } };
const meta: Meta = { region: 'gta', feeds: { ttc: { version: '', start: '20261201', end: '20270131', trips: 60 } }, builtAt: '', exceptions: [], calendar: [{ id: 'wk', days: [1, 1, 1, 1, 1, 0, 0], start: '20261201', end: '20270131' }] }, known: Known = { meta, files: new Map([['63', file]]), routes: city.routes };
const spot = (stopId: string, time: number) => ({ name: stopId, stopId, lat: 43.65, lon: { A: -79.4, B: -79.385, C: -79.37 }[stopId] ?? -79.36, time });
const walk = (from: string, to: string, a: number, s: number, street = false): Leg => ({ mode: 'WALK', walk: true, start: a, end: a + s, distance: s * 1.25, line: street ? [[0, 0], [1, 1], [2, 2]] : [[0, 0], [2, 2]], from: spot(from, a), to: spot(to, a + s), via: [], routeId: '', routeShort: '', headsign: '', direction: '', color: '', textColor: '', agency: '', tripFrom: null, tripTo: null });
const ride = (from: string, to: string, a: number, b: number, route = '63'): Leg => ({ ...walk(from, to, a, b - a), mode: '', walk: false, routeId: route, distance: 0, line: [] });
const trip = (...legs: Leg[]): Itinerary => { const w = legs.filter((l) => l.walk); return { start: legs[0].start, end: legs[legs.length - 1].end, transfers: legs.length - w.length - 1, walkSeconds: w.reduce((s, l) => s + l.end - l.start, 0), walkMetres: 0, legs }; };

describe('one list from two planners', () => {
  const own = trip(walk('', 'A', at(600) - 200, 200), ride('A', 'C', at(600), at(610)), walk('C', '', at(610), 100)), same = trip(walk('', 'A', at(600) - 260, 260, true), ride('A', 'C', at(600), at(610)), walk('C', '', at(610), 130, true));
  it('completes our own legs from the route file: name, headsign, and the line between the two stops', () => {
    const [, l] = dress(trip(walk('', 'B', at(605) - 60, 60), ride('B', 'C', at(605), at(610))), known).legs;
    expect(l).toMatchObject({ mode: 'BUS', routeShort: '63', agency: 'TTC', headsign: 'East - 63A Ossington towards Cee', direction: '1' }); expect(l.line[0][0]).toBeCloseTo(-79.385, 4); expect(l.line[1][0]).toBeCloseTo(-79.37, 4); expect(l.distance).toBeGreaterThan(1100);
  });
  it('makes one of the same ride and keeps the streets', () => { const { list, renamed } = merge([own], [same], known); expect(list).toEqual([same]); expect(renamed.size).toBe(0); });
  it('follows a ride whose stops changed, so that its card stays in place', () => { const near = trip(walk('', 'B', at(605) - 90, 90, true), ride('B', 'C', at(605), at(610))); expect(merge([own], [near], known)).toEqual({ list: [near], renamed: new Map([['63:A-C', '63:B-C']]) }); });
  it('puts the street walk into our other trips to the same stop', () => { const later = trip(walk('', 'A', at(610) - 200, 200), ride('A', 'C', at(610), at(620)), walk('C', '', at(620), 100)), l = merge([own, later], [same], known).list; expect(l).toHaveLength(2); expect(l[1]).toMatchObject({ start: at(610) - 260, end: at(620) + 130, walkSeconds: 390 }); expect(l[1].legs[0].line).toHaveLength(3); });
  it('drops our trip when the streets take too long for it', () => {
    const change = trip(ride('A', 'B', at(600), at(605)), walk('B', 'X', at(605), 100), ride('X', 'Y', at(605) + 200, at(620), 'miway.2')), slow = trip(ride('A', 'B', at(610), at(615)), walk('B', 'X', at(615), 400, true), ride('X', 'Y', at(630), at(640), 'miway.2'));
    expect(merge([change], [slow], known).list).toEqual([slow]); expect(merge([own], [same], known, at(600) - 270).list).toHaveLength(1);
    expect(merge([trip(walk('', 'A', at(610) - 200, 200), ride('A', 'C', at(610), at(620)))], [same], known, at(610) - 210).list).toEqual([same]);
  });
  it('drops theirs when the schedule has no such trip, such as an hour or a few minutes off', () => { for (const t of [604, 540 - 90]) expect(merge([own], [trip(ride('A', 'C', at(t), at(t + 10)))], known).list).toEqual([own]); });
  it('alone, keeps theirs when it is a little off, and drops what does not run at all', () => { const off = trip(ride('A', 'C', at(604), at(614))); for (const none of [null, []]) expect(merge(none, [off, trip(ride('A', 'C', at(300), at(310)))], known).list).toEqual([off]); });
  it('gives the benefit of the doubt to a ride it has no schedule for', () => { const x = trip(ride('P', 'Q', at(600), at(610), 'hsr.20')); expect(merge([own], [x], known).list).toEqual([own, x]); });
  it('answers with either side missing', () => { expect(merge([own], null, known).list).toEqual([own]); expect(merge(null, [same], known).list).toEqual([same]); expect(merge(null, null, known).list).toEqual([]); });
});

describe('choosing options', () => {
  const o = (id: string, leaveAt: number, arriveAt: number, x: Partial<Option> = {}) => ({ id, leaveAt: leaveAt * M, arriveAt: arriveAt * M, walkSeconds: 600, transfers: 1, waitOutside: 0, labels: [], ...x } as unknown as Option), ids = (l: Option[]) => l.map((x) => x.id);
  it('says which one arrives first, or leaves last', () => { const l = [o('a', 0, 92), o('b', 9, 93)]; expect(rank(l)[0]).toMatchObject({ id: 'a', labels: ['Arrives first'] }); expect(rank(l, undefined, { arriveBy: true })[0]).toMatchObject({ id: 'b', labels: ['Leaves last'] }); });
  it('leaves out a trip that starts much later and arrives much later for nothing', () => {
    expect(ids(rank([o('1', 0, 40), o('bus', 48, 90)]))).toEqual(['1']); expect(ids(rank([o('1', 0, 40), o('bus', 14, 54)]))).toEqual(['1', 'bus']); expect(ids(rank([o('1', 0, 40), o('bus', 48, 50)]))).toEqual(['1', 'bus']);
    expect(ids(rank([o('1', 0, 40), o('bus', 20, 60, { transfers: 0 })]))).toEqual(['1', 'bus']); expect(ids(rank([o('1', 0, 40), o('bus', 20, 60, { walkSeconds: 400 })]))).toEqual(['1', 'bus']); expect(ids(rank([o('1', 0, 40), o('bus', 20, 60, { walkSeconds: 500 })]))).toEqual(['1']);
    expect(ids(rank([o('late', 60, 100), o('early', 10, 50)], undefined, { arriveBy: true }))).toEqual(['late']);
  });
  it('but keeps it when it is pinned or on the screen', () => { const l = [o('1', 0, 40), o('bus', 48, 80)]; expect(ids(rank(l, 'bus'))).toEqual(['bus', '1']); expect(ids(rank(l, undefined, { shown: ['1', 'bus'] }))).toEqual(['1', 'bus']); });
  it('counts the same routes with another change as one option, the one on screen if they are close', () => { const l = [o('1:A-B|2:C-D', 0, 40), o('1:A-X|2:Y-D', 0, 41)]; expect(ids(rank(l))).toEqual(['1:A-B|2:C-D']); expect(ids(rank(l, undefined, { shown: ['1:A-X|2:Y-D'] }))).toEqual(['1:A-X|2:Y-D']); });
  it('does not push a shown option out when better ones come in', () => { const old = ['a', 'b', 'c', 'd'].map((id, i) => o(id, i, 50 + i)); expect(ids(rank([...old, o('new', 0, 30, { transfers: 1 })], undefined, { shown: ['a', 'b', 'c', 'd'] })).sort()).toEqual(['a', 'b', 'c', 'd', 'new']); });
});
