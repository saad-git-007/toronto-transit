import { describe, expect, it } from 'vitest';
import { activeServices, callsAt, tripStops, type Meta, type RouteFile } from '../src/lib/schedule.ts';
import { matchLeg } from '../src/lib/match.ts';
import { decodeLine, localId, type Leg } from '../src/lib/planner.ts';
import { addDays, clock, serviceDayStart, torontoDate, weekday } from '../src/lib/time.ts';

const meta: Meta = {
  feed: { version: 't', start: '20261220', end: '20270102' }, builtAt: '',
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
    expect(torontoDate(Date.parse('2026-12-22T03:00:00Z') / 1000)).toBe('20261221');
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
  it('strips feed prefixes', () => { expect(localId('ca-on-TTC_5962')).toBe('5962'); expect(localId('5962')).toBe('5962'); });
  it('decodes a polyline', () => { expect(decodeLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5)).toEqual([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]); });
});
