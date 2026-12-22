// Reads one agency's GTFS and folds it into the app's compact form. Agencies write GTFS in their own ways: quoted fields,
// columns in any order, no calendar.txt, times like " 5:27:00", trips backwards or scattered through the file.
import { oneStop } from '../src/lib/regions.ts';
import { execFileSync, spawn } from 'node:child_process';
import { tidy, tidyStop } from '../src/lib/names.ts';
import { addDays, weekday } from '../src/lib/time.ts';

/** A GTFS zip on disk. Tests pass the same shape made from strings. */
export function openZip(file) {
  const names = new Set(execFileSync('unzip', ['-Z1', file], { maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore'] }).toString().split(/\r?\n/));
  return {
    text: (name) => (names.has(name) ? execFileSync('unzip', ['-p', file, name], { maxBuffer: 1 << 30 }).toString('utf8') : null),
    async *bytes(name) {
      if (!names.has(name)) throw new Error(`No ${name} in ${file}`);
      const child = spawn('unzip', ['-p', file, name], { stdio: ['ignore', 'pipe', 'inherit'] }), end = new Promise((ok, no) => { child.on('error', no); child.on('close', ok); });
      yield* child.stdout;
      const code = await end; if (code) throw new Error(`unzip ${name}: exit ${code}`);
    },
  };
}

export function csvLine(line) {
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

/** Rows of a small table as `get(column)`, which gives '' for a column the agency leaves out. No file: no rows. */
export function* rows(src, name) {
  const lines = (src.text(name) ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const col = new Map(csvLine(lines[0]).map((h, i) => [h.trim(), i]));
  for (let i = 1; i < lines.length; i++) {
    let s = lines[i];
    // A quoted field can hold a line break
    while (s.includes('"') && s.split('"').length % 2 === 0 && i + 1 < lines.length) s += '\n' + lines[++i];
    if (!s.trim()) continue;
    const f = csvLine(s);
    yield (c) => (f[col.get(c)] ?? '').trim();
  }
}

/** Every stop_times row by column, about 25 bytes a row: the TTC's table has ten million. */
export async function readStopTimes(src, tripIndex, stopIndex) {
  let size = 1 << 16, n = 0, unknown = 0, unknownStop = '';
  let t = { trip: new Int32Array(size), stop: new Int32Array(size), seq: new Int32Array(size), arr: new Int32Array(size), dep: new Int32Array(size), dist: new Float32Array(size), rule: new Uint8Array(size) };
  const grow = () => { size *= 2; for (const k in t) { const b = new t[k].constructor(size); b.set(t[k]); t[k] = b; } };
  const signs = new Map(); // trip → the first sign shown on its stops, for trips without one of their own
  let c = null, rest = Buffer.alloc(0), last = Buffer.alloc(0), trip = -1;
  const at = new Int32Array(64), stops = new Map();
  const time = (b, s, e) => {
    while (s < e && (b[s] === 32 || b[s] === 34)) s++; while (e > s && (b[e - 1] === 32 || b[e - 1] === 34)) e--;
    if (s >= e) return -1;
    let v = 0, part = 0, colons = 0;
    for (; s < e; s++) { const k = b[s]; if (k === 58) { v = (v + part) * 60; part = 0; colons++; } else if (k >= 48 && k <= 57) part = part * 10 + k - 48; else colons = 9; }
    if (colons !== 2) throw new Error('A time that is not H:MM:SS in stop_times.txt');
    return v + part;
  };
  const field = (b, k) => { if (k === undefined) return ''; let s = at[k], e = at[k + 1] - 1; if (b[s] === 34 && b[e - 1] === 34) { s++; e--; } return b.toString('utf8', s, e).trim(); };
  const line = (b, s, e) => {
    if (e > s && b[e - 1] === 13) e--;
    if (e <= s) return;
    let k = 1, quoted = false; at[0] = s;
    for (let i = s; i < e; i++) { const x = b[i]; if (x === 44 && !quoted) at[k++] = i + 1; else if (x === 34) quoted = !quoted; }
    at[k] = e + 1;
    if (quoted || k <= c.need) throw new Error(`A stop_times.txt row with ${k} fields: ${b.toString('utf8', s, e).slice(0, 80)}`);
    const ts = at[c.trip], te = at[c.trip + 1] - 1;
    if (te - ts !== last.length || last.compare(b, ts, te) !== 0) { last = Buffer.from(b.subarray(ts, te)); trip = tripIndex(field(b, c.trip)); }
    if (trip < 0) { if (trip === -1) unknown++; return; } // -2: a trip we know and leave out
    if (n === size) grow();
    const key = b.latin1Slice(at[c.stop], at[c.stop + 1] - 1);
    let stop = stops.get(key); if (stop === undefined) { stop = stopIndex(field(b, c.stop)); stops.set(key, stop); if (stop < 0) unknownStop ||= key; }
    const arr = time(b, at[c.arr], at[c.arr + 1] - 1), dep = time(b, at[c.dep], at[c.dep + 1] - 1), seq = +field(b, c.seq), dist = field(b, c.dist);
    if (!Number.isInteger(seq)) throw new Error('A stop_sequence that is not a whole number');
    t.trip[n] = trip; t.stop[n] = stop; t.seq[n] = seq; t.arr[n] = arr < 0 ? dep : arr; t.dep[n] = dep < 0 ? arr : dep; t.dist[n] = dist === '' ? NaN : +dist;
    t.rule[n] = (field(b, c.up) === '1' ? 1 : 0) | (field(b, c.off) === '1' ? 2 : 0);
    if (c.sign !== undefined && at[c.sign + 1] - 1 > at[c.sign] && !signs.has(trip)) signs.set(trip, field(b, c.sign));
    n++;
  };
  const head = (s) => {
    const m = Object.fromEntries(csvLine(s.replace(/^\uFEFF/, '').trim()).map((h, i) => [h.trim(), i]));
    c = { trip: m.trip_id, arr: m.arrival_time, dep: m.departure_time, stop: m.stop_id, seq: m.stop_sequence, up: m.pickup_type, off: m.drop_off_type, dist: m.shape_dist_traveled, sign: m.stop_headsign };
    for (const k of ['trip', 'arr', 'dep', 'stop', 'seq']) if (c[k] === undefined) throw new Error(`stop_times.txt has no ${k} column`);
    c.need = Math.max(...Object.values(c).filter((x) => x !== undefined));
  };
  for await (const chunk of src.bytes('stop_times.txt')) {
    const b = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    let s = 0, e;
    while ((e = b.indexOf(10, s)) !== -1) { if (c) line(b, s, e); else head(b.toString('utf8', s, e)); s = e + 1; }
    rest = Buffer.from(b.subarray(s));
  }
  if (rest.length) line(rest, 0, rest.length);
  if (unknownStop) throw new Error(`stop_times.txt calls at ${unknownStop}, which is not in stops.txt`);
  return { ...t, n, unknown, signs };
}

/** Row numbers of each trip in stop order, for tables that are not sorted or not even grouped by trip. */
export function rowsByTrip(t, trips) {
  const from = new Int32Array(trips + 1);
  for (let i = 0; i < t.n; i++) from[t.trip[i] + 1]++;
  for (let i = 0; i < trips; i++) from[i + 1] += from[i];
  const next = from.slice(), order = new Int32Array(t.n);
  for (let i = 0; i < t.n; i++) order[next[t.trip[i]]++] = i;
  for (let k = 0; k < trips; k++) for (let i = from[k] + 1; i < from[k + 1]; i++) if (t.seq[order[i]] < t.seq[order[i - 1]]) { order.subarray(from[k], from[k + 1]).sort((a, b) => t.seq[a] - t.seq[b]); break; }
  return { from, order };
}

// ---------- distances ----------
const KY = 110540, kx = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
export const metres = (a, b) => Math.hypot((a[1] - b[1]) * kx((a[0] + b[0]) / 2), (a[0] - b[0]) * KY);
export const lengths = (line) => { const at = [0]; for (let i = 1; i < line.length; i++) at.push(at[i - 1] + metres(line[i - 1], line[i])); return at; };

/** Times the agency left blank, spread by distance between the stops that have one. */
export function fillTimes(times, at) {
  if (times[0] < 0 || times[times.length - 1] < 0) throw new Error('A trip without a time at its first or last stop');
  for (let i = 1; i < times.length; i++) {
    if (times[i] >= 0) continue;
    let j = i; while (times[j] < 0) j++;
    const a = i - 1, span = at[j] - at[a];
    for (let k = i; k < j; k++) times[k] = Math.round(times[a] + (times[j] - times[a]) * (span ? (at[k] - at[a]) / span : (k - a) / (j - a)));
    i = j;
  }
  return times;
}

/** Metres along a line for each stop of a trip, always forwards. A line can pass the same corner twice, so all the stops are
 *  placed together: close to the line, in order, and near the distance the agency gives (or the distance from stop to stop). */
export function placeStops(line, at, spots, hint) {
  const seg = line.length - 1, all = [];
  const alongs = new Float64Array(seg), offs = new Float64Array(seg), us = new Float64Array(seg);
  for (const [la, lo] of spots) {
    const k = kx(la); let best = Infinity;
    for (let i = 0; i < seg; i++) {
      const ax = (line[i][1] - lo) * k, ay = (line[i][0] - la) * KY, dx = (line[i + 1][1] - lo) * k - ax, dy = (line[i + 1][0] - la) * KY - ay;
      const len = dx * dx + dy * dy, u = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
      us[i] = u; alongs[i] = at[i] + u * (at[i + 1] - at[i]); offs[i] = Math.hypot(ax + u * dx, ay + u * dy);
      if (offs[i] < best) best = offs[i];
    }
    const near = [];
    // A corner belongs to two pieces, and counts once: with the first, unless the second goes on to come nearer
    for (let i = 0; i < seg; i++) if (offs[i] <= best + 80 && (us[i] > 0 || !i) && (us[i] < 1 || i === seg - 1 || us[i + 1] === 0)) near.push([alongs[i], offs[i]]);
    all.push(near);
  }
  let cost = null; const from = [];
  for (let s = 0; s < all.length; s++) {
    const prev = cost, back = []; cost = all[s].map(([along, off], j) => {
      const own = off + Math.abs(along - hint[s]) * 0.05;
      if (!prev) return own;
      let best = Infinity;
      all[s - 1].forEach(([p], i) => { const v = prev[i] + (p > along ? (p - along) * 2 : 0); if (v < best) { best = v; back[j] = i; } });
      return best + own;
    });
    from.push(back);
  }
  const x = []; let j = cost.indexOf(Math.min(...cost)), worst = 0;
  for (let s = all.length - 1; s >= 0; s--) { x[s] = all[s][j][0]; worst = Math.max(worst, all[s][j][1]); j = from[s][j]; }
  for (let i = 1; i < x.length; i++) x[i] = Math.max(x[i], x[i - 1]);
  return { x, worst };
}

/** The part of a line between two distances along it. */
export function cut(line, at, a, b) {
  const point = (d) => { let i = 1; while (i < at.length - 1 && at[i] < d) i++; const span = at[i] - at[i - 1], u = span ? (d - at[i - 1]) / span : 0; return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * u, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * u]; };
  return [point(a), ...line.filter((_, i) => at[i] > a && at[i] < b), point(b)];
}

/** Google polyline encoding, precision 5. */
export function encodeLine(pts) {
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

/** Drops points that sit within `tol` metres of the line through their neighbours. */
export function simplify(pts, tol = 2.5) {
  if (pts.length < 3) return pts;
  const k = kx(pts[0][0]), keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][1] * k, ay = pts[a][0] * KY, dx = pts[b][1] * k - ax, dy = pts[b][0] * KY - ay;
    const len = dx * dx + dy * dy;
    let far = -1, best = tol * tol;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][1] * k - ax, py = pts[i][0] * KY - ay;
      const t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0;
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d > best) { best = d; far = i; }
    }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// ---------- calendar ----------
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
export function readCalendar(src) {
  const calendar = [...rows(src, 'calendar.txt')].map((r) => ({ id: r('service_id'), days: DAYS.map((d) => +r(d)), start: r('start_date'), end: r('end_date') }));
  const exceptions = [...rows(src, 'calendar_dates.txt')].map((r) => ({ id: r('service_id'), date: r('date'), add: r('exception_type') === '1' }));
  /** service → its dates in order */
  const sets = new Map(), of = (id) => sets.get(id) ?? sets.set(id, new Set()).get(id);
  for (const c of calendar) for (let d = c.start; d <= c.end && c.days.includes(1); d = addDays(d, 1)) if (c.days[weekday(d)]) of(c.id).add(d);
  for (const e of exceptions) if (e.add) of(e.id).add(e.date); else of(e.id).delete(e.date);
  return { calendar, exceptions, dates: new Map([...sets].map(([id, s]) => [id, [...s].sort()])) };
}

/** First and last day with service. feed_info.txt can narrow it, but some agencies leave the file out. */
export function coverage(src) {
  const { dates } = readCalendar(src), used = new Set([...rows(src, 'trips.txt')].map((r) => r('service_id')));
  let first = '9', last = '0', version = '';
  for (const id of used) { const d = dates.get(id); if (d?.length) { if (d[0] < first) first = d[0]; if (d[d.length - 1] > last) last = d[d.length - 1]; } }
  for (const r of rows(src, 'feed_info.txt')) {
    version = r('feed_version'); const a = r('feed_start_date'), b = r('feed_end_date');
    if (a && a > first && a <= last) first = a;
    if (b && b < last && b >= first) last = b;
  }
  if (last === '0') throw new Error('No trip has a day of service');
  return { first, last, version };
}

// ---------- one agency ----------
const clean = (s) => s.replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
export function modeOf(type, short, lrt = []) {
  if (lrt.includes(short)) return 'lrt';
  const m = { 0: 'streetcar', 1: 'subway', 2: 'train', 3: 'bus' }[type];
  if (!m) throw new Error(`Route ${short} has GTFS type ${type}, which this app does not know`);
  return m;
}

/** Agencies renumber route_id with every schedule and list a route once per period, so rows with the same short name are one
 *  route, keyed by that name. Two different routes that run on the same day under one name stay apart. */
export function routeKeys(list, datesOf) {
  const groups = [], taken = new Map();
  for (const r of list) {
    const key = clean(r.short || r.long || r.id), days = new Set(datesOf(r.id));
    let g = groups.find((x) => x.key === key && (x.long === r.long && x.type === r.type || (x.type === r.type && ![...days].some((d) => x.days.has(d)))));
    if (!g) { g = { key, id: taken.has(key) ? clean(r.id) : key, long: r.long, type: r.type, days: new Set(), rows: [] }; if (taken.has(g.id)) throw new Error(`Two routes want the id ${g.id}`); taken.set(g.id, g); groups.push(g); }
    days.forEach((d) => g.days.add(d)); g.rows.push(r);
  }
  return groups;
}

export const newBuild = (agency) => ({ agency, routes: new Map(), stops: new Map(), calendar: [], exceptions: [], trips: new Set(), notes: [], feed: null });

/** Adds one GTFS file to a build. `from` and `to` are the days it answers for, `tag` keeps the next schedule's ids apart from this one's. */
export async function addFeed(build, src, { from, to, horizon, today, tag = '', lrt, least = 0 }) {
  const { agency } = build, own = agency === 'ttc', nice = own ? (s) => s : tidy, niceStop = own ? (s) => s : tidyStop, note = (s) => build.notes.push(s);
  if ([...rows(src, 'frequencies.txt')].length) throw new Error('frequencies.txt is not supported yet');
  const { calendar, exceptions, dates } = readCalendar(src);
  const days = (service) => (dates.get(service) || []).filter((d) => d >= from && d <= to);

  const raw = [...rows(src, 'routes.txt')].map((r) => ({ id: r('route_id'), short: r('route_short_name'), long: r('route_long_name'), type: +r('route_type'), color: r('route_color'), text: r('route_text_color') }));
  const stopIds = [], stopAt = new Map(), stopRows = [];
  for (const r of rows(src, 'stops.txt')) { stopAt.set(r('stop_id'), stopIds.length); stopIds.push(oneStop(agency, r('stop_id'))); stopRows.push({ code: r('stop_code'), name: niceStop(r('stop_name')), lat: +r('stop_lat'), lon: +r('stop_lon'), wheelchair: r('wheelchair_boarding') === '1' }); }

  const trips = [], tripAt = new Map(), services = new Map(), routeDays = new Map(raw.map((r) => [r.id, new Set()]));
  let count = 0, later = false;
  for (const r of rows(src, 'trips.txt')) {
    count++;
    const service = r('service_id'), id = r('trip_id'), route = r('route_id');
    let on = services.get(service); if (!on) services.set(service, (on = days(service)));
    if (!routeDays.has(route)) throw new Error(`Trip ${id} is on route ${route}, which is not in routes.txt`);
    for (const d of on) routeDays.get(route).add(d);
    if (!on.length || on[0] > horizon) { if (on.length) later = true; tripAt.set(id, -2); continue; }
    if (tripAt.has(id)) throw new Error(`Trip ${id} is listed twice`);
    tripAt.set(id, trips.length); trips.push({ id, route, service, head: r('trip_headsign'), dir: +r('direction_id') || 0, shape: r('shape_id') });
  }
  if (count < least) throw new Error(`Only ${count} trips, expected at least ${least}`);

  // One entry per route the rider knows. The row in use today, or else the soonest, gives the name and colour
  const byRaw = new Map();
  for (const g of own ? raw.map((r) => ({ rows: [r] })) : routeKeys(raw, (id) => routeDays.get(id))) {
    const soon = (r) => [...routeDays.get(r.id)].filter((d) => d >= today).sort()[0] ?? '9', main = g.rows.reduce((a, b) => (soon(b) < soon(a) ? b : a));
    const id = own ? main.id : `${agency}.${g.id}`;
    let r = build.routes.get(id);
    if (!r) build.routes.set(id, (r = { id, agency, short: main.short, long: nice(main.long), type: main.type, mode: modeOf(main.type, main.short, lrt), color: main.color, text: main.text, raw: [], patterns: new Map(), shapes: new Map(), stops: new Map(), profiles: new Map(), trips: {} }));
    for (const x of g.rows) { if (!r.raw.includes(x.id)) r.raw.push(x.id); byRaw.set(x.id, r); }
  }

  const lines = new Map(), wanted = new Set(trips.map((t) => t.shape));
  for (const r of rows(src, 'shapes.txt')) {
    const id = r('shape_id'); if (!wanted.has(id)) continue;
    let s = lines.get(id); if (!s) lines.set(id, (s = []));
    s.push([+r('shape_pt_lat'), +r('shape_pt_lon'), +r('shape_pt_sequence'), +r('shape_dist_traveled')]);
  }
  // Fewer points make a shorter line, 400 m on a long GO route, so stops are placed on the line that is kept, never on the full one
  for (const [id, s] of lines) { s.sort((a, b) => a[2] - b[2]); lines.set(id, { line: simplify(s.map(([la, lo]) => [la, lo])).map((p) => p.map((v) => Math.round(v * 1e5) / 1e5)), end: s[s.length - 1][3] }); }

  const st = await readStopTimes(src, (id) => tripAt.get(id) ?? -1, (id) => stopAt.get(id) ?? -1), { from: first, order } = rowsByTrip(st, trips.length);
  // Two rows of one stop can stand far apart. The one that serves the soonest trips says where it is
  const rowsOf = new Map(); stopIds.forEach((id, i) => rowsOf.set(id, [...(rowsOf.get(id) ?? []), i]));
  const twins = [...rowsOf.values()].filter((l) => l.length > 1), soonest = new Map();
  if (twins.length) trips.forEach((t, k) => { const d = services.get(t.service).find((x) => x >= today) ?? '9'; for (const i of order.subarray(first[k], first[k + 1])) if (d < (soonest.get(st.stop[i]) ?? '99')) soonest.set(st.stop[i], d); });
  for (const l of twins) { const main = l.reduce((a, b) => ((soonest.get(b) ?? '99') < (soonest.get(a) ?? '99') ? b : a)); for (const s of l) stopRows[s] = stopRows[main]; }
  const prefix = own ? '' : agency + '.', places = new Map();
  let empty = 0, back = 0, far = 0, noLine = 0, renamed = 0, done = 0;
  trips.forEach((t, k) => {
    const idx = order.subarray(first[k], first[k + 1]), n = idx.length;
    if (n < 2) { empty++; return; }
    const route = byRaw.get(t.route), spots = Array.from(idx, (i) => st.stop[i]);
    const head = nice(t.head || st.signs.get(k) || '') || route.long;
    // The last stop's time is when you arrive. Everywhere else it is when the vehicle leaves
    const times = Array.from(idx, (i, j) => (j === n - 1 ? st.arr[i] : st.dep[i]));
    const pk0 = `${t.shape}|${spots.join()}`;
    let place = places.get(pk0);
    if (!place) places.set(pk0, (place = placed(lines.get(t.shape), spots.map((s) => [stopRows[s].lat, stopRows[s].lon]), Array.from(idx, (i) => st.dist[i]))));
    if (times.includes(-1)) fillTimes(times, place.x);
    let bad = false; for (let i = 1; i < n; i++) if (times[i] < times[i - 1]) { times[i] = times[i - 1]; bad = true; }
    if (bad) back++;
    // Where nobody may get on or off. The first and last stop say so by themselves
    const np = [], nd = [];
    for (let i = 0; i < n; i++) { const r = st.rule[idx[i]]; if (r & 1 && i < n - 1) np.push(i); if (r & 2 && i) nd.push(i); }
    const q = st.seq[idx[0]], pk = `${t.dir}|${place.line}|${head}|${q}|${np}|${nd}|${spots.map((s) => stopIds[s])}`;
    let p = route.patterns.get(pk);
    if (!p) {
      if (place.far) far++; if (place.bare) noLine++;
      const local = spots.map((s) => {
        const id = prefix + stopIds[s];
        if (!build.stops.has(id)) build.stops.set(id, { ...stopRows[s], routes: new Set() });
        build.stops.get(id).routes.add(route.id);
        if (!route.stops.has(id)) route.stops.set(id, route.stops.size);
        return route.stops.get(id);
      });
      if (!route.shapes.has(place.line)) route.shapes.set(place.line, route.shapes.size);
      p = { i: route.patterns.size, d: t.dir, h: head, g: route.shapes.get(place.line), q, s: local, x: place.x, n: 0, ...(np.length && { np }), ...(nd.length && { nd }) };
      route.patterns.set(pk, p);
    }
    p.n++;
    const off = []; for (let i = 1; i < n; i++) off.push(times[i] - times[i - 1]);
    // Where it stands for a minute or more, someone getting off is there that much sooner
    const stands = []; for (let i = 1; i < n - 1; i++) { const w = st.dep[idx[i]] - st.arr[idx[i]]; if (st.arr[idx[i]] >= 0 && w >= 60 && w < 7200) stands.push([i, w]); }
    const fk = p.i + ':' + off.join() + (stands.length ? ':' + stands.join(';') : '');
    let f = route.profiles.get(fk);
    if (f === undefined) { f = route.profiles.size; route.profiles.set(fk, f); }
    let id = prefix + t.id; if (build.trips.has(id)) { id += tag; renamed++; }
    if (build.trips.has(id)) throw new Error(`Trip ${id} comes twice`);
    build.trips.add(id);
    (route.trips[prefix + t.service + tag] ||= []).push([id, times[0], f]);
    done++;
  });
  if (empty > trips.length * 0.02) throw new Error(`${empty} of ${trips.length} trips have no stop times`);
  if (back > trips.length * 0.02) throw new Error(`${back} of ${trips.length} trips run backwards in time`);
  const kept = new Set(trips.map((t) => t.service));
  for (const c of calendar) if (kept.has(c.id) && c.days.includes(1) && c.end >= from && c.start <= to) build.calendar.push({ ...c, id: prefix + c.id + tag, start: c.start < from ? from : c.start, end: c.end > to ? to : c.end });
  for (const e of exceptions) if (kept.has(e.id) && e.date >= from && e.date <= to) build.exceptions.push({ ...e, id: prefix + e.id + tag });
  if (count - trips.length) note(`${count - trips.length} trips outside ${from}–${horizon} left out`);
  if (empty) note(`${empty} trips without stop times`); if (back) note(`${back} trips with a time before the one ahead of it`); if (st.unknown) note(`${st.unknown} stop times of unknown trips`);
  if (far) note(`${far} stop patterns with a stop over 150 m from the line`); if (noLine) note(`${noLine} stop patterns drawn straight from stop to stop`); if (renamed) note(`${renamed} trip ids shared with the current schedule`);
  return { trips: done, later };
}

/** Puts a trip's stops on its line, in metres, and cuts the line at the first and last stop: the app takes the last distance as the line's length. */
function placed(shape, spots, dists) {
  const straight = lengths(spots), total = straight[straight.length - 1];
  const bare = () => ({ x: straight.map(Math.round), line: encodeLine(spots), bare: true });
  if (!shape || shape.line.length < 2) return bare();
  const at = lengths(shape.line), length = at[at.length - 1], last = dists[dists.length - 1];
  // The agency's own distances can be in any unit, so they count as a share of the whole line
  const known = last > 0 && dists.every((d, i) => d >= 0 || !i), unit = shape.end > 0 ? shape.end : last;
  const hint = known ? dists.map((d) => ((d || 0) / unit) * length) : straight.map((d) => (total ? d / total : 0) * length);
  const { x, worst } = placeStops(shape.line, at, spots, hint), a = x[0], b = x[x.length - 1];
  if (b - a < total * 0.5) return bare();
  return { x: x.map((v) => Math.round(v - a)), line: encodeLine(cut(shape.line, at, a, b)), far: worst > 150 };
}

/** The finished files of one agency. */
export function finish(build) {
  const files = new Map(), routes = [];
  for (const r of build.routes.values()) {
    if (!r.patterns.size) continue;
    const patterns = [...r.patterns.values()];
    const dirs = [0, 1].map((d) => {
      const own = patterns.filter((p) => p.d === d);
      if (!own.length) return null;
      const main = own.reduce((a, b) => (b.n > a.n ? b : a));
      return { d, h: main.h, p: main.i };
    }).filter(Boolean);
    routes.push({ id: r.id, agency: r.agency, short: r.short, long: r.long, type: r.type, mode: r.mode, color: r.color, text: r.text, raw: r.raw, dirs });
    // "pattern:seconds between stops:where it stands and how long"
    const profiles = [...r.profiles.keys()].map((k) => { const [p, gaps, stands] = k.split(':'); return [+p, gaps.split(',').map(Number), ...(stands ? [stands.split(';').map((x) => x.split(',').map(Number))] : [])]; });
    for (const [p, gaps, stands = []] of profiles) if (gaps.length !== patterns[p].s.length - 1 || ![...gaps, ...stands.flat()].every(Number.isInteger)) throw new Error(`Route ${r.id} has a timing profile that cannot be read`);
    for (const s of Object.values(r.trips)) s.sort((a, b) => a[1] - b[1]);
    files.set(r.id, { id: r.id, stops: [...r.stops.keys()], shapes: [...r.shapes.keys()], patterns: patterns.map(({ i, ...p }) => p), profiles, trips: r.trips });
  }
  routes.sort((a, b) => a.short.localeCompare(b.short, 'en', { numeric: true }));
  const stops = [...build.stops].map(([id, s]) => ({ id, code: s.code, name: s.name, lat: +s.lat.toFixed(5), lon: +s.lon.toFixed(5), routes: [...s.routes].join(' '), wheelchair: +s.wheelchair }));
  return { feed: build.feed, calendar: build.calendar, exceptions: build.exceptions, routes, stops, files, notes: build.notes };
}

/** The whole region's trips without names, shapes or trip ids, for the route finder. Patterns that differ only in those become one. */
export function network(routes, files, stopIds) {
  const services = [], serviceAt = new Map(), stopAt = new Map(stopIds.map((id, i) => [id, i])), out = [];
  const service = (id) => serviceAt.get(id) ?? (serviceAt.set(id, services.length), services.push(id) - 1);
  routes.forEach((id, r) => {
    const f = files.get(id), merged = new Map();
    const of = f.patterns.map((p) => {
      const s = p.s.map((k) => stopAt.get(f.stops[k])), key = `${p.d}|${s}|${p.np || ''}|${p.nd || ''}`;
      let m = merged.get(key);
      if (!m) merged.set(key, (m = { r, d: p.d, s, g: [], gaps: new Map(), runs: new Map(), ...(p.np && { np: p.np }), ...(p.nd && { nd: p.nd }) }));
      return m;
    });
    const prof = f.profiles.map(([p, gaps]) => { const m = of[p], key = gaps.join(); if (!m.gaps.has(key)) { m.gaps.set(key, m.g.length); m.g.push(gaps); } return [m, m.gaps.get(key)]; });
    for (const [sid, list] of Object.entries(f.trips)) for (const [, start, p] of list) { const [m, g] = prof[p], key = `${service(sid)},${g}`; (m.runs.get(key) ?? m.runs.set(key, []).get(key)).push(start); }
    for (const { gaps, runs, r, d, s, g, np, nd } of merged.values()) out.push({ r, d, s, g, t: [...runs].map(([k, starts]) => [...k.split(',').map(Number), ...starts.map((v, i) => (i ? v - starts[i - 1] : v))]), ...(np && { np }), ...(nd && { nd }) });
  });
  return { services, routes, patterns: out };
}
