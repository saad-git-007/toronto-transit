// What the server answers with and without a passcode. A forgotten passcode must never open the private version.
// Then the relay for the agencies' feeds: which it knows, what it passes on, and what it does with a broken one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { type Env } from '../worker/index.ts';
import { FEEDS } from '../worker/feeds.ts';
import { onRequest } from '../functions/api/[[path]].ts';

const site = 'https://app.example', none = {} as Env;
const ask = (path: string, init?: RequestInit) => onRequest({ request: new Request(site + path, init), env: none });

describe('the copy without a passcode', () => {
  it('opens straight away and says so', async () => { const r = await ask('/api/session'); expect(r.status).toBe(200); expect(await r.json()).toMatchObject({ ok: true, open: true }); });
  it('keeps nothing on the server', async () => {
    expect((await ask('/api/saved')).status).toBe(404);
    expect((await ask('/api/saved/place:x', { method: 'PUT', body: '{"kind":"place","data":{}}' })).status).toBe(404);
    expect((await ask('/api/saved/place:x', { method: 'DELETE' })).status).toBe(404);
  });
  it('still refuses changes sent from another site', async () => { expect((await ask('/api/saved/x', { method: 'PUT', headers: { origin: 'https://other.example' }, body: '{}' })).status).toBe(403); });
});
describe('the version with a passcode', () => {
  it('stays shut when no passcode was set', async () => { for (const p of ['session', 'saved', 'feed/vehicles']) expect((await worker.fetch(new Request(`${site}/api/${p}`), none)).status).toBe(503); });
  it('asks for a login, and a text setting cannot open it', async () => { expect((await worker.fetch(new Request(`${site}/api/session`), { PASSCODE: 'a', SESSION_KEY: 'b', OPEN: 'true' as unknown as true } as Env)).status).toBe(401); });
});

const varint = (n: number): number[] => { const o = []; do { const b = n % 128; n = Math.floor(n / 128); o.push(n ? b | 128 : b); } while (n); return o; };
const len = (f: number, body: number[]) => [...varint(f * 8 + 2), ...varint(body.length), ...body];
const str = (f: number, s: string) => len(f, [...new TextEncoder().encode(s)]);
const T0 = 1797950000;
/** A trip-updates file made `s` seconds after the start, with one trip per route named. */
const file = (s: number, ...routes: string[]) => new Uint8Array([...len(1, [...str(1, '2.0'), 24, ...varint(T0 + s)]), ...routes.flatMap((r, i) => len(2, [...str(1, `${i}`), ...len(3, len(1, [...str(1, `t${i}`), ...str(5, r)]))]))]);
/** Fills a file up with other trips and cuts it, as Calgary does, at a multiple of 4096 bytes. */
const half = (s: number, ...routes: string[]) => file(s, ...routes, ...Array(400).fill('999')).slice(0, 4096);
const has = (b: Uint8Array, s: string) => new TextDecoder('latin1').decode(b).includes(s);

describe('the relay for live feeds', () => {
  let serve: typeof worker, now = T0, answer: (url: string) => Response | Promise<Response>, asked: [string, RequestInit | undefined][];
  const get = async (path: string, over?: typeof worker) => { const r = await (over ?? serve).fetch(new Request(`${site}/api/feed/${path}`), { OPEN: true } as Env); return { status: r.status, cut: r.headers.get('x-feed-cut'), stale: r.headers.get('x-feed-stale'), cache: r.headers.get('cache-control'), body: new Uint8Array(await r.arrayBuffer()) }; };
  beforeEach(async () => {
    // A fresh copy of the server each time, so nothing is remembered from the test before
    vi.resetModules(); serve = (await import('../worker/index.ts')).default;
    asked = []; now = T0; answer = () => new Response(file(0, '48', '7')); vi.spyOn(Date, 'now').mockImplementation(() => now * 1000);
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => { asked.push([String(url), init]); return answer(String(url)); });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('answers for every agency and kind, each from its own address', async () => {
    const urls = new Set<string>();
    for (const [agency, kinds] of FEEDS) for (const [kind, f] of kinds) { expect((await get(`${agency}/${kind}?routes=48`)).status).toBe(200); expect(f.url).toMatch(/^https:\/\//); urls.add(asked.at(-1)![0]); expect(asked.at(-1)![0]).toBe(f.url); }
    expect(urls.size).toBe(asked.length);
  });
  it('sends only the asked routes', async () => { const r = await get('yrt/trips?routes=48'); expect(r.body).toEqual(file(0, '48')); expect(r.cache).toBe('no-store'); });
  it('sends only the header when no route is asked, but the whole of a feed that names no routes', async () => { expect((await get('yrt/vehicles')).body).toEqual(file(0)); expect((await get('cal/vehicles')).body).toEqual(file(0, '48', '7')); });
  it('still answers the first version of the app', async () => {
    for (const k of ['vehicles', 'trips', 'subway', 'alerts', 'trips/']) expect((await get(`${k}?routes=48`)).status, k).toBe(200);
    expect(asked.every(([u]) => u.startsWith('https://gtfsrt.ttc.ca/'))).toBe(true); expect((await get('trips?routes=48,<b>,a b')).body).toEqual(file(0, '48'));
  });
  it('knows no other names, and asks nobody about them', async () => {
    for (const p of ['', 'x', '__proto__', 'constructor', 'ttc', 'ttc/x', 'ttc/__proto__', '__proto__/vehicles', 'constructor/name', 'toString/vehicles', 'TTC/vehicles', 'go/vehicles', 'up/trips', 'oakville/trips', 'drt/alerts', 'yrt/subway', 'ttc/vehicles/x', 'ttc//vehicles', '/ttc/vehicles', 'ttc%2Fvehicles', '%74tc/vehicles', 'yrt/%2e%2e', 'yrt/trips%00', '%', '%E0%A4%A/trips', 'https:%2F%2Fevil.example/trips', 'has/get'])
      expect((await get(p)).status, p).toBe(404);
    expect(asked).toEqual([]);
  });
  it('refuses lists that cannot be route ids', async () => {
    for (const q of ['routes=48,a b', 'routes=<script>', 'routes=48;7', 'routes=a/b', 'routes=%00', 'routes=%', 'routes=%FF', 'routes=caf%C3%A9', `routes=${'9'.repeat(41)}`, `routes=${Array(251).fill(0).map((_, i) => i)}`, 'vehicles=%0A1', 'routes=1&vehicles=__proto__,()'])
      expect((await get(`yrt/trips?${q}`)).status, q).toBe(400);
    expect(asked).toEqual([]);
    for (const q of ['routes=', 'routes=,,', 'routes=__proto__,constructor', 'routes=48-20803,Blue_A.1', `routes=${Array(250).fill(0).map((_, i) => i)}`, 'routes=%34%38%2C7', 'vehicles=7638ed8d-72fb-4fd1-a198-33684f161cfe', 'url=https://evil.example/']) expect((await get(`yrt/trips?${q}`)).status, q).toBe(200);
    expect(new Set(asked.map(([u]) => u))).toEqual(new Set([FEEDS.get('yrt')!.get('trips')!.url]));
  });
  it('asks an agency once for several phones, and past every cache', async () => {
    await get('yrt/trips?routes=48'); await get('yrt/trips?routes=7'); expect(asked.length).toBe(1); expect(asked[0][1]?.cache).toBe('no-store'); expect(asked[0][1]?.method ?? 'GET').toBe('GET');
    now += 9; await get('yrt/trips?routes=48'); expect(asked.length).toBe(2);
  });
  it('gives the last copy, marked, when the agency fails, and an error when there is none', async () => {
    const bad: [string, () => Response][] = [['down', () => { throw new Error('no answer'); }], ['503', () => new Response('x', { status: 503 })], ['page', () => new Response('<html>Maintenance</html>')], ['empty', () => new Response('')]];
    for (const [name, b] of bad) { answer = b; expect((await get('hsr/trips?routes=48')).status, name).toBe(502); }
    answer = () => new Response(file(0, '48')); expect((await get('hsr/trips?routes=48')).stale).toBe(null);
    for (const [name, b] of bad) { now += 9; answer = b; const r = await get('hsr/trips?routes=48'); expect([r.status, r.stale], name).toEqual([200, '1']); expect(r.body, name).toEqual(file(0, '48')); }
  });
  it('tries a second time when there is nothing recent to show', async () => {
    let n = 0; answer = () => (n++ ? new Response(file(0, '48')) : new Response('x', { status: 500 }));
    expect((await get('miway/trips?routes=48')).body).toEqual(file(0, '48')); expect(asked.length).toBe(2);
    answer = () => new Response('x', { status: 500 }); now += 9; expect((await get('miway/trips?routes=48')).stale).toBe('1'); expect(asked.length).toBe(3);
  });

  describe('when Calgary serves a half-written file', () => {
    // Its complete files end with the CTrain, 201 and 202
    beforeEach(() => { answer = () => new Response(file(0, '48', '7', '201')); });
    it('gives the last complete one while it is recent, then what did arrive', async () => {
      await get('cal/trips?routes=48,7'); answer = () => new Response(half(30, '48')); now = T0 + 30;
      const r = await get('cal/trips?routes=48,7'); expect(r.body).toEqual(file(0, '48', '7')); expect(r.cut).toBe(null);
      now = T0 + 130; const late = await get('cal/trips?routes=48,7'); expect(late.cut).toBe('1'); expect(late.body).toEqual(file(30, '48'));
      answer = () => new Response(file(140, '48', '7', '201')); now = T0 + 150; const good = await get('cal/trips?routes=48,7'); expect(good.cut).toBe(null); expect(good.body).toEqual(file(140, '48', '7'));
    });
    it('gives the whole trips that arrived when there is nothing better', async () => { answer = () => new Response(half(0, '48')); const r = await get('cal/trips?routes=48,999'); expect(r.cut).toBe('1'); expect(has(r.body, 't0')).toBe(true); expect(r.body.length).toBeLessThan(4096); expect(r.body.length).toBeGreaterThan(3500); });
    it('prefers a recent file with the trains, then a whole one without, then half a one', async () => {
      const is = async (b: Uint8Array, cut: string | null = null) => { const r = await get('cal/trips?routes=48,7,201'); expect(r.body).toEqual(b); expect(r.cut).toBe(cut); };
      await is(file(0, '48', '7', '201')); answer = () => new Response(file(60, '48', '7')); now = T0 + 60; await is(file(0, '48', '7', '201'));
      now = T0 + 105; await is(file(60, '48', '7')); answer = () => new Response(half(130, '48')); now = T0 + 130; await is(file(60, '48', '7')); now = T0 + 170; await is(file(130, '48'), '1');
    });
    it('notices one that stops exactly between two trips', async () => {
      const at = (n: number) => { for (let i = 1; i < 60; i++) { const f = file(30, '201', 'x'.repeat(i), ...Array(200).fill('999')); if (f.length >= n) for (let k = 1; k < 200; k++) { const g = file(30, '201', 'x'.repeat(i), ...Array(k).fill('999')); if (g.length === n) return g; } } throw new Error('no such file'); };
      await get('cal/trips?routes=48'); const b = at(4096); now += 30; answer = () => new Response(b); expect((await get('cal/trips?routes=48')).body).toEqual(file(0, '48'));
    });
    it('finds the complete copy another server of the same data centre kept', async () => {
      const shelf = new Map<string, Response>(); vi.stubGlobal('caches', { default: { put: async (k: string, r: Response) => { shelf.set(k, r); }, match: async (k: string) => shelf.get(k)?.clone() } });
      await get('cal/trips?routes=48'); expect([...shelf.keys()]).toEqual([`${site}/api/feed-copy/cal/trips/full`]); expect([...shelf.values()].map((r) => r.headers.get('cache-control'))).toEqual(['max-age=100']);
      vi.resetModules(); const second = (await import('../worker/index.ts')).default; answer = () => new Response(half(30, '7')); now += 30;
      expect((await get('cal/trips?routes=48', second)).body).toEqual(file(0, '48'));
      vi.resetModules(); const third = (await import('../worker/index.ts')).default; now += 90; expect((await get('cal/trips?routes=7', third)).cut).toBe('1');
    });
    it('does without that store when it fails', async () => {
      vi.stubGlobal('caches', { default: { put: async () => { throw new Error('full'); }, match: async () => { throw new Error('gone'); } } });
      expect((await get('cal/trips?routes=48')).status).toBe(200); now += 200; answer = () => new Response(half(200, '48')); expect((await get('cal/trips?routes=48')).cut).toBe('1');
    });
  });
});
