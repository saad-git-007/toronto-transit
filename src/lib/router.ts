// Finds trips on the phone from the city's own timetables, so it knows every agency and works without a connection.
// The method is RAPTOR: round k finds the earliest arrival everywhere with k vehicles. It runs once for every minute you
// could leave, latest first, and an earlier start only counts where it arrives sooner. Arriving by a time is the same
// search on a mirrored timetable, from the destination back in time.
import { activeServices, type Meta } from './schedule.ts';
import { addDays, cityDate, serviceDayStart } from './time.ts';
import type { Itinerary, Leg, LegStop, Place } from './planner.ts';

export interface NetFile {
  services: string[]; routes: string[];
  /** s: stops, g: seconds between them for each timing profile, t: [service, profile, first start, later starts as steps], np and nd: places without pick-up or drop-off */
  patterns: { r: number; d: number; s: number[]; g: number[][]; t: number[][]; np?: number[]; nd?: number[] }[];
}
export interface NetStops { id: string[]; name: string[]; lat: number[]; lon: number[] }
export interface RouteQuery { from: Place; to: Place; time: number; arriveBy?: boolean }

/** Streets are about 1.25 times the straight line, walked at 1.25 m/s: one second for each straight metre. */
const DETOUR = 1.25;
/** Straight metres to walk to the first stop and from the last one, and between two vehicles. */
const ACCESS = 1200, BETWEEN = 400;
/** Getting off, finding the next stop and getting on, besides the walk. Less than TIGHT to spare is a connection to avoid. */
const CHANGE = 60, TIGHT = 120, STROLL = 1800;
const RIDES = 4, INF = 2e9, HOUR = 3600;
/** A second search walks three times slower. It finds the trips for people who would rather ride than walk. */
const SLOW = 3;

/** The network as seen in one direction of time. Mirrored, trips run backwards and getting off becomes getting on. */
interface Side {
  back: boolean; stops: Int32Array; may: Uint8Array;
  /** stop → the places in patterns where you can board */
  atOff: Int32Array; atPat: Int32Array; atPos: Int32Array;
  walkOff: Int32Array; walkTo: Int32Array; walkSec: Int32Array;
}
export interface Net {
  file: { services: string[]; routes: string[] }; stops: NetStops; meta: Meta; size: number; count: number;
  route: Int32Array; off: Int32Array; stopsOf: Int32Array; may: Uint8Array;
  groupOff: Int32Array; service: Int32Array; profile: Int32Array; startOff: Int32Array; starts: Int32Array; clock: Int32Array;
  /** seconds from the start of a pattern to each place, at its slowest */ slow: Int32Array;
  x: Float64Array; y: Float64Array; kx: number; ky: number; cell: { of: Int32Array; head: Int32Array; next: Int32Array; w: number; h: number };
  sides: (Side | null)[]; work: Work | null; slices: Slice[];
}
/** The trips of a few hours, as lines in which no trip overtakes another. Times are seconds after the query's time (before it when mirrored). */
interface Slice { back: boolean; zero: number; until: number; firstLine: Int32Array; pattern: Int32Array; row: Int32Array; trips: Int32Array; times: Int32Array; /** least seconds to the next stop, for each place */ gap: Int32Array }
interface Work { left: Int32Array[]; wait: Int32Array[]; lim: Int32Array[]; ready: Int32Array[]; readyLim: Int32Array[]; line: Int32Array[]; trip: Int32Array[]; on: Int32Array[]; off: Int32Array[]; via: Int32Array[]; egress: Int32Array; queue: Int32Array; stamp: Int32Array }
interface Ride { p: number; t: number[]; on: number; off: number }
interface Trip { rides: Ride[]; start: number; end: number; walks: number[]; walk: number; pain: number }

const CAN_BOARD = 1, CAN_ALIGHT = 2;

export function buildNet(file: NetFile, stops: NetStops, meta: Meta): Net {
  const P = file.patterns.length, S = stops.id.length;
  let places = 0, groups = 0, cells = 0, trips = 0;
  for (const p of file.patterns) { places += p.s.length; groups += p.t.length; cells += p.g.length * p.s.length; for (const t of p.t) trips += t.length - 2; }
  const off = new Int32Array(P + 1), stopsOf = new Int32Array(places), may = new Uint8Array(places), route = new Int32Array(P);
  const groupOff = new Int32Array(P + 1), service = new Int32Array(groups), profile = new Int32Array(groups), startOff = new Int32Array(groups + 1), starts = new Int32Array(trips), clock = new Int32Array(cells), slow = new Int32Array(places);
  let o = 0, g = 0, c = 0, n = 0;
  file.patterns.forEach((p, i) => {
    route[i] = p.r; const first: number[] = [], len = p.s.length;
    p.s.forEach((s, k) => { stopsOf[o + k] = s; may[o + k] = (k < len - 1 ? CAN_BOARD : 0) | (k > 0 ? CAN_ALIGHT : 0); });
    for (const k of p.np ?? []) may[o + k] &= ~CAN_BOARD;
    for (const k of p.nd ?? []) may[o + k] &= ~CAN_ALIGHT;
    for (let k = 1; k < len; k++) slow[o + k] = slow[o + k - 1] + p.g.reduce((m, gaps) => Math.max(m, gaps[k - 1]), 0);
    o += len; off[i + 1] = o;
    for (const gaps of p.g) { first.push(c); let t = 0; clock[c++] = 0; for (const s of gaps) clock[c++] = t += s; }
    for (const [sv, pr, start, ...steps] of p.t) { service[g] = sv; profile[g] = first[pr]; let t = start; starts[n++] = t; for (const s of steps) starts[n++] = t += s; startOff[++g] = n; }
    groupOff[i + 1] = g;
  });
  // Flat metres are exact enough over one city, and much faster than the sphere
  const mid = S ? stops.lat.reduce((a, b) => a + b, 0) / S : 0, ky = 111195, kx = ky * Math.cos((mid * Math.PI) / 180);
  const x = Float64Array.from(stops.lon, (v) => v * kx), y = Float64Array.from(stops.lat, (v) => v * ky);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < S; i++) { x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]); y0 = Math.min(y0, y[i]); y1 = Math.max(y1, y[i]); }
  const w = S ? Math.floor((x1 - x0) / BETWEEN) + 1 : 1, h = S ? Math.floor((y1 - y0) / BETWEEN) + 1 : 1, of = new Int32Array(S), head = new Int32Array(w * h).fill(-1), next = new Int32Array(S);
  for (let i = 0; i < S; i++) { of[i] = Math.floor((y[i] - y0) / BETWEEN) * w + Math.floor((x[i] - x0) / BETWEEN); next[i] = head[of[i]]; head[of[i]] = i; }
  return { file: { services: file.services, routes: file.routes }, stops, meta, size: S, count: P, route, off, stopsOf, may, groupOff, service, profile, startOff, starts, clock, slow, x, y, kx, ky, cell: { of, head, next, w, h }, sides: [null, null], work: null, slices: [] };
}

/** Bytes held in the typed arrays. */
export const weight = (net: Net) => {
  let n = 0; const add = (v: unknown) => { if (ArrayBuffer.isView(v)) n += v.byteLength; else if (v && typeof v === 'object' && v !== net.stops && v !== net.meta && v !== net.file) Object.values(v).forEach(add); };
  Object.values(net).forEach(add); return n;
};

function sideOf(net: Net, back: boolean): Side {
  const have = net.sides[+back]; if (have) return have;
  const { off, size: S, count: P, x, y, cell } = net, L = net.stopsOf.length;
  let stops = net.stopsOf, may = net.may;
  if (back) {
    stops = new Int32Array(L); may = new Uint8Array(L);
    for (let p = 0; p < P; p++) for (let i = off[p], j = off[p + 1] - 1; i < off[p + 1]; i++, j--) { stops[i] = net.stopsOf[j]; may[i] = (net.may[j] >> 1) | ((net.may[j] & 1) << 1); }
  }
  const atOff = new Int32Array(S + 1);
  for (let i = 0; i < L; i++) if (may[i] & CAN_BOARD) atOff[stops[i] + 1]++;
  for (let s = 0; s < S; s++) atOff[s + 1] += atOff[s];
  const atPat = new Int32Array(atOff[S]), atPos = new Int32Array(atOff[S]), fill = atOff.slice();
  for (let p = 0; p < P; p++) for (let i = off[p]; i < off[p + 1]; i++) if (may[i] & CAN_BOARD) { const k = fill[stops[i]]++; atPat[k] = p; atPos[k] = i - off[p]; }
  // From each stop, walk only to stops that offer something: the nearest place to board each pattern, and one further along
  // where the vehicle takes a detour that you can cut off on foot
  const seen = new Int32Array(P).fill(-1), place = new Int32Array(P), dist = new Int32Array(P), rideTo = (p: number, a: number, b: number) => { const o = back ? off[p + 1] - 1 : off[p], k = back ? -1 : 1; return Math.abs(net.slow[o + k * b] - net.slow[o + k * a]); }, walkOff = new Int32Array(S + 1); let walkTo = new Int32Array(S * 6), walkSec = new Int32Array(S * 6), n = 0;
  for (let s = 0; s < S; s++) {
    const near: [number, number][] = [], c = cell.of[s], cx = c % cell.w, cy = (c - cx) / cell.w;
    for (let gy = Math.max(0, cy - 1); gy <= Math.min(cell.h - 1, cy + 1); gy++) for (let gx = Math.max(0, cx - 1); gx <= Math.min(cell.w - 1, cx + 1); gx++) for (let q = cell.head[gy * cell.w + gx]; q >= 0; q = cell.next[q]) {
      if (atOff[q] === atOff[q + 1]) continue;
      const dx = x[q] - x[s], dy = y[q] - y[s], d = q === s ? -1 : dx * dx + dy * dy;
      if (d <= BETWEEN * BETWEEN) near.push([d, q]);
    }
    near.sort((a, b) => a[0] - b[0]);
    for (const [d, q] of near) {
      const far = d < 0 ? 0 : Math.round(Math.sqrt(d)); let useful = false;
      for (let k = atOff[q]; k < atOff[q + 1]; k++) {
        const p = atPat[k], i = atPos[k];
        if (seen[p] !== s) { seen[p] = s; place[p] = i; dist[p] = far; useful = true; } else if (i > place[p] && far - dist[p] < rideTo(p, place[p], i)) useful = true;
      }
      if (!useful) continue;
      if (n === walkTo.length) { const a = new Int32Array(n * 2), b = new Int32Array(n * 2); a.set(walkTo); b.set(walkSec); walkTo = a; walkSec = b; }
      walkTo[n] = q; walkSec[n++] = far;
    }
    walkOff[s + 1] = n;
  }
  return (net.sides[+back] = { back, stops, may, atOff, atPat, atPos, walkOff, walkTo: walkTo.slice(0, n), walkSec: walkSec.slice(0, n) });
}

/** Lays out every trip that runs in the hours after `zero` (before it when mirrored). */
function sliceOf(net: Net, back: boolean, zero: number, hours: number): Slice {
  const { groupOff, service, profile, startOff, starts, clock, off, count: P } = net, from = back ? zero - hours * HOUR : zero, to = back ? zero : zero + hours * HOUR;
  const days: { at: number; on: Uint8Array }[] = [];
  for (let date = addDays(cityDate(from), -1); ; date = addDays(date, 1)) {
    const at = serviceDayStart(date); if (at > to) break;
    const active = activeServices(net.meta, date); days.push({ at, on: Uint8Array.from(net.file.services, (s) => +active.has(s)) });
  }
  const firstLine = new Int32Array(P + 1), pattern: number[] = [], row: number[] = [], trips: number[] = []; let times = new Int32Array(1 << 18), used = 0; const gap = new Int32Array(off[P]).fill(INF);
  let order = new Float64Array(256), begin = new Float64Array(256), prof = new Int32Array(256), chain = new Int32Array(256);
  for (let p = 0; p < P; p++) {
    const n = off[p + 1] - off[p]; let m = 0;
    for (const { at, on } of days) for (let g = groupOff[p]; g < groupOff[p + 1]; g++) {
      if (!on[service[g]]) continue;
      const pr = profile[g], low = from - at - clock[pr + n - 1]; let lo = startOff[g], hi = startOff[g + 1]; const end = hi;
      while (lo < hi) { const k = (lo + hi) >> 1; if (starts[k] < low) lo = k + 1; else hi = k; }
      for (; lo < end && starts[lo] <= to - at; lo++) {
        if (m === order.length) { const grow = <T extends Float64Array | Int32Array>(a: T): T => { const b = new (a.constructor as any)(m * 2); b.set(a); return b; }; order = grow(order); begin = grow(begin); prof = grow(prof); chain = grow(chain); }
        begin[m] = at + starts[lo] - zero; prof[m] = pr; order[m] = (back ? -begin[m] - clock[pr + n - 1] : begin[m]) * 65536 + m; m++;
      }
    }
    if (m) {
      const sorted = order.subarray(0, m).sort(), last: number[] = [], size: number[] = [];
      for (let k = 0; k < m; k++) {
        const t = ((sorted[k] % 65536) + 65536) % 65536; let c = 0;
        // A trip joins the first line whose last trip stays ahead of it at every stop
        for (; c < last.length; c++) {
          const u = last[c], a = prof[t], b = prof[u], gap = back ? begin[u] - begin[t] : begin[t] - begin[u]; let ok = true;
          if (a === b) ok = gap >= 0; else if (back) { for (let i = 0; i < n && ok; i++) ok = gap >= clock[a + i] - clock[b + i]; } else for (let i = 0; i < n && ok; i++) ok = gap >= clock[b + i] - clock[a + i];
          if (ok) break;
        }
        chain[t] = c; last[c] = t; size[c] = (size[c] ?? 0) + 1;
      }
      while (used + m * n > times.length) { const b = new Int32Array(times.length * 2); b.set(times); times = b; }
      const at: number[] = []; let was = -1;
      for (const s of size) { pattern.push(p); row.push(used); trips.push(s); at.push(used); used += s * n; }
      for (let k = 0; k < m; k++) {
        const t = ((sorted[k] % 65536) + 65536) % 65536, c = chain[t], a = at[c], b = begin[t], pr = prof[t]; at[c] += n;
        if (back) for (let i = 0; i < n; i++) times[a + i] = -b - clock[pr + n - 1 - i]; else for (let i = 0; i < n; i++) times[a + i] = b + clock[pr + i];
        if (pr !== was) { was = pr; for (let i = 0, g = off[p]; i < n - 1; i++, g++) { const v = times[a + i + 1] - times[a + i]; if (v < gap[g]) gap[g] = v; } }
      }
    }
    firstLine[p + 1] = row.length;
  }
  return { back, zero, until: hours * HOUR, firstLine, pattern: Int32Array.from(pattern), row: Int32Array.from(row), trips: Int32Array.from(trips), times: times.slice(0, used), gap };
}

/** First trip of a line at or after `t` at place `i`; the number of trips when there is none. */
function seek(z: Slice, line: number, n: number, i: number, t: number, hi = z.trips[line]): number {
  const at = z.row[line] + i, times = z.times; let lo = 0;
  while (lo < hi) { const k = (lo + hi) >> 1; if (times[at + k * n] < t) lo = k + 1; else hi = k; }
  return lo;
}

function workOf(net: Net): Work {
  if (net.work) return net.work;
  const rounds = () => Array.from({ length: RIDES + 1 }, () => new Int32Array(net.size));
  return (net.work = { left: rounds(), wait: rounds(), lim: rounds(), ready: rounds(), readyLim: rounds(), line: rounds(), trip: rounds(), on: rounds(), off: rounds(), via: rounds(), egress: new Int32Array(net.size), queue: new Int32Array(net.count), stamp: new Int32Array(net.size) });
}

type Walk = [stop: number, seconds: number];
/** The least time still needed to the destination with up to j more vehicles, as if none ever had to be waited for: from
 *  getting off at a stop (left) and from standing at one (wait). Most of the city drops out of the search this way. */
function bounds(net: Net, d: Side, z: Slice, w: Work, egress: Walk[], pace: number) {
  const { off, count: P, size: S } = net, { stops, may, walkOff, walkTo, walkSec } = d, { firstLine, gap } = z;
  w.left[0].fill(INF); for (const [s, sec] of egress) w.left[0][s] = sec * pace;
  w.wait[0].fill(INF);
  for (let j = 1; j < RIDES; j++) {
    const from = w.left[j - 1], wait = w.wait[j], left = w.left[j]; wait.set(w.wait[j - 1]); left.set(from);
    for (let p = 0; p < P; p++) {
      if (firstLine[p] === firstLine[p + 1]) continue;
      let t = INF;
      for (let i = off[p + 1] - 1; i >= off[p]; i--) { const s = stops[i], can = may[i]; if (t < INF) { t += gap[i]; if (can & CAN_BOARD && t < wait[s]) wait[s] = t; } if (can & CAN_ALIGHT && from[s] < t) t = from[s]; }
    }
    for (let s = 0; s < S; s++) for (let a = walkOff[s]; a < walkOff[s + 1]; a++) { const v = wait[walkTo[a]] + walkSec[a] * pace + CHANGE; if (v < left[s]) left[s] = v; }
  }
}
/** One search for each start in `leave` (latest first), sharing what later starts already reached. Returns the trips that improve on them. */
function sweep(net: Net, d: Side, z: Slice, access: Walk[], egress: Walk[], leave: number[], pace: number): Ride[][] {
  const w = workOf(net), { off } = net, { stops, may } = d, { firstLine, row, trips, times } = z, found: Ride[][] = [];
  bounds(net, d, z, w, egress, pace);
  for (const a of [...w.lim, ...w.ready, ...w.readyLim, w.egress]) a.fill(INF);
  w.queue.fill(-1); w.stamp.fill(0);
  for (const [s, sec] of egress) w.egress[s] = sec * pace;
  const goal = new Array<number>(RIDES + 1).fill(INF), last = new Array<number>(RIDES + 1).fill(-1);
  let tick = 0;
  /** Whether being at stop `s` at `t` after k vehicles can still beat what is known. */
  const hopeful = (bound: Int32Array[], k: number, s: number, t: number) => { for (let j = k; j <= RIDES; j++) if (t + bound[j - k][s] < goal[j]) return true; return false; };
  for (const t0 of leave) {
    let marked: number[] = []; last.fill(-1);
    for (const [s, sec] of access) { const t = t0 + sec * pace; if (t < w.ready[0][s]) { w.ready[0][s] = t; for (const r of w.readyLim) if (t < r[s]) r[s] = t; marked.push(s); } }
    for (let k = 1; k <= RIDES && marked.length; k++) {
      const todo: number[] = [], ready = w.ready[k - 1], lim = w.lim[k], queue = w.queue;
      for (const s of marked) for (let a = d.atOff[s]; a < d.atOff[s + 1]; a++) { const p = d.atPat[a], q = queue[p]; if (firstLine[p] === firstLine[p + 1]) continue; if (q < 0) { queue[p] = d.atPos[a]; todo.push(p); } else if (d.atPos[a] < q) queue[p] = d.atPos[a]; }
      const reached: number[] = []; tick++;
      for (const p of todo) {
        const o = off[p], n = off[p + 1] - o, from = queue[p]; queue[p] = -1;
        for (let l = firstLine[p]; l < firstLine[p + 1]; l++) {
          const base = row[l], m = trips[l]; let trip = m, on = 0, at = 0;
          for (let i = from; i < n; i++) {
            const s = stops[o + i], can = may[o + i];
            if (trip < m && can & CAN_ALIGHT) {
              const t = times[at + i];
              if (t >= goal[k]) trip = m;
              else if (t < lim[s] && hopeful(w.left, k, s, t)) {
                for (let j = k; j <= RIDES && t < w.lim[j][s]; j++) w.lim[j][s] = t;
                w.line[k][s] = l; w.trip[k][s] = trip; w.on[k][s] = on; w.off[k][s] = i;
                if (w.stamp[s] !== tick) { w.stamp[s] = tick; reached.push(s); }
                const end = t + w.egress[s];
                if (end < goal[k]) { for (let j = k; j <= RIDES && end < goal[j]; j++) goal[j] = end; last[k] = s; }
              }
            }
            if (can & CAN_BOARD && ready[s] < goal[k] && (trip === m || (trip > 0 && ready[s] <= times[at - n + i]))) {
              const next = seek(z, l, n, i, ready[s], trip);
              if (next < trip) { trip = next; on = i; at = base + trip * n; }
            }
          }
        }
      }
      marked = [];
      if (k < RIDES) {
        const next = w.ready[k], bound = w.readyLim[k]; tick++;
        for (const s of reached) {
          const t = lim[s] + CHANGE;
          for (let a = d.walkOff[s]; a < d.walkOff[s + 1]; a++) {
            const q = d.walkTo[a], v = t + d.walkSec[a] * pace;
            if (v < bound[q] && hopeful(w.wait, k, q, v)) { next[q] = v; w.via[k][q] = s; for (let j = k; j <= RIDES && v < w.readyLim[j][q]; j++) w.readyLim[j][q] = v; if (w.stamp[q] !== tick) { w.stamp[q] = tick; marked.push(q); } }
          }
        }
      }
    }
    for (let k = 1; k <= RIDES; k++) if (last[k] >= 0) {
      const rides: Ride[] = [];
      for (let j = k, s = last[k]; j > 0; j--) {
        const l = w.line[j][s], p = z.pattern[l], n = off[p + 1] - off[p], on = w.on[j][s], to = w.off[j][s];
        rides.push(rideAt(z, l, w.trip[j][s], p, n, on, to)); s = j > 1 ? w.via[j - 1][stops[off[p] + on]] : -1;
      }
      found.push(z.back ? rides : rides.reverse());
    }
  }
  return found;
}

/** A trip of a line in real order and real time (seconds from the query's time), whichever way the search ran. */
function rideAt(z: Slice, line: number, trip: number, p: number, n: number, on: number, off: number): Ride {
  const t = Array.from(z.times.subarray(z.row[line] + trip * n, z.row[line] + (trip + 1) * n));
  return z.back ? { p, t: t.reverse().map((v) => -v), on: n - 1 - off, off: n - 1 - on } : { p, t, on, off };
}
/** Another trip of the same pattern: the last one at place `i` by `t`, or the first one from `t` on. */
function other(net: Net, z: Slice, p: number, i: number, t: number, latest: boolean): number[] | null {
  const n = net.off[p + 1] - net.off[p], at = z.back ? n - 1 - i : i, want = z.back ? -t : t; let best: number[] | null = null;
  for (let l = z.firstLine[p]; l < z.firstLine[p + 1]; l++) {
    const k = latest === z.back ? seek(z, l, n, at, want) : seek(z, l, n, at, want + 1) - 1;
    if (k < 0 || k >= z.trips[l]) continue;
    const r = rideAt(z, l, k, p, n, 0, 0).t;
    if (!best || (latest ? r[i] > best[i] : r[i] < best[i])) best = r;
  }
  return best;
}

const sheltered = (name: string) => /\b(station|terminal|go|loop)\b/i.test(name);

/** Same vehicles, better corners: gets on, changes and gets off where the walking is shortest for the time it costs. */
function settle(net: Net, rides: Ride[], access: Map<number, number>, egress: Map<number, number>, earliest: number, latest: number): Trip | null {
  let cost: number[] = [], back: [number, number][][] = [];
  const at = (r: Ride, i: number) => net.stopsOf[net.off[r.p] + i], can = (r: Ride, i: number) => net.may[net.off[r.p] + i];
  rides[0].t.forEach((t, i) => { const w = access.get(at(rides[0], i)); cost[i] = w === undefined || !(can(rides[0], i) & CAN_BOARD) || t - w < earliest ? INF : 2 * w - t; });
  let end = { cost: INF, on: -1, off: -1 };
  rides.forEach((r, j) => {
    const next = rides[j + 1], n = r.t.length, ahead: number[] = next ? new Array(next.t.length).fill(INF) : [], from: [number, number][] = [];
    let best = INF, on = -1;
    for (let i = 0; i < n; i++) {
      const s = at(r, i);
      if (best < INF && can(r, i) & CAN_ALIGHT) {
        if (!next) { const w = egress.get(s); if (w !== undefined && r.t[i] + w <= latest && best + r.t[i] + 2 * w < end.cost) end = { cost: best + r.t[i] + 2 * w, on, off: i }; }
        else for (let q = 0; q < next.t.length; q++) {
          const spare = next.t[q] - r.t[i] - CHANGE; if (spare < 0 || !(can(next, q) & CAN_BOARD)) continue;
          const u = at(next, q), dx = net.x[u] - net.x[s], dy = net.y[u] - net.y[s], d = u === s ? 0 : Math.round(Math.sqrt(dx * dx + dy * dy));
          if (d > BETWEEN || d > spare) continue;
          const c = best + d + (spare - d + CHANGE < TIGHT ? 60 : 0) - (sheltered(net.stops.name[u]) ? 30 : 0);
          if (c < ahead[q]) { ahead[q] = c; from[q] = [on, i]; }
        }
      }
      if (cost[i] < best) { best = cost[i]; on = i; }
    }
    back.push(from); cost = ahead;
  });
  if (end.cost >= INF) return null;
  const out = rides.map((r) => ({ ...r }));
  for (let j = rides.length - 1, on = end.on, off = end.off; j >= 0; j--) { out[j].on = on; out[j].off = off; if (j) [on, off] = back[j - 1][on]; }
  return measure(net, out, access, egress);
}

function measure(net: Net, rides: Ride[], access: Map<number, number>, egress: Map<number, number>): Trip {
  const at = (r: Ride, i: number) => net.stopsOf[net.off[r.p] + i], z = rides[rides.length - 1], walks = [access.get(at(rides[0], rides[0].on))!];
  let tight = 0;
  for (let j = 1; j < rides.length; j++) { const a = at(rides[j - 1], rides[j - 1].off), b = at(rides[j], rides[j].on), w = a === b ? 0 : Math.round(Math.hypot(net.x[a] - net.x[b], net.y[a] - net.y[b])); walks.push(w); if (rides[j].t[rides[j].on] - rides[j - 1].t[rides[j - 1].off] - w < TIGHT) tight++; }
  walks.push(egress.get(at(z, z.off))!);
  const walk = walks.reduce((a, b) => a + b, 0);
  // What a change and a minute's walk are worth in seconds of travel. Used to drop trips that buy nothing with their extra trouble
  return { rides, walks, walk, start: rides[0].t[rides[0].on] - walks[0], end: z.t[z.off] + walks[walks.length - 1], pain: 180 * (rides.length - 1) + walk / 2 + 120 * tight };
}

/** Waits at the start rather than on the way: the latest vehicles that still make the last one, then the first ones after that. */
function tighten(net: Net, z: Slice, rides: Ride[]): Ride[] {
  const out = rides.map((r) => ({ ...r })), gap = rides.map((r, j) => (j ? walkBetween(net, rides[j - 1], r) + CHANGE : 0));
  for (let j = out.length - 2; j >= 0; j--) { const n = out[j + 1], t = other(net, z, out[j].p, out[j].off, n.t[n.on] - gap[j + 1], true); if (t && t[out[j].on] > out[j].t[out[j].on]) out[j].t = t; }
  for (let j = 1; j < out.length; j++) { const b = out[j - 1], t = other(net, z, out[j].p, out[j].on, b.t[b.off] + gap[j], false); if (t && t[out[j].off] < out[j].t[out[j].off]) out[j].t = t; }
  return out;
}
function walkBetween(net: Net, a: Ride, b: Ride) { const s = net.stopsOf[net.off[a.p] + a.off], u = net.stopsOf[net.off[b.p] + b.on]; return s === u ? 0 : Math.round(Math.hypot(net.x[s] - net.x[u], net.y[s] - net.y[u])); }

function around(net: Net, p: Place, metres: number): Walk[] {
  const x = p.lon * net.kx, y = p.lat * net.ky, out: Walk[] = [];
  for (let s = 0; s < net.size; s++) { const dx = Math.abs(net.x[s] - x), dy = Math.abs(net.y[s] - y); if (dx <= metres && dy <= metres) { const d = Math.round(Math.sqrt(dx * dx + dy * dy)); if (d <= metres) out.push([s, d]); } }
  return out;
}

/** The minutes at which leaving gets you a vehicle you would otherwise miss, latest first. */
function minutes(net: Net, d: Side, z: Slice, access: Walk[], until: number, pace: number): number[] {
  const on = new Uint8Array(Math.floor(until / 60) + 1);
  for (const [s, sec] of access) for (let a = d.atOff[s]; a < d.atOff[s + 1]; a++) {
    const p = d.atPat[a], i = d.atPos[a], n = net.off[p + 1] - net.off[p], w = sec * pace;
    for (let l = z.firstLine[p]; l < z.firstLine[p + 1]; l++) for (let k = seek(z, l, n, i, w); k < z.trips[l]; k++) { const t = z.times[z.row[l] + k * n + i] - w; if (t > until) break; on[Math.floor(t / 60)] = 1; }
  }
  const out: number[] = []; for (let m = on.length - 1; m >= 0; m--) if (on[m]) out.push(m * 60);
  return out;
}

const HORIZON = [5, 30];
function slice(net: Net, back: boolean, zero: number, hours: number): Slice {
  const have = net.slices.find((z) => z.back === back && z.zero === zero && z.until >= hours * HOUR);
  if (have) return have;
  const z = sliceOf(net, back, zero, hours); net.slices = [z];
  return z;
}

/** Trips before any choosing: earliest arrivals for each start in the range and each number of vehicles. For tests too. */
export function search(net: Net, q: RouteQuery, metres = ACCESS): { trips: Trip[]; first: number } {
  const back = !!q.arriveBy, d = sideOf(net, back), a = around(net, q.from, metres), b = around(net, q.to, metres), access = new Map(a), egress = new Map(b), [src, dst] = back ? [b, a] : [a, b];
  if (!a.length || !b.length) return { trips: [], first: INF };
  for (const hours of HORIZON) {
    const z = slice(net, back, q.time, hours), one = sweep(net, d, z, src, dst, [0], 1);
    if (!one.length) continue;
    const lo = back ? -INF : 0, hi = back ? 0 : INF, tidy = (r: Ride[]) => { const t = tighten(net, z, r); return settle(net, t, access, egress, lo, hi) ?? measure(net, t, access, egress); };
    const firsts = one.map(tidy), first = Math.min(...one.map((r) => { const m = measure(net, r, access, egress); return back ? -m.start : m.end; }));
    // Past the first good start, look on for a while, so that hourly trains show the next one too
    const wait = Math.min(...firsts.map((t) => (back ? -t.end : t.start))), until = Math.min(hours * HOUR, Math.max(HOUR, wait + 75 * 60));
    const more = [1, SLOW].flatMap((pace) => sweep(net, d, z, src, dst, minutes(net, d, z, src, until, pace), pace));
    return { trips: [...firsts, ...more.map(tidy)], first };
  }
  return { trips: [], first: INF };
}

/** Leaves out what nobody would pick: a trip is dropped when another costs no more trouble and loses less time than that trouble is worth. */
function choose(all: Trip[], walkAll: number, back: boolean): Trip[] {
  const seen = new Set<string>(), key = (t: Trip) => t.rides.map((r) => `${r.p}:${r.t[r.on]}:${r.on}:${r.off}`).join();
  // Beside walking all the way, a ride has to get there sooner or save ten minutes on foot. Not when the walk is over half an hour:
  // then a slow bus is still what most people want
  const list = all.filter((t) => { const k = key(t); if (seen.has(k)) return false; seen.add(k); return t.walk < walkAll * 0.75 && (walkAll > STROLL || t.end - t.start < walkAll) && (walkAll > STROLL || (back ? -t.start : t.end) < walkAll || walkAll - t.walk >= 600); });
  // Time gained at one end makes up for some lost at the other. The end that was asked about counts most: leaving ten minutes
  // later is worth arriving one minute later, but arriving three minutes sooner is worth leaving a minute sooner
  const lost = (s: number, worth: number) => (s > 0 ? s : s / worth), beats = (a: Trip, b: Trip) => a.pain <= b.pain && lost(b.start - a.start, back ? 3 : 10) + lost(a.end - b.end, back ? 10 : 3) <= b.pain - a.pain;
  const kept = list.filter((t, i) => !list.some((u, j) => i !== j && beats(u, t) && (!beats(t, u) || j < i)));
  const quick = Math.min(...kept.map((t) => t.end - t.start));
  return kept.filter((t) => t.end - t.start <= quick * 2 + 1800).sort((a, b) => (back ? b.start - a.start || a.pain - b.pain : a.end - b.end || a.pain - b.pain));
}

export function route(net: Net, q: RouteQuery): Itinerary[] {
  const dx = (q.from.lon - q.to.lon) * net.kx, dy = (q.from.lat - q.to.lat) * net.ky, direct = Math.round(Math.hypot(dx, dy)), back = !!q.arriveBy;
  let { trips } = search(net, q);
  if (!trips.length) ({ trips } = search(net, q, ACCESS * 2.5));
  const per = new Map<string, number>(), out: Itinerary[] = [];
  for (const t of choose(trips, direct, back)) {
    // The next departures of the same trip are welcome, but not so many that they push out other ways to go
    const k = t.rides.map((r) => net.route[r.p]).join(), n = per.get(k) ?? 0;
    if (n < 3 && out.length < 12) { per.set(k, n + 1); out.push(itinerary(net, q, t)); }
  }
  // A walk of up to an hour and a half is still worth knowing about when no ride is sooner
  if (direct <= STROLL || (direct <= 5400 && !out.some((i) => (back ? i.start > q.time - direct : i.end < q.time + direct)))) {
    const start = back ? q.time - direct : q.time, a = here(q.from, start), b = here(q.to, start + direct);
    out.push({ start, end: start + direct, transfers: 0, walkSeconds: direct, walkMetres: direct * DETOUR, legs: [walkLeg(a, b, direct)] });
  }
  return out;
}

const here = (p: Place, time: number): LegStop => ({ name: p.name, stopId: '', lat: p.lat, lon: p.lon, time });
/** A straight line, because no street map is on the phone. */
const walkLeg = (from: LegStop, to: LegStop, metres: number): Leg => ({ mode: 'WALK', walk: true, start: from.time, end: to.time, distance: metres * DETOUR, line: [[from.lon, from.lat], [to.lon, to.lat]], from, to, via: [], routeId: '', routeShort: '', headsign: '', direction: '', color: '', textColor: '', agency: '', tripFrom: null, tripTo: null });

function itinerary(net: Net, q: RouteQuery, t: Trip): Itinerary {
  const legs: Leg[] = [], stopAt = (r: Ride, i: number): LegStop => { const s = net.stopsOf[net.off[r.p] + i]; return { name: net.stops.name[s], stopId: net.stops.id[s], lat: net.stops.lat[s], lon: net.stops.lon[s], time: q.time + r.t[i] }; };
  t.rides.forEach((r, j) => {
    const from = stopAt(r, r.on), to = stopAt(r, r.off), w = t.walks[j];
    if (w) { const a = j ? legs[legs.length - 1].to : here(q.from, from.time - w); legs.push(walkLeg(a, { ...from, time: a.time + w }, w)); }
    const via = r.t.slice(r.on + 1, r.off).map((_, i) => stopAt(r, r.on + 1 + i)), n = r.t.length - 1;
    legs.push({ mode: '', walk: false, start: from.time, end: to.time, distance: 0, line: [from, ...via, to].map((s) => [s.lon, s.lat]), from, to, via, routeId: net.file.routes[net.route[r.p]], routeShort: '', headsign: '', direction: '', color: '', textColor: '', agency: '', tripFrom: stopAt(r, 0), tripTo: stopAt(r, n) });
  });
  const w = t.walks[t.rides.length], z = legs[legs.length - 1].to;
  if (w) legs.push(walkLeg(z, here(q.to, z.time + w), w));
  return { start: q.time + t.start, end: q.time + t.end, transfers: t.rides.length - 1, walkSeconds: t.walk, walkMetres: t.walk * DETOUR, legs };
}
