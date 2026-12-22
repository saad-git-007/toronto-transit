import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { activeServices, callsAt, tripStops, type Meta, type RouteFile } from '../src/lib/schedule.ts';
import { matchLeg } from '../src/lib/match.ts';
import { decodeLine, type Leg } from '../src/lib/planner.ts';
import { addDays, clock, serviceDayStart, cityDate, weekday } from '../src/lib/time.ts';
// @ts-expect-error plain JavaScript, so that `node` runs it as it is
import { addFeed, coverage, csvLine, fillTimes, finish, lengths, modeOf, network, newBuild, placeStops, routeKeys, rows } from '../scripts/gtfs.mjs';

const meta: Meta = {
  region: 'gta', feeds: { ttc: { version: 't', start: '20261220', end: '20270102', trips: 5 } }, builtAt: '',
  calendar: [{ id: 'wk', days: [1, 1, 1, 1, 1, 0, 0], start: '20261220', end: '20270102' }, { id: 'hol', days: [0, 0, 0, 0, 0, 0, 0], start: '20261220', end: '20270102' }],
  exceptions: [{ id: 'hol', date: '20261225', add: true }, { id: 'wk', date: '20261225', add: false }],
};
const H = 3600;
const file: RouteFile = {
  id: '63', stops: ['A', 'B', 'C', 'D'], shapes: [''],
  patterns: [{ d: 0, h: 'South', g: 0, q: 1, s: [0, 1, 2], x: [0, 500, 1000], n: 3 }, { d: 1, h: 'North', g: 0, q: 1, s: [2, 1, 0], x: [0, 500, 1000], n: 1 }],
  profiles: [[0, [300, 300]], [1, [300, 300]]],
  trips: { wk: [['t1', 8 * H, 0], ['t2', 8 * H + 600, 0], ['n1', 8 * H, 1], ['late', 24.5 * H, 0]], hol: [['x1', 9 * H, 0]] },
};
const tue = serviceDayStart('20261222');
const leg = (time: number, from = 'A', to = 'C'): Leg => ({ mode: 'BUS', walk: false, start: time, end: time + 600, distance: 0, line: [], via: [], routeId: '63', routeShort: '63', headsign: '', direction: '', color: '', textColor: '', agency: 'TTC', tripFrom: null, tripTo: null, from: { name: '', stopId: from, lat: 0, lon: 0, time }, to: { name: '', stopId: to, lat: 0, lon: 0, time: time + 600 } });

describe('Toronto time', () => {
  it('starts the service day at local midnight in winter and summer', () => {
    expect(serviceDayStart('20261222')).toBe(Date.parse('2026-12-22T05:00:00Z') / 1000);
    expect(serviceDayStart('20260701')).toBe(Date.parse('2026-07-01T04:00:00Z') / 1000);
  });
  it('counts from noon minus 12 hours on clock-change days', () => {
    expect(serviceDayStart('20260308') + 12 * H).toBe(Date.parse('2026-03-08T16:00:00Z') / 1000);
    expect(serviceDayStart('20261101') + 12 * H).toBe(Date.parse('2026-11-01T17:00:00Z') / 1000);
  });
  it('knows dates, weekdays and clock text', () => {
    expect(cityDate(Date.parse('2026-12-22T03:00:00Z') / 1000)).toBe('20261221');
    expect(weekday('20261221')).toBe(0); expect(addDays('20261231', 1)).toBe('20270101');
    expect(clock(tue + 21 * H + 42 * 60)).toBe('9:42\u00a0pm');
  });
});

describe('schedule', () => {
  it('applies holiday exceptions', () => {
    expect([...activeServices(meta, '20261222')]).toEqual(['wk']);
    expect([...activeServices(meta, '20261225')]).toEqual(['hol']);
    expect([...activeServices(meta, '20261226')]).toEqual([]);
  });
  it('finds calls in one direction only, and after-midnight trips under the previous day', () => {
    expect(callsAt(meta, file, ['A'], tue + 7 * H, tue + 9 * H, ['C']).map((c) => c.tripId)).toEqual(['t1', 't2']);
    const late = callsAt(meta, file, ['B'], tue + 24 * H, tue + 25 * H);
    expect(late.map((c) => [c.tripId, c.date])).toEqual([['late', '20261222']]);
  });
  it('leaves out the last stop, where nobody boards', () => { expect(callsAt(meta, file, ['C'], tue + 7 * H, tue + 9 * H).map((c) => c.tripId)).toEqual(['n1']); });
  it('works the services of a date out once', () => { expect(activeServices(meta, '20261222')).toBe(activeServices(meta, '20261222')); expect(activeServices({ ...meta, exceptions: [{ id: 'wk', date: '20261222', add: false }] }, '20261222').size).toBe(0); });
  it('never puts you on where nobody may get on, or off where nobody may get off', () => {
    const [p, q] = file.patterns, only = { ...file, patterns: [{ ...p, np: [1], nd: [2] }, q] };
    expect(callsAt(meta, only, ['B'], tue + 7 * H, tue + 9 * H).map((c) => c.tripId)).toEqual(['n1']);
    expect(callsAt(meta, only, ['A'], tue + 7 * H, tue + 9 * H, ['C'])).toEqual([]);
    expect(callsAt(meta, only, ['A'], tue + 7 * H, tue + 9 * H, ['B', 'C']).map((c) => c.alight?.stopId)).toEqual(['B', 'B']);
  });
  it('rebuilds a trip', () => { expect(tripStops(file, 't2', null, tue + 8 * H).map((s) => s.time - tue)).toEqual([8 * H + 600, 8 * H + 900, 8 * H + 1200]); });
});

describe('matchLeg', () => {
  it('is sure when one trip fits', () => { expect(matchLeg(leg(tue + 8 * H + 630), meta, file)).toMatchObject({ level: 'sure', call: { tripId: 't2' }, off: 30 }); });
  it('is unsure when the time is off, and still lists the next vehicles', () => {
    const m = matchLeg(leg(tue + 8 * H + 240), meta, file);
    expect(m.level).toBe('unsure'); expect(m.nearby.map((c) => c.tripId)).toEqual(['t1', 't2']);
  });
  it('is unsure when two trips leave together', () => {
    const twin = { ...file, trips: { wk: [['a', 8 * H, 0], ['b', 8 * H + 10, 0]] as [string, number, number][] } };
    expect(matchLeg(leg(tue + 8 * H), meta, twin).level).toBe('unsure');
  });
  it('never crosses to the other direction', () => { expect(matchLeg(leg(tue + 8 * H, 'C', 'A'), meta, file).call?.tripId).toBe('n1'); });
  it('says so when nothing runs', () => { expect(matchLeg(leg(tue + 15 * H), meta, file).level).toBe('none'); });
});

describe('planner', () => {
  it('decodes a polyline', () => { expect(decodeLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5)).toEqual([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]); });
});

// A small agency with the habits that broke a plain reader: a BOM, Windows line ends, quoted fields with commas, columns out of
// order, no calendar.txt, trips backwards and mixed together, times with spaces and past midnight, and distances in kilometres.
const sample = (over: Record<string, string | null> = {}) => {
  const files: Record<string, string | null> = {
    'routes.txt': '\uFEFFroute_long_name,route_id,route_type,route_short_name\r\n"KING, EAST",900,3,07\r\n"KING, EAST",901,3,07\r\nLATE,902,3,098|099\r\n',
    'stops.txt': 'stop_name,stop_id,stop_lat,stop_lon,location_type\r\n"KING ST / MAIN ST",a, 43.0,-79.00,0\r\nB,b,43.0,-78.99,\r\nC,c,43.0,-78.98,\r\nBig station,big,43.0,-78.98,1\r\n',
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,shape_id\r\n900,s1,t1,"DOWNTOWN, KING",L\r\n900,s1,t2,,L\r\n901,s2,t3,DOWNTOWN,\r\n902,s1,t4,LATE,L\r\n',
    'shapes.txt': 'shape_id,shape_pt_sequence,shape_pt_lat,shape_pt_lon,shape_dist_traveled\r\nL,3,43.0,-78.97,2.442\r\nL,1,43.0,-79.00,0\r\nL,2,43.0,-78.99,0.814\r\n',
    'calendar_dates.txt': 'service_id,date,exception_type\r\ns1,20261222,1\r\ns1,20261223,1\r\ns2,20270110,1\r\n',
    'stop_times.txt': '\uFEFFstop_id,trip_id,stop_sequence,arrival_time,departure_time,pickup_type,drop_off_type,shape_dist_traveled\r\n'
      + 'c,t1,3," 8:10:00", 8:10:30,1,0,1.628\r\nb,t1,2, 8:05:00, 8:05:20,1,,0.814\r\na,"t2",1,25:00:00,25:00:00,0,0,0\r\na,t1,1, 8:00:00, 8:00:00,0,1,0\r\n'
      + 'b,t2,2,,,,1,0.814\r\nc,t2,3,25:10:00,25:10:00,,,1.628\r\na,t3,1,9:00:00,9:00:00,,,\r\nb,t3,2,9:05:00,9:05:00,,,\r\na,t4,1,1:00:00,1:00:00,,,\r\nb,t4,2,1:05:00,1:05:00,,,', // no line end
    ...over,
  };
  return { text: (n: string) => files[n] ?? null, async *bytes(n: string) { const b = Buffer.from(files[n] ?? ''); for (let i = 0; i < b.length; i += 37) yield b.subarray(i, i + 37); } };
};
const days = { from: '20261220', to: '20270130', horizon: '20270130', today: '20261222' };
const make = async (over = {}, opts = {}, agency = 'yrt') => { const b = newBuild(agency); await addFeed(b, sample(over), { ...days, ...opts }); return finish(b); };

describe('reading GTFS', () => {
  it('reads quotes, a BOM and columns that are not there', () => {
    expect(csvLine('a,"b, ""c""",')).toEqual(['a', 'b, "c"', '']);
    const [r] = [...rows(sample(), 'routes.txt')]; expect([r('route_id'), r('route_long_name'), r('route_color')]).toEqual(['900', 'KING, EAST', '']);
    expect([...rows(sample({ 'routes.txt': 'route_id,route_desc\n1,"two\nlines"\n2,x\n' }), 'routes.txt')].map((x) => x('route_desc'))).toEqual(['two\nlines', 'x']);
    expect([...rows(sample(), 'calendar.txt')]).toEqual([]);
  });
  it('makes one route of the rows with one short name, under a key that survives the next schedule', async () => {
    const p = await make();
    expect(p.routes.map((r: any) => [r.id, r.short, r.raw])).toEqual([['yrt.07', '07', ['900', '901']], ['yrt.098-099', '098|099', ['902']]]);
    expect(p.routes[0]).toMatchObject({ agency: 'yrt', mode: 'bus', long: 'King, East' });
    expect((await make({}, {}, 'ttc')).routes.map((r: any) => r.id).sort()).toEqual(['900', '901', '902']);
  });
  it('keeps two routes apart when both run on one day under one name', () => {
    const r = (id: string, long: string) => ({ id, short: '10', long, type: 3 }), on: Record<string, string[]> = { a: ['1', '2'], b: ['3'], c: ['2'] };
    expect(routeKeys([r('a', 'North'), r('b', 'South'), r('c', 'West')], (id: string) => on[id]).map((g: any) => [g.id, g.rows.length])).toEqual([['10', 2], ['c', 1]]);
  });
  it('keeps how long a bus stands at a stop on its way, from a minute up', async () => {
    const at = (b: string) => ({ 'stop_times.txt': `trip_id,stop_id,stop_sequence,arrival_time,departure_time\n${['t1', 't2', 't3', 't4'].map((t) => `${t},a,1,8:00:00,8:00:00\n${t},b,2,${b}\n${t},c,3,8:12:00,8:12:00\n`).join('')}` });
    const timing = async (b: string) => [...new Set((await make(at(b))).files.get('yrt.07').profiles.map(([, ...x]: any) => JSON.stringify(x)))];
    expect(await timing('8:05:00,8:07:00')).toEqual(['[[420,300],[[1,120]]]']);
    expect(await timing('8:05:00,8:05:59')).toEqual(['[[359,361]]']);
  });
  it('takes the place and name of a stop with two rows from the one with the soonest trips', async () => {
    // "b" is in the file twice, and the first row serves only a trip in January
    const over = { 'trips.txt': 'route_id,service_id,trip_id,trip_headsign\n900,s1,t1,DOWNTOWN\n901,s2,t3,DOWNTOWN\n', 'stops.txt': 'stop_name,stop_id,stop_lat,stop_lon\nA,a,43.0,-79.00\nOld place,b_merged_1,43.002,-78.99\nReal place,b_merged_2,43.0,-78.99\nC,c,43.0,-78.98\n',
      'stop_times.txt': 'trip_id,stop_id,stop_sequence,arrival_time,departure_time\nt3,a,1,9:00:00,9:00:00\nt3,b_merged_1,2,9:05:00,9:05:00\nt1,a,1,8:00:00,8:00:00\nt1,b_merged_2,2,8:05:00,8:05:00\nt1,c,3,8:10:00,8:10:00\n' };
    const p = await make(over, {}, 'drt'), twice = p.stops.filter((x: any) => x.id.startsWith('drt.b'));
    expect(twice.map((x: any) => [x.id, x.name, x.lat])).toEqual([['drt.b', 'Real place', 43]]);
  });
  it('puts scattered rows back in order, with spaces, quotes and times past midnight', async () => {
    const f = (await make()).files.get('yrt.07'), list = f.trips['yrt.s1'];
    expect(list.map((t: any) => [t[0], t[1]])).toEqual([['yrt.t1', 8 * H], ['yrt.t2', 25 * H]]);
    const [p, gaps] = f.profiles[list[0][2]], q = f.patterns[p];
    expect(q.s.map((k: number) => f.stops[k])).toEqual(['yrt.a', 'yrt.b', 'yrt.c']); expect(q.h).toBe('Downtown, King');
    expect(gaps).toEqual([320, 280]); // leaves b at 8:05:20, arrives at c at 8:10:00
    expect(f.profiles[list[1][2]][1]).toEqual([300, 300]); // the blank time at b is halfway
    expect(f.patterns[f.profiles[list[1][2]][0]].h).toBe('King, East');
  });
  it('marks stops for getting on or off only, apart from the first and last', async () => {
    const f = (await make()).files.get('yrt.07'); expect(f.patterns.map((p: any) => [p.np, p.nd])).toEqual([[[1], undefined], [undefined, [1]], [undefined, undefined]]);
  });
  it('measures in metres along the line, whatever unit the agency uses, and cuts the line at the last stop', async () => {
    const f = (await make()).files.get('yrt.07'), p = f.patterns[0], line = decodeLine(f.shapes[p.g], 5);
    expect(p.x[0]).toBe(0); expect(p.x[1]).toBeCloseTo(814, -1); expect(p.x[2]).toBeCloseTo(1628, -1); expect(line[line.length - 1]).toEqual([-78.98, 43]);
    expect(decodeLine(f.shapes[f.patterns[2].g], 5)).toHaveLength(2); // no shape: from stop to stop
  });
  it('places stops in order on a line that comes back along the same street', () => {
    const line = [[43, -79], [43, -78.98], [43, -79]], at = lengths(line), spots = [[43.0001, -79], [43.0001, -78.99], [43, -78.98], [42.9999, -78.99], [42.9999, -79]];
    const { x } = placeStops(line, at, spots, [0, 800, 1600, 2400, 3200]); expect(x.map((v: number) => Math.round(v / 100))).toEqual([0, 8, 16, 24, 33]);
  });
  it('fills blank times by distance', () => { expect(fillTimes([0, -1, -1, 100, 160], [0, 10, 50, 100, 200])).toEqual([0, 10, 50, 100, 160]); expect(() => fillTimes([-1, 5], [0, 1])).toThrow(); });
  it('knows the days a file covers, with or without feed_info.txt', () => {
    expect(coverage(sample())).toMatchObject({ first: '20261222', last: '20270110' });
    expect(coverage(sample({ 'feed_info.txt': 'feed_version,feed_start_date,feed_end_date\n7,20261223,20270105\n' }))).toEqual({ first: '20261223', last: '20270105', version: '7' });
  });
  it('holds the current schedule and the next one side by side', async () => {
    const b = newBuild('yrt'), from = '20270103';
    await addFeed(b, sample(), { ...days, to: '20270102' });
    await addFeed(b, sample({ 'calendar_dates.txt': 'service_id,date,exception_type\ns1,20270101,1\ns1,20270104,1\n' }), { ...days, from, tag: '~' + from });
    const f = finish(b), r = f.files.get('yrt.07');
    expect(Object.keys(r.trips)).toEqual(['yrt.s1', 'yrt.s1~20270103']); expect(r.trips['yrt.s1~20270103'][0][0]).toBe('yrt.t1~20270103'); expect(r.patterns).toHaveLength(2);
    expect(f.exceptions.map((e: any) => `${e.id} ${e.date}`)).toEqual(['yrt.s1 20261222', 'yrt.s1 20261223', 'yrt.s1~20270103 20270104']);
  });
  it('stops at what it cannot read', async () => {
    const times = 'trip_id,stop_id,stop_sequence,arrival_time,departure_time\n';
    await expect(make({ 'frequencies.txt': 'trip_id,start_time\nt1,8:00:00\n' })).rejects.toThrow('frequencies');
    await expect(make({ 'stop_times.txt': times + 't1,zz,1,8:00:00,8:00:00\n' })).rejects.toThrow('zz');
    await expect(make({ 'stop_times.txt': times + 't1,a,1,8h00,8h00\n' })).rejects.toThrow('H:MM:SS');
    await expect(make({ 'stop_times.txt': times + 't1,a,1\n' })).rejects.toThrow('3 fields');
    await expect(make({ 'stop_times.txt': 'trip_id,stop_id,arrival_time,departure_time\n' })).rejects.toThrow('seq');
    await expect(make({}, { least: 50 })).rejects.toThrow('expected at least 50');
    expect(() => modeOf(715, '9')).toThrow('715'); expect(modeOf(0, '201', ['201'])).toBe('lrt');
  });
  it('gives the route finder the same trips, without names', async () => {
    const p = await make(), ids = p.stops.map((s: any) => s.id), n = network(p.routes.map((r: any) => r.id), p.files, ids);
    const all = n.patterns.flatMap((x: any) => x.t.flatMap(([s, g, ...d]: number[]) => { let v = 0; return d.map((step) => { v += step; return `${n.routes[x.r]} ${n.services[s]} ${v} ${ids[x.s[0]]} ${x.g[g]}`; }); }));
    expect(all.sort()).toEqual(['yrt.07 yrt.s1 28800 yrt.a 320,280', 'yrt.07 yrt.s1 90000 yrt.a 300,300', 'yrt.07 yrt.s2 32400 yrt.a 300', 'yrt.098-099 yrt.s1 3600 yrt.a 300']);
  });
});

// The real script on made-up zips, in a folder of its own and without the network
describe('which schedule file is used', () => {
  const dir = mkdtempSync(join(tmpdir(), 'schedules-')), OLD = '20261201T000000-old.zip', NEW = '20261228T000000-new.zip';
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const zip = (first: string, last: string) => {
    const ids = Array.from({ length: 200 }, (_, i) => i);
    return zipSync(Object.fromEntries(Object.entries({
      'routes.txt': 'route_id,route_short_name,route_long_name,route_type\n1,1,MAIN,3\n', 'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\na,A,43.5,-79.9\nb,B,43.5,-79.8\n',
      'calendar.txt': `service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\ns,1,1,1,1,1,1,1,${first},${last}\n`,
      'trips.txt': 'route_id,service_id,trip_id\n' + ids.map((i) => `1,s,t${i}\n`).join(''),
      'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' + ids.map((i) => `t${i},8:00:00,8:00:00,a,1\nt${i},8:10:00,8:10:00,b,2\n`).join(''),
    }).map(([k, v]) => [k, strToU8(v)])));
  };
  let run = 0;
  const build = (today: string, files: Record<string, Uint8Array>, out = `out${run++}`) => {
    rmSync(join(dir, 'cache'), { recursive: true, force: true }); mkdirSync(join(dir, 'cache/milton'), { recursive: true });
    for (const [f, b] of Object.entries(files)) writeFileSync(join(dir, 'cache/milton', f), b);
    const log = execFileSync(process.execPath, ['scripts/build-schedule.mjs', 'gta', '--offline', '--only', 'milton', '--today', today, '--cache', join(dir, 'cache'), '--out', join(dir, out)], { encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '' } });
    let made: Meta | null = null; try { made = JSON.parse(readFileSync(join(dir, out, 'gta/meta.json'), 'utf8')); } catch { /* nothing written */ }
    return { log, feed: made?.feeds.milton, meta: made, file: (): RouteFile => JSON.parse(readFileSync(join(dir, out, 'gta/route/milton.1.json'), 'utf8')) };
  };
  const old = zip('20261201', '20270102'), later = zip('20270106', '20270301');
  it('keeps an ended schedule, with its real last day, when nothing newer has begun', () => {
    for (const files of [{ [OLD]: old }, { [OLD]: old, [NEW]: later }, { '20261001T000000-older.zip': zip('20261001', '20261130'), [OLD]: old }] as Record<string, Uint8Array>[]) {
      const b = build('20270104', files); expect(b.feed).toMatchObject({ start: '20261201', end: '20270102', trips: 200 }); expect(b.log).toContain('EXPIRED on 20270102');
      const at = (d: string) => serviceDayStart(d) + 7 * H;
      expect(callsAt(b.meta!, b.file(), ['milton.a'], at('20270102'), at('20270102') + 2 * H)).toHaveLength(200); expect(callsAt(b.meta!, b.file(), ['milton.a'], at('20270104'), at('20270104') + 2 * H)).toEqual([]);
    }
  });
  it('drops it as soon as the next one begins, and joins the two shortly before', () => {
    expect(build('20270106', { [OLD]: old, [NEW]: later }).feed).toMatchObject({ start: '20270106', trips: 200 });
    expect(build('20261230', { [OLD]: old, [NEW]: later }).feed).toMatchObject({ start: '20261201', end: '20270301', trips: 400 });
  });
  it('leaves an agency out when it has no schedule that has begun, or none that can be read', () => {
    expect(build('20270104', { [NEW]: later })).toMatchObject({ feed: undefined, log: expect.stringContaining('starts on 20270106') });
    expect(build('20270104', { [OLD]: strToU8('not a zip') })).toMatchObject({ feed: undefined, log: expect.stringContaining('LEFT OUT') });
    expect(build('20270104', {})).toMatchObject({ feed: undefined, log: expect.stringContaining('no schedule file yet') });
  });
  it('keeps the last good files when the file is lost, before it turns to an ended one', () => {
    build('20261230', { [OLD]: old }, 'same');
    expect(build('20261231', { '20261001T000000-older.zip': zip('20261001', '20261130') }, 'same').feed?.end).toBe('20270102');
    expect(build('20270104', {}, 'same').feed?.end).toBe('20270102');
  });
});
