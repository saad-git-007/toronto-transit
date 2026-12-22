// What the server answers with and without a passcode. A forgotten passcode must never open the private version.
import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../worker/index.ts';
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
