import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { decodeFeed } from '../src/lib/gtfsrt.ts';

// Hand-built messages, so the test does not depend on a saved copy of a live feed
const varint = (n: number): number[] => { const o = []; do { const b = n % 128; n = Math.floor(n / 128); o.push(n ? b | 128 : b); } while (n); return o; };
const field = (f: number, w: number, body: number[]) => [...varint(f * 8 + w), ...body];
const len = (f: number, body: number[]) => field(f, 2, [...varint(body.length), ...body]);
const str = (f: number, s: string) => len(f, [...new TextEncoder().encode(s)]);
const int = (f: number, n: number) => field(f, 0, varint(n));
const f32 = (f: number, n: number) => field(f, 5, [...new Uint8Array(new Float32Array([n]).buffer)]);
const header = len(1, [...str(1, '2.0'), ...int(3, 1797907109)]);

describe('decodeFeed', () => {
  it('reads a vehicle', () => {
    const v = [...len(1, [...str(1, '108537020'), ...str(5, '52')]), ...len(2, [...f32(1, 43.5), ...f32(2, -79.5), ...f32(3, 31)]), ...int(3, 76), ...int(5, 1797907089), ...str(7, '4587'), ...len(8, str(1, '3640')), ...int(9, 0)];
    const f = decodeFeed(new Uint8Array([...header, ...len(2, [...str(1, '1'), ...len(4, v)])]));
    expect(f.timestamp).toBe(1797907109);
    expect(f.vehicles[0]).toMatchObject({ id: '3640', tripId: '108537020', routeId: '52', lat: 43.5, lon: -79.5, bearing: 31, speed: null, timestamp: 1797907089, stopId: '4587', seq: 76, occupancy: 0 });
  });
  it('reads predictions, skipped stops and unknown fields', () => {
    const stu = len(2, [...int(1, 39), ...str(4, '982'), ...len(2, int(2, 1797907170)), ...str(99, 'extra')]);
    const skip = len(2, [...int(1, 40), ...str(4, '985'), ...int(5, 1)]);
    const f = decodeFeed(new Uint8Array([...header, ...len(2, [...str(1, '4'), ...len(3, [...len(1, str(1, 'T')), ...stu, ...skip, ...int(4, 5)])])]));
    expect(f.trips[0].stops).toEqual([{ stopId: '982', seq: 39, time: 1797907170, skipped: false }, { stopId: '985', seq: 40, time: 0, skipped: true }]);
  });
  it('tells when a waiting vehicle leaves from when it came', () => {
    const at = (arr: number, dep: number) => len(2, [...str(4, 'X'), ...(arr ? len(2, int(2, arr)) : []), ...(dep ? len(3, int(2, dep)) : [])]), t = 1797907170;
    const f = decodeFeed(new Uint8Array([...header, ...len(2, [...str(1, '4'), ...len(3, [...len(1, str(1, 'T')), ...at(t, t + 900), ...at(t, t), ...at(0, t)])])]));
    expect(f.trips[0].stops.map((s) => [s.time - t, s.leaves && s.leaves - t])).toEqual([[0, 900], [0, undefined], [0, undefined]]);
  });
  it('rejects a cut-off feed instead of returning part of it', () => {
    const whole = new Uint8Array([...header, ...len(2, [...str(1, '1'), ...len(4, str(7, '4587'))])]);
    expect(() => decodeFeed(whole.subarray(0, whole.length - 3))).toThrow();
  });
  it('reads the number painted on the bus only where it is not the id', () => {
    const v = (id: string, label: string) => len(2, [...str(1, id), ...len(4, len(8, [...str(1, id), ...str(2, label)]))]);
    const f = decodeFeed(new Uint8Array([...header, ...v('2137', '1037'), ...v('1783', '1783'), ...len(2, [...str(1, 't'), ...len(3, [...len(1, str(1, 'T')), ...len(3, [...str(1, '2137'), ...str(2, '1037')])])])]));
    expect(f.vehicles.map((x) => [x.id, x.label])).toEqual([['2137', '1037'], ['1783', undefined]]); expect(f.trips[0]).toMatchObject({ vehicleId: '2137', vehicleLabel: '1037' });
  });
  it('reads a feed without a time, a vehicle without a bearing and a trip cancelled without a route', () => {
    const f = decodeFeed(new Uint8Array([...len(1, str(1, '2.0')), ...len(2, [...str(1, '1'), ...len(4, len(2, [...f32(1, 51), ...f32(2, -114)]))]), ...len(2, [...str(1, '2'), ...len(3, len(1, [...str(1, 'T'), ...int(4, 3)]))])]));
    expect(f.timestamp).toBe(0); expect(f.vehicles[0]).toMatchObject({ bearing: null, timestamp: 0, routeId: '', tripId: '' }); expect(f.trips[0]).toMatchObject({ tripId: 'T', routeId: '', relationship: 3, stops: [] });
  });
  it('reads an empty feed', () => { expect(decodeFeed(new Uint8Array(header)).vehicles).toEqual([]); });
});
