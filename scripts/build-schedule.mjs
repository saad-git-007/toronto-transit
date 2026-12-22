// Turns the official GTFS files of every agency (scripts/agencies.mjs) into small static files, one folder per region:
//   public/data/<region>/meta.json          each agency's schedule version and dates, one service calendar
//   public/data/<region>/routes.json        every route with its directions
//   public/data/<region>/stops.json         every served stop, by column
//   public/data/<region>/route/<id>.json    stop patterns, shapes, timing profiles and trips of one route
//   public/data/<region>/net.json           all trips without names, for the route finder
// Usage: node scripts/build-schedule.mjs [region ...] [--only ttc,yrt] [--offline] [--today 20261222] [--out public/data]
// Every zip ever downloaded stays in .schedule-cache/<agency>/, because agencies replace a schedule before the next one starts.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { join, resolve } from 'node:path';
import { REGIONS, agencyOf } from '../src/lib/regions.ts';
import { addDays } from '../src/lib/time.ts';
import { SOURCES } from './agencies.mjs';
import { addFeed, coverage, finish, network, newBuild, openZip } from './gtfs.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const OUT = resolve(arg('out', 'public/data')), CACHE = resolve(arg('cache', '.schedule-cache')), OFFLINE = argv.includes('--offline');
const only = arg('only')?.split(',');
const AHEAD = 60; // days of trips to keep; UP Express alone lists six months of them, one by one
const agent = { 'user-agent': 'transit-coverage-check/1.0' };

const t0 = Date.now();
const lap = (m) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${m}`);
/** Shown on the run's page on GitHub, where nobody reads the log. */
const warn = (m) => { lap(m); if (process.env.GITHUB_ACTIONS) console.log(`::warning::${m}`); };
const stamp = (d) => new Date(d).toISOString().slice(0, 19).replace(/[-:]/g, '');
const zipsOf = (agency) => (existsSync(join(CACHE, agency)) ? readdirSync(join(CACHE, agency)).filter((f) => f.endsWith('.zip')).sort().reverse() : []);
const sha = async (file) => { const h = createHash('sha256'); await pipeline(createReadStream(file), h); return h.digest('hex').slice(0, 12); };

/** Downloads to a side file and checks that the zip is whole. */
async function fetchZip(r, dir) {
  const part = join(dir, 'new.part');
  await pipeline(Readable.fromWeb(r.body), createWriteStream(part));
  try { execFileSync('unzip', ['-tqq', part], { stdio: 'pipe' }); } catch { rmSync(part); throw new Error('the download is not a complete zip'); }
  return part;
}
const get = (url, headers = {}) => fetch(url, { headers: { ...agent, ...headers }, signal: AbortSignal.timeout(600000) });

/** Fetches the agency's zip unless this very file is already here. Names start with the date it was published, so they sort by age. */
async function download(agency) {
  const dir = join(CACHE, agency), src = SOURCES[agency], book = join(dir, 'seen.json');
  mkdirSync(dir, { recursive: true });
  const seen = existsSync(book) ? JSON.parse(readFileSync(book, 'utf8')) : {};
  for (const [at, url] of Object.entries(src.earlier || {})) {
    if (zipsOf(agency).some((f) => f.startsWith(at))) continue;
    try { const r = await get(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); const part = await fetchZip(r, dir); renameSync(part, join(dir, `${at}-${await sha(part)}.zip`)); } catch (e) { warn(`${agency}: the earlier file of ${at} did not download (${e.message})`); }
  }
  let { url } = src, at = null;
  if (src.ckan) {
    const info = await (await get(src.ckan)).json(), r = info.result.resources.find((x) => /\.zip$/i.test(x.url));
    if (!r) throw new Error('no zip in the dataset');
    url = r.url; at = stamp(r.last_modified + 'Z');
    if (zipsOf(agency).some((f) => f.startsWith(at))) return;
  }
  const kept = seen.file && existsSync(join(dir, seen.file)) && seen.url === url;
  const r = await get(url, { ...(kept && seen.etag && { 'if-none-match': seen.etag }), ...(kept && seen.modified && { 'if-modified-since': seen.modified }) });
  if (r.status === 304) return;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const modified = r.headers.get('last-modified');
  if (kept && modified && modified === seen.modified) { await r.body.cancel(); return; } // some servers ignore the question
  const part = await fetchZip(r, dir), id = await sha(part), same = zipsOf(agency).find((f) => f.includes(id));
  const file = same ?? `${at ?? stamp(modified ? Date.parse(modified) : Date.now())}-${id}.zip`;
  if (same) rmSync(part); else { renameSync(part, join(dir, file)); lap(`${agency}: new schedule file ${file}, ${(statSync(join(dir, file)).size / 1e6).toFixed(1)} MB`); }
  writeFileSync(book, JSON.stringify({ url, etag: r.headers.get('etag'), modified, file }));
}

/** The files that cover today, newest first, those that start later, and those that have ended, the last to end first. */
function choose(agency, today) {
  const all = [], ruined = [];
  for (const f of zipsOf(agency)) {
    try { const src = openZip(join(CACHE, agency, f)); all.push({ f, src, ...coverage(src) }); } catch (e) { ruined.push(f); warn(`${agency}: ${f} cannot be used: ${e.message.split('\n')[0]}`); }
  }
  return { ruined, current: all.filter((z) => z.first <= today && z.last >= today), later: all.filter((z) => z.first > today).sort((a, b) => a.first.localeCompare(b.first)), ended: all.filter((z) => z.last < today).sort((a, b) => b.last.localeCompare(a.last)) };
}

async function buildAgency(agency, today, dir) {
  const { current, later, ended, ruined } = choose(agency, today), { lrt, least } = SOURCES[agency], soon = later.length ? `, and its next schedule starts on ${later[0].first}` : '';
  /** `day` is the day to build for: today, or the last day of a schedule that has ended. */
  const attempt = async (z, next, day, back) => {
    try {
      const build = newBuild(agency), from = addDays(day, -back), to = next ? [z.last, addDays(next.first, -1)].sort()[0] : z.last, horizon = [z.last, addDays(day, AHEAD)].sort()[0];
      const a = await addFeed(build, z.src, { from, to, horizon, today: day, lrt, least });
      let trips = a.trips, end = a.later ? horizon : to, { version } = z;
      if (next) {
        const far = [next.last, addDays(day, AHEAD)].sort()[0], b = await addFeed(build, next.src, { from: next.first, to: next.last, horizon: far, today: day, tag: '~' + next.first, lrt, least });
        trips += b.trips; end = b.later ? far : next.last; version = `${version || z.first} + ${next.version || next.first}`;
      }
      build.feed = { version, start: z.first, end, trips };
      lap(`${agency}: ${z.f}${next ? ` and ${next.f}` : ''}, ${trips} trips, ${z.first}–${end}${build.notes.length ? ` (${build.notes.join('; ')})` : ''}`);
      return finish(build);
    } catch (e) { warn(`${agency}: FAILED with ${z.f}${next ? ` and ${next.f}` : ''}: ${e.message}`); return null; }
  };
  for (const z of current) {
    // When this schedule is about to end, the one after it goes in too. Only a file published later can be that one
    const next = z.last <= addDays(today, 14) && later.find((x) => x.f > z.f), piece = (next && await attempt(z, next, today, 2)) || await attempt(z, null, today, 2);
    if (piece) return piece;
  }
  const old = previous(dir, agency);
  if (old?.feed.end >= today) { warn(`${agency}: KEPT the files of the last good build, because no schedule file here can be used`); return old; }
  // An ended schedule keeps the agency in the app, which says that it has ended. Its last week has every kind of day
  for (const z of ended) { const piece = await attempt(z, null, z.last, 7); if (piece) { warn(`${agency}: EXPIRED on ${z.last}, kept until there is a new one${soon}`); return piece; } }
  if (old) { warn(`${agency}: EXPIRED on ${old.feed.end}, KEPT the files of the last good build${soon}`); return old; }
  warn(`${agency}: LEFT OUT, ${ruined.length || current.length || ended.length ? 'no schedule file can be used' : later.length ? 'there is no schedule before the next one' : 'no schedule file yet'}${soon}`);
  return null;
}

/** An agency's part of the files that are already there. */
function previous(dir, agency) {
  const get = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  try {
    const meta = get('meta.json'), feed = meta.feeds[agency]; if (!feed) return null;
    const mine = (x) => agencyOf(x.id) === agency, routes = get('routes.json').filter((r) => r.agency === agency), s = get('stops.json');
    return { feed, calendar: meta.calendar.filter(mine), exceptions: meta.exceptions.filter(mine), routes, files: new Map(routes.map((r) => [r.id, get(`route/${r.id}.json`)])), stops: s.id.map((id, i) => ({ id, code: s.code[i], name: s.name[i], lat: s.lat[i], lon: s.lon[i], routes: s.routes[i], wheelchair: s.wheelchair[i] })).filter(mine) };
  } catch { return null; }
}

/** Writes to a new folder, then swaps, so a failed run leaves the last good copy alone. */
function write(region, pieces) {
  const dir = join(OUT, region.id), tmp = dir + '.new', sizes = {};
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(join(tmp, 'route'), { recursive: true });
  const list = [...pieces.values()], routes = list.flatMap((p) => p.routes), stops = list.flatMap((p) => p.stops), files = new Map(list.flatMap((p) => [...p.files]).map(([id, { v: _, ...f }]) => [id, f]));
  // Made from the contents, so it only changes when they do. The app uses it to never mix files of two schedules
  const calendar = list.flatMap((p) => p.calendar), exceptions = list.flatMap((p) => p.exceptions), hash = createHash('sha256');
  for (const part of [calendar, exceptions, routes, stops, ...files.values()]) hash.update(JSON.stringify(part));
  const v = hash.digest('hex').slice(0, 10), save = (f, o) => { const s = JSON.stringify(Array.isArray(o) ? o : { v, ...o }); sizes[f] = s.length; writeFileSync(join(tmp, f), s); };
  save('meta.json', { region: region.id, feeds: Object.fromEntries([...pieces].map(([id, p]) => [id, p.feed])), calendar, exceptions, builtAt: new Date().toISOString() });
  save('routes.json', routes);
  save('stops.json', Object.fromEntries(['id', 'code', 'name', 'lat', 'lon', 'routes', 'wheelchair'].map((k) => [k, stops.map((s) => s[k])])));
  save('net.json', network(routes.map((r) => r.id), files, stops.map((s) => s.id)));
  for (const [id, f] of files) save(`route/${id}.json`, f);
  rmSync(dir + '.old', { recursive: true, force: true });
  if (existsSync(dir)) renameSync(dir, dir + '.old');
  renameSync(tmp, dir);
  rmSync(dir + '.old', { recursive: true, force: true });
  const mb = (n) => (n / 1e6).toFixed(2);
  lap(`${region.name}: ${routes.length} routes, ${stops.length} stops, ${Object.keys(sizes).length} files, ${mb(Object.values(sizes).reduce((a, b) => a + b))} MB (net ${mb(sizes['net.json'])}, stops ${mb(sizes['stops.json'])}) in ${dir}`);
}

const named = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.match(/^--(only|out|cache|today)$/)), regions = REGIONS.filter((r) => !named.length || named.includes(r.id));
const agencies = regions.flatMap((r) => r.agencies).filter((a) => SOURCES[a]);
if (!OFFLINE) await Promise.all(agencies.filter((a) => !only || only.includes(a)).map((a) => download(a).catch((e) => warn(`${a}: download failed (${e.message}). Using the files already here.`))));
for (const region of regions) {
  const today = arg('today') ?? new Intl.DateTimeFormat('en-CA', { timeZone: region.tz }).format().replace(/-/g, ''), pieces = new Map();
  for (const agency of region.agencies) {
    const dir = join(OUT, region.id), piece = !SOURCES[agency] || (only && !only.includes(agency)) ? previous(dir, agency) : await buildAgency(agency, today, dir);
    if (piece) pieces.set(agency, piece);
  }
  if (!pieces.size) { warn(`${region.name}: nothing to write, the old files stay`); continue; }
  write(region, pieces);
}
