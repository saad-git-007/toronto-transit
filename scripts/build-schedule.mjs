// Turns the TTC's Merged GTFS (one 550 MB stop_times table) into small static files:
//   public/data/meta.json          feed version, valid dates, service calendar
//   public/data/routes.json        every route with its directions
//   public/data/stops.json         every served stop, by column
//   public/data/route/<id>.json    stop patterns, shapes, timing profiles and trips of one route
// Usage: node scripts/build-schedule.mjs [--zip file.zip] [--out public/data]
import { spawn, execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { join, resolve } from 'node:path';

const PACKAGE = 'merged-gtfs-ttc-routes-and-schedules';
const CKAN = 'https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show?id=';
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const OUT = resolve(arg('out', 'public/data'));
const CACHE = resolve('.schedule-cache');

async function download() {
  mkdirSync(CACHE, { recursive: true });
  const info = await (await fetch(CKAN + PACKAGE)).json();
  const res = info.result.resources.find((r) => /\.zip$/i.test(r.url));
  if (!res) throw new Error('No zip in the Merged GTFS dataset');
  const file = join(CACHE, `gtfs-${(res.last_modified || 'latest').replace(/\W/g, '')}.zip`);
  if (!existsSync(file)) {
    console.log('Downloading', res.url);
    const r = await fetch(res.url);
    if (!r.ok) throw new Error(`Schedule download failed: ${r.status}`);
    await pipeline(Readable.fromWeb(r.body), createWriteStream(file + '.part'));
    renameSync(file + '.part', file);
  }
  return file;
}

function csvLine(line) {
  if (!line.includes('"')) return line.split(',');
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

function table(zip, name) {
  const text = execFileSync('unzip', ['-p', zip, name], { maxBuffer: 1 << 30 }).toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  const head = csvLine(lines[0]);
  const col = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  return { col, rows: (function* () { for (let i = 1; i < lines.length; i++) if (lines[i]) yield csvLine(lines[i]); })() };
}

const hms = (t) => { const [h, m, s] = t.split(':'); return +h * 3600 + +m * 60 + +s; };

/** Google polyline encoding, precision 5. */
function encodeLine(pts) {
  let out = '', pLat = 0, pLon = 0;
  const put = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    out += String.fromCharCode(v + 63);
  };
  for (const [la, lo] of pts) {
    const a = Math.round(la * 1e5), b = Math.round(lo * 1e5);
    put(a - pLat); put(b - pLon); pLat = a; pLon = b;
  }
  return out;
}

/** Drops shape points that sit within `tol` metres of the line through their neighbours. */
function simplify(pts, tol = 2.5) {
  if (pts.length < 3) return pts;
  const kx = 111320 * Math.cos((pts[0][0] * Math.PI) / 180), ky = 110540;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][1] * kx, ay = pts[a][0] * ky, dx = pts[b][1] * kx - ax, dy = pts[b][0] * ky - ay;
    const len = dx * dx + dy * dy;
    let far = -1, best = tol * tol;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][1] * kx - ax, py = pts[i][0] * ky - ay;
      const t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0;
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d > best) { best = d; far = i; }
    }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

const t0 = Date.now();
const lap = (m) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${m}`);
const zip = arg('zip') ? resolve(arg('zip')) : await download();

// Small tables
const routes = new Map();
{ const { col, rows } = table(zip, 'routes.txt');
  for (const r of rows) routes.set(r[col.route_id], { id: r[col.route_id], short: r[col.route_short_name], long: r[col.route_long_name], type: +r[col.route_type], color: r[col.route_color], text: r[col.route_text_color], patterns: new Map(), shapes: new Map(), stops: new Map(), profiles: new Map(), trips: {} }); }
const stopInfo = new Map();
{ const { col, rows } = table(zip, 'stops.txt');
  for (const r of rows) stopInfo.set(r[col.stop_id], { code: r[col.stop_code], name: r[col.stop_name], lat: +r[col.stop_lat], lon: +r[col.stop_lon], wheelchair: r[col.wheelchair_boarding] === '1', routes: new Set() }); }
const trips = new Map();
{ const { col, rows } = table(zip, 'trips.txt');
  for (const r of rows) trips.set(r[col.trip_id], { route: r[col.route_id], service: r[col.service_id], headsign: r[col.trip_headsign], dir: +r[col.direction_id] || 0, shape: r[col.shape_id] }); }
const usedShapes = new Set([...trips.values()].map((t) => t.shape));
const shapes = new Map();
{ const { col, rows } = table(zip, 'shapes.txt');
  for (const r of rows) {
    const id = r[col.shape_id];
    if (!usedShapes.has(id)) continue;
    let s = shapes.get(id); if (!s) shapes.set(id, (s = []));
    s.push([+r[col.shape_pt_lat], +r[col.shape_pt_lon], +r[col.shape_pt_sequence]]);
  }
  for (const s of shapes.values()) s.sort((a, b) => a[2] - b[2]); }
const calendar = [], exceptions = [];
{ const { col, rows } = table(zip, 'calendar.txt');
  for (const r of rows) calendar.push({ id: r[col.service_id], days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => +r[col[d]]), start: r[col.start_date], end: r[col.end_date] }); }
{ const { col, rows } = table(zip, 'calendar_dates.txt');
  for (const r of rows) exceptions.push({ id: r[col.service_id], date: r[col.date], add: r[col.exception_type] === '1' }); }
let feed = {};
{ const { col, rows } = table(zip, 'feed_info.txt'); for (const r of rows) feed = { version: r[col.feed_version], start: r[col.feed_start_date], end: r[col.feed_end_date] }; }
lap(`${routes.size} routes, ${trips.size} trips, ${shapes.size} shapes`);
// The TTC publishes a new schedule a few days early, and it does not cover today. The live feed still uses the old one.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format().replace(/-/g, '');
if (feed.start > today && !process.argv.includes('--force')) { console.log(`Schedule ${feed.version} starts on ${feed.start}. Keeping the current one until then.`); process.exit(0); }

// stop_times: one trip at a time, folded into shared patterns and timing profiles
let missing = 0, done = 0, unsorted = 0;
const seen = new Set();
function addTrip(id, seqs, stops, times, dists) {
  if (seen.has(id)) throw new Error(`stop_times rows of trip ${id} are not together`);
  seen.add(id);
  const t = trips.get(id), route = t && routes.get(t.route);
  if (!route) { missing++; return; }
  for (let i = 1; i < seqs.length; i++) if (seqs[i] < seqs[i - 1]) {
    unsorted++;
    const o = seqs.map((_, k) => k).sort((a, b) => seqs[a] - seqs[b]);
    stops = o.map((k) => stops[k]); times = o.map((k) => times[k]); dists = o.map((k) => dists[k]); seqs = o.map((k) => seqs[k]);
    break;
  }
  const pk = `${t.dir}|${t.shape}|${t.headsign}|${seqs[0]}|${stops.join()}`;
  let p = route.patterns.get(pk);
  if (!p) {
    const local = stops.map((s) => {
      stopInfo.get(s)?.routes.add(route.id);
      if (!route.stops.has(s)) route.stops.set(s, route.stops.size);
      return route.stops.get(s);
    });
    if (!route.shapes.has(t.shape)) route.shapes.set(t.shape, route.shapes.size);
    p = { i: route.patterns.size, n: 0, d: t.dir, h: t.headsign, g: route.shapes.get(t.shape), q: seqs[0], s: local, x: dists.map((v) => Math.round(v)) };
    route.patterns.set(pk, p);
  }
  p.n++;
  const off = []; for (let i = 1; i < times.length; i++) off.push(times[i] - times[i - 1]);
  const fk = p.i + ':' + off.join();
  let f = route.profiles.get(fk);
  if (f === undefined) { f = route.profiles.size; route.profiles.set(fk, f); }
  (route.trips[t.service] ||= []).push([id, times[0], f]);
  done++;
}

await new Promise((ok, fail) => {
  const child = spawn('unzip', ['-p', zip, 'stop_times.txt']);
  let rest = Buffer.alloc(0), head = null, cur = Buffer.alloc(0), id = null, seqs = [], stops = [], times = [], dists = [], names = new Map();
  let c;
  const flush = () => { if (id !== null) addTrip(id, seqs, stops, times, dists); seqs = []; stops = []; times = []; dists = []; };
  // Field reader for the common case: no quotes, columns in the published order
  const num = (b, s, e) => { let v = 0; for (; s < e; s++) v = v * 10 + b[s] - 48; return v; };
  const at = new Int32Array(32);
  const line = (b, s, e) => {
    if (b[e - 1] === 13) e--;
    if (e <= s) return;
    let n = 1, quoted = false; at[0] = s;
    for (let i = s; i < e; i++) { const k = b[i]; if (k === 44 && !quoted) at[n++] = i + 1; else if (k === 34) quoted = !quoted; }
    at[n] = e + 1;
    const f = (k) => [at[k], at[k + 1] - 1];
    const [ts, te] = f(c.trip_id);
    if (te - ts !== cur.length || cur.compare(b, ts, te) !== 0) { flush(); cur = Buffer.from(b.subarray(ts, te)); id = cur.toString('latin1'); }
    const [ds, de] = f(c.departure_time);
    let h = 0, i = ds; while (b[i] !== 58) h = h * 10 + b[i++] - 48;
    times.push(h * 3600 + num(b, i + 1, i + 3) * 60 + num(b, i + 4, de));
    const [ss, se] = f(c.stop_id);
    const key = b.latin1Slice(ss, se);
    let nm = names.get(key); if (nm === undefined) names.set(key, (nm = key));
    stops.push(nm);
    const [qs, qe] = f(c.stop_sequence); seqs.push(num(b, qs, qe));
    const [xs, xe] = f(c.shape_dist_traveled); dists.push(+b.latin1Slice(xs, xe) || 0);
  };
  child.stdout.on('data', (chunk) => {
    const b = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    let s = 0, e;
    while ((e = b.indexOf(10, s)) !== -1) {
      if (!head) { head = b.toString('utf8', s, e).replace(/^\uFEFF/, '').trim().split(','); c = Object.fromEntries(head.map((h, i) => [h, i])); }
      else line(b, s, e);
      s = e + 1;
    }
    rest = Buffer.from(b.subarray(s));
  });
  child.on('error', fail);
  child.on('close', (code) => { try { if (rest.length) line(rest, 0, rest.length); flush(); code ? fail(new Error('unzip ' + code)) : ok(); } catch (e) { fail(e); } });
});
lap(`${done} trips read, ${missing} without a route, ${unsorted} re-sorted`);
if (done < trips.size * 0.98 || done < 20000) throw new Error('Too few trips; keeping the last good files');

// Write to a new folder, then swap, so a failed run leaves the last good copy alone
const tmp = OUT + '.new';
rmSync(tmp, { recursive: true, force: true }); mkdirSync(join(tmp, 'route'), { recursive: true });
let total = 0;
const save = (f, o) => { const s = JSON.stringify(o); total += s.length; writeFileSync(join(tmp, f), s); };
const list = [];
for (const r of routes.values()) {
  if (!r.patterns.size) continue;
  const patterns = [...r.patterns.values()];
  const dirs = [0, 1].map((d) => {
    const own = patterns.filter((p) => p.d === d);
    if (!own.length) return null;
    const main = own.reduce((a, b) => (b.n > a.n ? b : a));
    return { d, h: main.h, p: main.i };
  }).filter(Boolean);
  list.push({ id: r.id, short: r.short, long: r.long, type: r.type, color: r.color, text: r.text, dirs });
  const profiles = [...r.profiles.keys()].map((k) => { const i = k.indexOf(':'); const v = k.slice(i + 1); return [+k.slice(0, i), v ? v.split(',').map(Number) : []]; });
  for (const s of Object.values(r.trips)) s.sort((a, b) => a[1] - b[1]);
  save(`route/${r.id}.json`, {
    id: r.id, stops: [...r.stops.keys()],
    shapes: [...r.shapes.keys()].map((id) => encodeLine(simplify(shapes.get(id) || []))),
    patterns: patterns.map(({ d, h, g, q, s, x, n }) => ({ d, h, g, q, s, x, n })), profiles, trips: r.trips,
  });
}
const natural = (a, b) => a.short.localeCompare(b.short, 'en', { numeric: true });
list.sort(natural);
save('routes.json', list);
const served = [...stopInfo].filter(([, s]) => s.routes.size);
save('stops.json', {
  id: served.map(([id]) => id), code: served.map(([, s]) => s.code), name: served.map(([, s]) => s.name),
  lat: served.map(([, s]) => +s.lat.toFixed(5)), lon: served.map(([, s]) => +s.lon.toFixed(5)),
  routes: served.map(([, s]) => [...s.routes].join(' ')), wheelchair: served.map(([, s]) => +s.wheelchair),
});
save('meta.json', { feed, calendar, exceptions, builtAt: new Date().toISOString(), trips: done, size: statSync(zip).size });
rmSync(OUT + '.old', { recursive: true, force: true });
if (existsSync(OUT)) renameSync(OUT, OUT + '.old');
renameSync(tmp, OUT);
rmSync(OUT + '.old', { recursive: true, force: true });
lap(`${list.length} routes, ${served.length} stops, ${(total / 1e6).toFixed(1)} MB written to ${OUT}`);
