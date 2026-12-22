// One small hand-made feed for each way an agency's feed was seen to differ from the others.
import { describe, expect, it } from 'vitest';
import { adopt, feedRoutes } from '../src/lib/adopt.ts';
import type { Alert, Feed, TripUpdate, Vehicle } from '../src/lib/gtfsrt.ts';
import type { RouteInfo } from '../src/lib/schedule.ts';

const NOW = 1797950882, MADE = NOW - 10;
const bus = (o: Partial<Vehicle> = {}): Vehicle => ({ id: '1', tripId: 'T', routeId: '5', relationship: 0, lat: 43.65, lon: -79.38, bearing: 90, speed: null, timestamp: NOW - 20, stopId: 'S', seq: 3, status: 2, occupancy: null, ...o });
const trip = (o: Partial<TripUpdate> = {}): TripUpdate => ({ tripId: 'T', routeId: '5', relationship: 0, vehicleId: '1', timestamp: NOW - 20, stops: [{ stopId: 'S', seq: 3, time: NOW + 60, skipped: false }], ...o });
const note = (o: Partial<Alert> = {}): Alert => { const entities = o.entities ?? [{ route: '5', stop: 'S', trip: '' }]; return { id: '7', periods: [], routes: entities.map((e) => e.route).filter(Boolean), stops: [], trips: [], entities, cause: 1, effect: 4, header: 'Detour', description: 'Text & <more', url: '', ...o }; };
const feed = (o: Partial<Feed>): Feed => ({ timestamp: MADE, vehicles: [], trips: [], alerts: [], ...o });
const find = (routes: Record<string, string> = {}, trips: Record<string, string> = {}) => ({ route: (x: string) => routes[x], tripRoute: (x: string) => trips[x] });
const calgary = { lat: 51.04, lon: -114.06 };

describe('feedRoutes', () => {
  const r = (id: string, short: string, raw?: string[]) => ({ id, short, raw }) as unknown as RouteInfo;
  it('asks by the raw ids, all of them', () => { expect(feedRoutes('hsr', [r('hsr.1', '1', ['5780', '5891']), r('hsr.2', '2', ['5782'])])).toEqual(['5780', '5891', '5782']); expect(feedRoutes('yrt', [r('yrt.098', '098', ['98'])])).toEqual(['98']); });
  it('asks Calgary by the raw id without its period, which for a MAX line is not the short name', () => {
    expect(feedRoutes('cal', [r('cal.48', '48', ['48-20800', '48-20803']), r('cal.MO', 'MO', ['303-20800', '303-20803'])])).toEqual(['48', '303']);
  });
  it('leaves out what the server would refuse, and repeats', () => { expect(feedRoutes('ttc', [r('63', '63'), r('63', '63'), r('x', 'x', ['a b', '', 'ok'])])).toEqual(['63', 'ok']); expect(feedRoutes('ttc', [])).toEqual([]); });
});

describe('adopt', () => {
  it('makes every id global', () => {
    const f = adopt('yrt', feed({ vehicles: [bus()], trips: [trip()], alerts: [note()] }), find({ 5: 'yrt.005' }), NOW);
    expect(f.vehicles[0]).toMatchObject({ id: 'yrt.1', tripId: 'yrt.T', routeId: 'yrt.005', stopId: 'yrt.S' });
    expect(f.trips[0]).toMatchObject({ tripId: 'yrt.T', routeId: 'yrt.005', vehicleId: 'yrt.1', stops: [{ stopId: 'yrt.S', seq: 3, time: NOW + 60, skipped: false }] });
    expect(f.alerts[0]).toMatchObject({ id: 'yrt.7', routes: ['yrt.005'], stops: ['yrt.S'], entities: [{ route: 'yrt.005', stop: 'yrt.S', trip: '' }], header: 'Detour', description: 'Text & <more' });
  });
  it('leaves the TTC as it was', () => { const f = feed({ vehicles: [bus()], trips: [trip()], alerts: [note()] }); expect(adopt('ttc', f, find({ 5: '5' }), NOW)).toEqual({ ...f, alerts: [{ ...f.alerts[0], stops: ['S'] }] }); });
  it('does not change the feed it was given', () => { const f = feed({ vehicles: [bus({ timestamp: 0 })], trips: [trip()], alerts: [note()] }), before = structuredClone(f); adopt('yrt', f, find(), NOW); expect(f).toEqual(before); });
  it('leaves missing ids empty, not "yrt."', () => { const f = adopt('yrt', feed({ vehicles: [bus({ tripId: '', routeId: '', stopId: '' })], trips: [trip({ vehicleId: '' })] }), find({ 5: 'yrt.5' }), NOW); expect(f.vehicles[0]).toMatchObject({ tripId: '', routeId: '', stopId: '' }); expect(f.trips[0].vehicleId).toBe(''); });
  it('keeps a route the schedule does not have yet, under its own id', () => { expect(adopt('yrt', feed({ trips: [trip({ routeId: '999' })] }), find(), NOW).trips[0].routeId).toBe('yrt.999'); });

  describe('times', () => {
    const at = (t: number, made = MADE) => adopt('yrt', feed({ timestamp: made, vehicles: [bus({ timestamp: t })] }), find(), NOW).vehicles[0].timestamp;
    it("uses the header's for a missing, 1978 or future one", () => { for (const t of [0, 270131456, NOW + 9999]) expect(at(t)).toBe(MADE); });
    it('keeps an old one, so a bus silent for hours does not look live', () => { expect(at(NOW - 47597)).toBe(NOW - 47597); });
    it('takes the newest report when the header has none', () => { expect(adopt('yrt', feed({ timestamp: 0, vehicles: [bus({ timestamp: NOW - 50 })], trips: [trip({ timestamp: NOW - 30 })] }), find(), NOW).timestamp).toBe(NOW - 30); });
    it('stays at 0, which is never live, when nothing has a time', () => { const f = adopt('yrt', feed({ timestamp: 0, vehicles: [bus({ timestamp: 0 })] }), find(), NOW); expect([f.timestamp, f.vehicles[0].timestamp]).toEqual([0, 0]); });
    it('keeps the old header of a dead feed', () => { expect(adopt('drt', feed({ timestamp: 1693300000 }), find(), NOW).timestamp).toBe(1693300000); });
  });

  describe('places', () => {
    const kept = (agency: string, o: Partial<Vehicle>) => adopt(agency, feed({ vehicles: [bus(o)] }), find({ 5: 'x' }, { 'cal.T': 'cal.5' }), NOW).vehicles.length;
    it('drops a bus at 0,0, without a number, or in another city', () => { expect(kept('yrt', { lat: 0, lon: 0 })).toBe(0); expect(kept('yrt', { lat: NaN, lon: NaN })).toBe(0); expect(kept('yrt', calgary)).toBe(0); expect(kept('cal', {})).toBe(0); });
    it('keeps one inside its own region', () => { expect(kept('yrt', {})).toBe(1); expect(kept('cal', calgary)).toBe(1); });
  });

  describe('bearings', () => {
    const turned = (...b: (number | null)[]) => adopt('yrt', feed({ vehicles: b.map((bearing) => bus({ bearing })) }), find(), NOW).vehicles.map((v) => v.bearing);
    it('drops the impossible', () => { expect(turned(-1, 361, NaN, 359.5, 360)).toEqual([null, null, null, 359.5, 0]); });
    it('drops a 0 that every bus has', () => { expect(turned(0, 0, 0)).toEqual([null, null, null]); });
    it('keeps a real 0 among others, or on one bus alone', () => { expect(turned(0, 90, 0)).toEqual([0, 90, 0]); expect(turned(0)).toEqual([0]); });
  });

  describe('Calgary', () => {
    const f = adopt('cal', feed({ vehicles: [bus({ ...calgary, id: '8503', tripId: 'A', routeId: '', timestamp: 270131456, bearing: null }), bus({ ...calgary, tripId: 'unknown', routeId: '' })], trips: [trip({ tripId: 'A', routeId: '48', timestamp: 0 }), trip({ tripId: 'B', routeId: '', relationship: 3, stops: [] }), trip({ tripId: 'C', routeId: '', relationship: 3, stops: [] })] }), find({ 48: 'cal.48' }, { 'cal.A': 'cal.48', 'cal.B': 'cal.7' }), NOW);
    it('finds the route of a bus by its trip, and drops a bus on no known trip', () => { expect(f.vehicles).toMatchObject([{ id: 'cal.8503', routeId: 'cal.48', timestamp: MADE, bearing: null }]); });
    it('keeps trips cancelled without a route when they are ours', () => { expect(f.trips.map((t) => [t.tripId, t.routeId, t.relationship])).toEqual([['cal.A', 'cal.48', 0], ['cal.B', 'cal.7', 3]]); });
    it('leaves the text of an alert as sent, for alerts.ts to read', () => {
      const sent = { effect: 8, header: '', description: '<div data-effect="STOP_MOVED"></div>\n<p>Two stops</p>' };
      expect(adopt('cal', feed({ alerts: [note({ ...sent, entities: [{ route: '6', stop: '7315', trip: '' }, { route: '90', stop: '', trip: '' }] })] }), find({ 6: 'cal.6' }), NOW).alerts[0]).toMatchObject({ ...sent, routes: ['cal.6', 'cal.90'], stops: ['cal.7315'] });
    });
  });

  it("Milton: takes only buses on its own trips, whatever route number the other towns' buses show", () => {
    const f = adopt('milton', feed({ vehicles: [bus({ tripId: 'mine' }), bus({ tripId: 'theirs' }), bus({ tripId: '' })], trips: [trip({ tripId: 'mine' }), trip({ tripId: 'theirs' })], alerts: [note()] }), find({ 5: 'milton.5' }, { 'milton.mine': 'milton.5' }), NOW);
    expect(f.vehicles.map((v) => v.tripId)).toEqual(['milton.mine']); expect(f.trips.map((t) => t.tripId)).toEqual(['milton.mine']); expect(f.alerts).toEqual([]);
    // An extra bus is known by the trip it doubles
    const extra = adopt('milton', feed({ trips: [trip({ tripId: 'mine#492102503' }), trip({ tripId: 'theirs#1' })] }), find({}, { 'milton.mine': 'milton.5' }), NOW); expect(extra.trips.map((t) => [t.tripId, t.routeId])).toEqual([['milton.mine#492102503', 'milton.5']]);
  });
  it('TTC Line 6: drops trips whose last prediction is long past, but not a cancelled one or one just ending', () => {
    const ends = (...t: number[]) => t.map((time, i) => ({ stopId: 'S', seq: i, time, skipped: false }));
    const f = adopt('ttc', feed({ trips: [trip({ tripId: 'frozen', stops: ends(MADE - 1.8e6, MADE - 1.79e6) }), trip({ tripId: 'ending', stops: ends(MADE - 300) }), trip({ tripId: 'long', stops: ends(MADE - 5000, MADE + 60) }), trip({ tripId: 'off', relationship: 3, stops: [] }), trip({ tripId: '', stops: [] })] }), find(), NOW);
    expect(f.trips.map((t) => t.tripId)).toEqual(['ending', 'long', 'off']);
  });
  it('takes an empty feed and an unknown agency', () => { expect(adopt('yrt', feed({ timestamp: 0 }), find(), NOW)).toEqual(feed({ timestamp: 0 })); expect(adopt('__proto__', feed({ vehicles: [bus()] }), find(), NOW).vehicles.length).toBe(1); });
});
