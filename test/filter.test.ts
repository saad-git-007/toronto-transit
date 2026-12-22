import { describe, expect, it } from 'vitest';
import { filterFeed, madeAt, wholeLength } from '../worker/filter.ts';
import { decodeFeed } from '../src/lib/gtfsrt.ts';
const varint = (n: number): number[] => { const o = []; do { const b = n % 128; n = Math.floor(n / 128); o.push(n ? b | 128 : b); } while (n); return o; };
const len = (f: number, body: number[]) => [...varint(f * 8 + 2), ...varint(body.length), ...body];
const str = (f: number, s: string) => len(f, [...new TextEncoder().encode(s)]);
const head = len(1, [...str(1, '2.0'), ...varint(3 * 8), ...varint(1797907109)]);
const trip = (id: string, route: string, veh: string) => len(2, [...str(1, id), ...len(3, [...len(1, [...str(1, id), ...(route ? str(5, route) : [])]), ...len(2, str(4, 'S')), ...len(3, str(1, veh))])]);
const vehicle = (id: string, route: string) => len(2, [...str(1, id), ...len(4, [...(route ? len(1, str(5, route)) : []), ...len(8, str(1, id))])]);
const feed = new Uint8Array([...head, ...trip('a', '63', '1'), ...trip('b', '6', '2'), ...trip('c', '63', '3'), ...vehicle('3640', '29'), ...vehicle('8778', '')]);
const keep = (f: Uint8Array, r: string[], v: string[] = [], loose = false) => { const d = decodeFeed(filterFeed(f, new Set(r), new Set(v), loose)); return [d.timestamp, d.trips.map((t) => t.tripId), d.vehicles.map((x) => x.id)]; };
const run = (r: string[], v: string[] = [], loose = false) => keep(feed, r, v, loose);

describe('filterFeed', () => {
  it('keeps the header and the asked routes only', () => { expect(run(['63'])).toEqual([1797907109, ['a', 'c'], []]); });
  it('keeps asked vehicles whatever their route', () => { expect(run([], ['3640', '8778'])).toEqual([1797907109, [], ['3640', '8778']]); });
  it('finds the vehicle of a trip too, after its stops', () => { expect(run([], ['2'])).toEqual([1797907109, ['b'], []]); });
  it('returns just the header when nothing matches', () => { expect(run([])).toEqual([1797907109, [], []]); });
  it('refuses a broken feed', () => { expect(() => filterFeed(feed.subarray(0, 40).slice(0, 23), new Set(['63']), new Set())).toThrow(); });
  it('refuses a feed cut inside an entity, instead of passing half of it on', () => { expect(() => filterFeed(feed.subarray(0, feed.length - 2), new Set(), new Set(['8778']))).toThrow('ended early'); });
  it('does not take one route for another whose id looks alike', () => {
    // "Aa" and "BB" give the same hash
    const f = new Uint8Array([...head, ...trip('x', 'Aa', '1'), ...trip('y', 'BB', '2'), ...trip('z', '6', '3')]);
    expect(keep(f, ['BB'])[1]).toEqual(['y']); expect(keep(f, ['63'])[1]).toEqual([]);
  });
  it('keeps the trips Calgary cancels without naming a route, and only when told to', () => {
    const f = new Uint8Array([...head, ...trip('1', '48', ''), ...len(2, [...str(1, '2'), ...len(3, len(1, [...str(1, '2'), ...varint(4 * 8), 3]))]), ...trip('3', '7', '')]);
    expect(keep(f, ['48'], [], true)[1]).toEqual(['1', '2']); expect(keep(f, ['48'])[1]).toEqual(['1']);
  });
  it('reads fields in any order and steps over the ones it does not know', () => {
    const odd = len(2, [...str(1, 'q'), ...len(3, [...len(2, str(4, 'S')), ...varint(4 * 8), 5, ...len(99, [1, 2]), ...len(1, [...str(5, '9'), ...str(1, 'q')])])]);
    expect(keep(new Uint8Array([...head, ...len(77, [1, 2, 3]), ...odd]), ['9'])[1]).toEqual(['q']);
  });
});

describe('wholeLength', () => {
  it('covers a complete file', () => { expect(wholeLength(feed)).toBe(feed.length); expect(wholeLength(new Uint8Array(head))).toBe(head.length); });
  it('stops at the last whole message, wherever the file was cut', () => {
    const ends = new Set([0, head.length]); let n = head.length; for (const e of [trip('a', '63', '1'), trip('b', '6', '2'), trip('c', '63', '3'), vehicle('3640', '29'), vehicle('8778', '')]) ends.add(n += e.length);
    for (let i = 0; i < feed.length; i++) { const w = wholeLength(feed.subarray(0, i)); expect(w).toBe(Math.max(...[...ends].filter((e) => e <= i))); if (w) expect(() => decodeFeed(feed.subarray(0, w))).not.toThrow(); }
  });
  it('knows an error page, an empty answer and noise from a feed', () => { for (const s of ['<!DOCTYPE html><html></html>', '\n<html></html>', '\n<!DOCTYPE html>' + ' '.repeat(300), '{"error":1}', '', 'x']) expect(wholeLength(new TextEncoder().encode(s))).toBe(0); });
});
it('reads when the feed was made without decoding it', () => {
  expect(madeAt(feed)).toBe(1797907109); expect(madeAt(new Uint8Array(len(1, str(1, '2.0'))))).toBe(0); expect(madeAt(new Uint8Array(0))).toBe(0); expect(madeAt(new Uint8Array(head).subarray(0, 9))).toBe(0);
});
