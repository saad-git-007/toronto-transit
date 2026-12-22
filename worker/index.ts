// The only server code: a private login, a relay for the agencies' feeds (they do not allow browser calls), and saved items.
import { FEEDS, type Source } from './feeds.ts';
import { filterFeed, madeAt, wholeLength } from './filter.ts';

export interface Env {
  DB: D1Database; ASSETS: Fetcher;
  /** Secrets, set with `wrangler secret put`. */
  PASSCODE: string; SESSION_KEY: string;
  /** Optional: a self-hosted MOTIS behind a Cloudflare Tunnel, used instead of Transitous. */
  PLANNER_ORIGIN?: string; PLANNER_KEY?: string;
  /** No passcode and nothing saved on the server. Only set in code, by the Pages copy, so a forgotten passcode never opens the app. */
  OPEN?: true;
}

const DAY = 86400, SESSION_DAYS = 180;
const enc = new TextEncoder();
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function sign(key: string, text: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
/** Compares two equal-length digests without stopping at the first difference. */
function same(a: string, b: string) { let d = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

async function loggedIn(req: Request, env: Env) {
  const m = /(?:^|;\s*)session=(\d+)\.([0-9a-f]{64})/.exec(req.headers.get('cookie') || '');
  if (!m || +m[1] < Date.now() / 1000) return false;
  // Signing over the passcode too means changing it logs every device out
  return same(m[2], await sign(env.SESSION_KEY, `${m[1]}|${env.PASSCODE}`));
}
const cookie = (value: string, age: number, secure: boolean) => `session=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

async function login(req: Request, env: Env, url: URL) {
  const now = Math.floor(Date.now() / 1000), who = await sign(env.SESSION_KEY, req.headers.get('cf-connecting-ip') || 'local');
  // Ten wrong tries per address, and fifty overall, in fifteen minutes
  const since = now - 900;
  const tries = await env.DB.prepare('SELECT COUNT(*) AS n, SUM(who = ?1) AS mine FROM login_failures WHERE at > ?2').bind(who, since).first<{ n: number; mine: number }>();
  if ((tries?.mine ?? 0) >= 10 || (tries?.n ?? 0) >= 50) return json({ error: 'Too many tries. Wait 15 minutes and try again.' }, 429);
  const body = (await req.json().catch(() => ({}))) as { passcode?: unknown };
  const given = typeof body.passcode === 'string' ? body.passcode.trim() : '';
  if (!same(await sign(env.SESSION_KEY, given), await sign(env.SESSION_KEY, env.PASSCODE))) {
    await env.DB.batch([env.DB.prepare('INSERT INTO login_failures (who, at) VALUES (?1, ?2)').bind(who, now), env.DB.prepare('DELETE FROM login_failures WHERE at < ?1').bind(now - DAY)]);
    return json({ error: 'That passcode is not right.' }, 401);
  }
  const until = now + SESSION_DAYS * DAY;
  return json({ ok: true }, 200, { 'set-cookie': cookie(`${until}.${await sign(env.SESSION_KEY, `${until}|${env.PASSCODE}`)}`, SESSION_DAYS * DAY, url.protocol === 'https:') });
}

interface Copy { /** When it was fetched. */ at: number; body: Uint8Array; cut?: true }
// Kept in this isolate's memory for a few seconds, so two open tabs cost an agency one request
const recent = new Map<string, Copy>(), good = new Map<string, Copy>();
/** The app stops trusting a feed two minutes after the agency made it, so an older complete copy is of no use. */
const KEEP = 100;
const fresh = (c?: Copy) => (c && Date.now() / 1000 - (madeAt(c.body) || c.at / 1000) < KEEP ? c : undefined);
const none = new Set<string>();

async function download(f: Source, name: string, later: (p: Promise<unknown>) => unknown): Promise<Copy> {
  // Calgary marks its files as good for 14 days, so no cache may stand in between
  const r = await fetch(f.url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`The agency answered ${r.status}`);
  const body = new Uint8Array(await r.arrayBuffer()), n = wholeLength(body), got: Copy = { at: Date.now(), body };
  if (!n) throw new Error('Not a feed');
  // A half-written file is always a multiple of 4096 bytes long, even when it happens to stop between two messages
  const whole = n === body.length && n % 4096 > 0, full = whole && (!f.must || filterFeed(body, f.must, none).length > filterFeed(body, none, none).length);
  // Servers of one data centre share this store, so a phone that reaches another one still finds the last good file
  const store = f.cut && typeof caches !== 'undefined' ? caches.default : null;
  const earlier = async (kind: string) => fresh(good.get(name + kind)) ?? fresh(await store?.match(name + kind).then(async (x) => x && { at: got.at, body: new Uint8Array(await x.arrayBuffer()) }).catch(() => undefined));
  if (whole) {
    const as = name + (full ? '/full' : '/whole'), last = good.get(as); good.set(as, got);
    if (store && (!last || madeAt(last.body) !== madeAt(body))) later(store.put(as, new Response(body, { headers: { 'cache-control': `max-age=${KEEP}` } })).catch(() => {}));
  }
  if (full) return got;
  // Rather a file from a minute ago with the trains than a new one without them, and rather that than half a file
  const last = (await earlier('/full')) ?? (whole ? got : await earlier('/whole'));
  return last ? { ...last, at: got.at } : { ...got, body: body.subarray(0, n), cut: true };
}

const MANY = 250;
/** The asked ids, or null when one cannot be an id, so that a mistake shows instead of an empty map. */
function asked(url: URL, k: string): Set<string> | null {
  const all = (url.searchParams.get(k) || '').split(',').filter(Boolean);
  return all.length <= MANY && all.every((x) => /^[\w.-]{1,40}$/.test(x)) ? new Set(all) : null;
}
/** `/api/feed/<agency>/<kind>`, and `/api/feed/<kind>` for the TTC, which phones with the first version still ask for. */
async function feed(one: string, two: string, url: URL, later: (p: Promise<unknown>) => unknown) {
  const [agency, kind] = two ? [one, two] : ['ttc', one], key = `${agency}/${kind}`, f = FEEDS.get(agency)?.get(kind);
  if (!f) return json({ error: 'Unknown feed' }, 404);
  const first = (k: string) => new Set((url.searchParams.get(k) || '').split(',').filter((x) => /^\w{1,12}$/.test(x)).slice(0, 80));
  const routes = two ? asked(url, 'routes') : first('routes'), vehicles = two ? asked(url, 'vehicles') : first('vehicles');
  if (!routes || !vehicles) return json({ error: 'Bad list' }, 400);
  let hit = recent.get(key), stale = false;
  if (!hit || Date.now() - hit.at > f.ttl * 1000) {
    const start = Date.now();
    for (let go = 1; go <= 2; go++) {
      try { hit = await download(f, `${url.origin}/api/feed-copy/${key}`, later); recent.set(key, hit); stale = false; break; } catch { stale = true; }
      // MiWay answers "500" for a moment while it replaces its file, so one more try is worth it when there is no recent copy to show
      if (go === 2 || (hit && start - hit.at < 30000) || Date.now() - start > 2000) break;
      await new Promise((ok) => setTimeout(ok, 400));
    }
  }
  // The app reads the feed's own timestamp, so an old copy is shown as old, never as live
  if (!hit) return json({ error: 'The live feed did not answer' }, 502);
  let body = hit.body;
  if (f.filter) { try { body = filterFeed(body, routes, vehicles, f.loose); } catch { recent.delete(key); return json({ error: 'The live feed could not be read' }, 502); } }
  return new Response(body, { headers: { 'content-type': 'application/x-protobuf', 'cache-control': 'no-store', ...(stale && { 'x-feed-stale': '1' }), ...(hit.cut && { 'x-feed-cut': '1' }) } });
}

/** Backup for the uneven subway feed. Undocumented, so any surprise is treated as "no answer". */
async function nextTrains(stop: string) {
  if (!/^\d{1,6}$/.test(stop)) return json({ error: 'Bad stop' }, 400);
  try {
    const r = await fetch(`https://ntas.ttc.ca/api/ntas/get-next-train-time/${stop}`, { signal: AbortSignal.timeout(6000) });
    const list = (await r.json()) as { line: string; nextTrains: string; directionText: string }[];
    return json(list.map((t) => ({ line: String(t.line), direction: String(t.directionText), minutes: String(t.nextTrains).split(',').map((x) => parseInt(x, 10)).filter((x) => x >= 0) })));
  } catch { return json([]); }
}

const KINDS = new Set(['trip', 'route', 'stop', 'place']);
async function saved(req: Request, env: Env, id: string) {
  if (req.method === 'GET' && !id) {
    const { results } = await env.DB.prepare('SELECT id, kind, data, updated FROM saved ORDER BY created').all<{ id: string; kind: string; data: string; updated: number }>();
    return json({ items: results.map((r) => ({ id: r.id, kind: r.kind, updated: r.updated, data: JSON.parse(r.data) })) });
  }
  if (!/^[\w:.-]{1,80}$/.test(id)) return json({ error: 'Bad id' }, 400);
  if (req.method === 'DELETE') { await env.DB.prepare('DELETE FROM saved WHERE id = ?1').bind(id).run(); return json({ ok: true }); }
  if (req.method === 'PUT') {
    const raw = await req.text(); if (raw.length > 8000) return json({ error: 'Too large' }, 413);
    let b: { kind?: string; data?: unknown }; try { b = JSON.parse(raw); } catch { return json({ error: 'Bad data' }, 400); }
    if (!b.kind || !KINDS.has(b.kind) || !b.data || typeof b.data !== 'object') return json({ error: 'Bad data' }, 400);
    const now = Date.now();
    const done = await env.DB.prepare('INSERT INTO saved (id, kind, data, created, updated) SELECT ?1, ?2, ?3, ?4, ?4 WHERE (SELECT COUNT(*) FROM saved) < 300 OR EXISTS (SELECT 1 FROM saved WHERE id = ?1) ON CONFLICT(id) DO UPDATE SET kind = ?2, data = ?3, updated = ?4').bind(id, b.kind, JSON.stringify(b.data), now).run();
    return done.meta.changes ? json({ ok: true, updated: now }) : json({ error: 'You have 300 saved items, which is the limit.' }, 409);
  }
  return json({ error: 'Not allowed' }, 405);
}

export default {
  async fetch(req: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(req.url), [, api, a, b = '', c = '', more] = url.pathname.split('/');
    if (api !== 'api') return env.ASSETS.fetch(req);
    const open = env.OPEN === true;
    if (!open && (!env.PASSCODE || !env.SESSION_KEY)) return json({ error: 'The app has no passcode yet. Set PASSCODE and SESSION_KEY.' }, 503);
    // Another site cannot make this browser change anything
    const origin = req.headers.get('origin');
    if (req.method !== 'GET' && origin && origin !== url.origin) return json({ error: 'Not allowed' }, 403);
    if (open && (a === 'saved' || a === 'login' || a === 'logout')) return json({ error: 'Not found' }, 404);
    if (a === 'login' && req.method === 'POST') return login(req, env, url);
    if (!open && !(await loggedIn(req, env))) return json({ error: 'Log in first' }, 401);
    if (a === 'logout' && req.method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookie('', 0, url.protocol === 'https:') });
    if (a === 'session') return json({ ok: true, open, planner: env.PLANNER_ORIGIN ? '/api/planner' : '' });
    if (a === 'feed') return more === undefined ? feed(b, c, url, (p) => ctx?.waitUntil(p)) : json({ error: 'Unknown feed' }, 404);
    if (a === 'next-train') return nextTrains(b);
    if (a === 'saved') return saved(req, env, decodeURIComponent(b));
    if (a === 'planner' && env.PLANNER_ORIGIN && req.method === 'GET') {
      const r = await fetch(env.PLANNER_ORIGIN + url.pathname.slice('/api/planner'.length) + url.search, { headers: env.PLANNER_KEY ? { 'x-planner-key': env.PLANNER_KEY } : {}, signal: AbortSignal.timeout(15000) });
      return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
    }
    return json({ error: 'Not found' }, 404);
  },
} satisfies ExportedHandler<Env>;
