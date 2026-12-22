import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask, stepsFor, type Spot } from '../src/lib/position.ts';

type Ask = { ok: PositionCallback; no: PositionErrorCallback; o: PositionOptions };
const phone = () => { const asked: Ask[] = []; return { asked, geo: { getCurrentPosition: (ok: any, no: any, o: any) => { asked.push({ ok, no, o }); } } }; };
const at = (latitude: number) => ({ coords: { latitude, longitude: -79, accuracy: 9 } }) as GeolocationPosition, error = (code: number) => ({ code }) as GeolocationPositionError;

describe('asking for a position', () => {
  beforeEach(() => { vi.useFakeTimers(); }); afterEach(() => { vi.useRealTimers(); });
  it('gives the first good one', async () => { const { geo, asked } = phone(), a = ask(geo, true, () => {}); expect(asked[0].o).toMatchObject({ enableHighAccuracy: true, maximumAge: 0 }); asked[0].ok(at(43)); expect(await a).toEqual({ lat: 43, lon: -79, accuracy: 9 }); });
  it('takes a rough one when there is no good one', async () => { for (const code of [2, 3]) { const { geo, asked } = phone(), a = ask(geo, false, () => {}); asked[0].no(error(code)); expect(asked[1].o.enableHighAccuracy).toBe(false); asked[1].ok(at(44)); expect(await a).toMatchObject({ lat: 44 }); } });
  it('says when there is none, and when it is not allowed', async () => {
    const x = phone(), a = ask(x.geo, false, () => {}); x.asked[0].no(error(3)); x.asked[1].no(error(2)); expect(await a).toBe('unknown');
    const y = phone(), b = ask(y.geo, false, () => {}); y.asked[0].no(error(1)); expect(await b).toBe('blocked'); expect(y.asked).toHaveLength(1);
  });
  it('stops waiting for a phone that never answers, and still uses a late answer once', async () => {
    const { geo, asked } = phone(), late: Spot[] = [], a = ask(geo, false, (s) => late.push(s)); let said: unknown; a.then((x) => { said = x; });
    await vi.advanceTimersByTimeAsync(9900); expect(said).toBeUndefined(); await vi.advanceTimersByTimeAsync(200); expect(said).toBe('silent');
    asked[0].ok(at(45)); expect(late).toEqual([{ lat: 45, lon: -79, accuracy: 9 }]); expect(await a).toBe('silent');
  });
  it('also stops waiting during the second try', async () => { const { geo, asked } = phone(), a = ask(geo, false, () => {}); asked[0].no(error(3)); await vi.advanceTimersByTimeAsync(14100); expect(await a).toBe('silent'); });
});

describe('where to allow it', () => {
  const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ';
  it.each([
    [ios + 'CriOS/143.0.0.0 Mobile/15E148 Safari/604.1', true, 'Chrome', 'iPhone', 'tap Chrome.'], [ios + 'Version/26.1 Mobile/15E148 Safari/604.1', true, 'Safari', 'iPhone', 'tap Safari Websites.'], [ios + 'FxiOS/146.0 Mobile/15E148 Safari/605.1.15', true, 'Firefox', 'iPhone', 'tap Firefox.'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15', true, 'Safari', 'iPad', 'tap Safari Websites.'], ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15', false, 'Safari', 'computer', 'Allow location'],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36', true, 'Chrome', 'phone', 'In Chrome, tap'], ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0', false, 'Edge', 'computer', 'Allow location'],
  ])('%s', (ua, touch, app, phone, step) => { const s = stepsFor(ua, touch); expect([s.app, s.phone]).toEqual([app, phone]); expect(s.steps.join(' ')).toContain(step); });
});
