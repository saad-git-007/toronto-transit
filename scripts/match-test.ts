// Stage 1: does a planned trip lead to the right live vehicle?
//   npm run stage1              twenty trips leaving now (with live vehicles) plus the same trips at other times of the week
//   npm run stage1 -- --now     only the trips leaving now
// The matcher sees the route, both stops and the boarding time. The judge then uses facts the matcher never saw:
// where and when the whole trip starts and ends, according to the planner.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { decodeFeed } from '../src/lib/gtfsrt.ts';
import { matchLeg, type Match } from '../src/lib/match.ts';
import { geocode, plan, type Itinerary, type Leg } from '../src/lib/planner.ts';
import { tripStops, type Meta, type RouteFile } from '../src/lib/schedule.ts';
import { addDays, serviceDayStart, cityDate, weekday } from '../src/lib/time.ts';
import { stopIndex } from '../src/lib/stops.ts';

const agent = { headers: { 'User-Agent': 'toronto-transit-prototype/0.1' } };
const read = (f: string) => JSON.parse(readFileSync(`public/data/gta/${f}`, 'utf8'));
const meta: Meta = read('meta.json'), stops = stopIndex(read('stops.json'));
const files = new Map<string, RouteFile | null>();
const route = (id: string) => { if (!files.has(id)) { try { files.set(id, read(`route/${id}.json`)); } catch { files.set(id, null); } } return files.get(id)!; };
const p = (name: string, lat: number, lon: number) => ({ name, lat, lon });

// Public places spread over the city, chosen so that most trips need a bus or streetcar
const TRIPS = [
  [p('High Park', 43.6465, -79.4637), p('Distillery District', 43.6503, -79.3596)],
  [p('Liberty Village', 43.6380, -79.4200), p('St Lawrence Market', 43.6487, -79.3716)],
  [p('Trinity Bellwoods', 43.6476, -79.4139), p('Riverdale Park', 43.6696, -79.3570)],
  [p('The Beaches', 43.6708, -79.2966), p('Kensington Market', 43.6547, -79.4005)],
  [p('Leslieville', 43.6627, -79.3340), p('Toronto Western Hospital', 43.6534, -79.4056)],
  [p('Dufferin Mall', 43.6561, -79.4353), p('Exhibition Place', 43.6353, -79.4187)],
  [p('Jane and Finch', 43.7573, -79.5178), p('York University', 43.7735, -79.5019)],
  [p('Humber College North', 43.7290, -79.6070), p('Yorkdale', 43.7255, -79.4523)],
  [p('Weston Village', 43.7010, -79.5170), p('Stockyards', 43.6737, -79.4720)],
  [p('Mimico', 43.6166, -79.4960), p('Sherway Gardens', 43.6115, -79.5570)],
  [p('Long Branch', 43.5920, -79.5440), p('CNE Dufferin Gate', 43.6350, -79.4260)],
  [p('Sunnybrook Hospital', 43.7220, -79.3760), p('Ontario Science Centre', 43.7164, -79.3389)],
  [p('Don Mills Centre', 43.7343, -79.3445), p('Fairview Mall', 43.7780, -79.3440)],
  [p('Scarborough Town Centre', 43.7756, -79.2577), p('U of T Scarborough', 43.7845, -79.1870)],
  [p('Malvern', 43.8060, -79.2170), p('Agincourt Mall', 43.7850, -79.2790)],
  [p('Cliffside', 43.7110, -79.2480), p('Warden and Eglinton', 43.7270, -79.2920)],
  [p('Bathurst and Steeles', 43.7920, -79.4460), p('North York Centre', 43.7680, -79.4130)],
  [p('Lawrence Park', 43.7250, -79.4020), p('Baycrest', 43.7300, -79.4340)],
  [p('Forest Hill Village', 43.6890, -79.4120), p('Casa Loma', 43.6780, -79.4094)],
  [p('Wychwood Barns', 43.6800, -79.4240), p('Earlscourt Park', 43.6757, -79.4520)],
] as const;

const now = Math.floor(Date.now() / 1000), today = cityDate(now);
const next = (wd: number, h: number, m: number) => { let d = addDays(today, 1); while (weekday(d) !== wd) d = addDays(d, 1); return serviceDayStart(d) + h * 3600 + m * 60; };
const tomorrow = addDays(today, 1), at = (h: number, m: number) => serviceDayStart(tomorrow) + h * 3600 + m * 60;
const SLOTS: [string, number | undefined][] = [['now', undefined], ...(process.argv.includes('--now') ? [] : [['tomorrow 08:10', at(8, 10)], ['tomorrow 17:20', at(17, 20)], ['Sunday 14:00', next(6, 14, 0)]] as [string, number][])];

type Verdict = 'right' | 'wrong' | 'flagged' | 'missing';
interface Row { slot: string; trip: string; route: string; leg: Leg; match: Match; verdict: Verdict; live: 'vehicle' | 'prediction' | 'none' | '-'; surface: boolean; why: string }

/** Judged on evidence the matcher did not use. */
function judge(leg: Leg, m: Match, file: RouteFile): { verdict: Verdict; why: string } {
  if (!m.call) return { verdict: 'missing', why: m.reason };
  const all = tripStops(file, m.call.tripId, m.call.date), a = all[0], z = all[all.length - 1];
  const dStart = Math.abs(a.time - leg.tripFrom!.time), dEnd = Math.abs(z.time - leg.tripTo!.time);
  const same = a.stopId === leg.tripFrom!.stopId && z.stopId === leg.tripTo!.stopId && dStart <= 60 && dEnd <= 60;
  if (m.level === 'sure') return same ? { verdict: 'right', why: '' } : { verdict: 'wrong', why: `starts ${a.stopId}/${leg.tripFrom!.stopId} ${dStart}s apart, ends ${z.stopId}/${leg.tripTo!.stopId} ${dEnd}s apart` };
  return { verdict: 'flagged', why: `${m.reason} (${m.off}s off, ${same ? 'same' : 'different'} trip)` };
}

const get = async (path: string) => decodeFeed(new Uint8Array(await (await fetch(`https://gtfsrt.ttc.ca/${path}?format=binary`)).arrayBuffer()));
const rows: Row[] = [], failed: string[] = [];
const itineraries: { slot: string; name: string; list: Itinerary[] }[] = [];
const [vehicles, updates, subway] = await Promise.all([get('vehicles/position'), get('trips/update'), get('trips/subway')]);
const onTrip = new Set(vehicles.vehicles.filter((v) => v.tripId).map((v) => v.tripId));
const predicted = new Map([...updates.trips, ...subway.trips].map((t) => [t.tripId, t]));

const jobs = SLOTS.flatMap(([slot, time]) => TRIPS.map(([from, to]) => ({ slot, time, from, to })));
// One request at a time: gentle on a volunteer-run service, and faster than three, which it slows down
await Promise.all([0].map(async () => {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const name = `${j.from.name} → ${j.to.name}`;
    try { itineraries.push({ slot: j.slot, name, list: await plan({ from: j.from, to: j.to, time: j.time }, undefined, agent) }); }
    catch (e) { failed.push(`${j.slot} ${name}: ${e}`); }
  }
}));
for (const { slot, name, list } of itineraries) {
  const seen = new Set<string>();
  for (const it of list.slice(0, 4)) for (const leg of it.legs) {
    if (leg.walk) continue;
    const key = `${leg.routeId}|${leg.from.stopId}|${leg.start}`;
    if (seen.has(key)) continue; // the same bus in two options counts once
    seen.add(key);
    const file = route(leg.routeId), surface = !['1', '2', '4', '5', '6'].includes(leg.routeId);
    const match: Match = file ? matchLeg(leg, meta, file, stops) : { level: 'none', call: null, off: 0, nearby: [], reason: 'Route is not in the schedule' };
    const v = file ? judge(leg, match, file) : { verdict: 'missing' as const, why: match.reason };
    const id = match.call?.tripId || '';
    rows.push({ slot, trip: name, route: leg.routeShort, leg, match, ...v, surface, live: slot !== 'now' || leg.start - now > 30 * 60 ? '-' : onTrip.has(id) ? 'vehicle' : predicted.has(id) ? 'prediction' : 'none' });
  }
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const count = (r: Row[], v: Verdict) => r.filter((x) => x.verdict === v).length;
const line = (label: string, r: Row[]) => `| ${label} | ${r.length} | ${count(r, 'right')} | ${count(r, 'wrong')} | ${count(r, 'flagged')} | ${count(r, 'missing')} | ${pct(count(r, 'right'), r.length)} |`;
const surface = rows.filter((r) => r.surface), soon = rows.filter((r) => r.live !== '-');
const tally = (r: Row[]) => `${r.filter((x) => x.live === 'vehicle').length} with a vehicle on the trip, ${r.filter((x) => x.live === 'prediction').length} with a prediction only, ${r.filter((x) => x.live === 'none').length} with nothing live, of ${r.length}`;

const ADDRESSES = ['100 Queen St W', '1 Austin Terrace', '789 Yonge Street', '2075 Bayview Ave', '55 Mill St', '4700 Keele Street', '1265 Military Trail', 'Dufferin Mall', 'Pearson Airport', 'Kipling Station'];
const found: string[] = [];
for (const a of ADDRESSES) { try { const [f] = await geocode(a, undefined, agent); found.push(`| ${a} | ${f ? `${f.name}${f.detail ? `, ${f.detail}` : ''} | ${f.lat.toFixed(4)}, ${f.lon.toFixed(4)}` : 'nothing | '} |`); } catch (e) { found.push(`| ${a} | error: ${e} | |`); } }

const report = `# Stage 1: trip matching

Run ${new Date().toISOString()} · TTC schedule ${meta.feeds.ttc.version} (${meta.feeds.ttc.start} to ${meta.feeds.ttc.end}) · ${itineraries.length} searches, ${failed.length} failed

"Right" means the matched TTC trip also starts and ends at the same stops and minutes as the planner's trip. The matcher does not see those facts.

| Legs | Total | Right | Wrong | Flagged unsure | No match | Right |
|---|---|---|---|---|---|---|
${line('**Bus and streetcar, all times**', surface)}
${SLOTS.map(([s]) => line(`Bus and streetcar, ${s}`, surface.filter((r) => r.slot === s))).join('\n')}
${line('Subway and LRT, all times', rows.filter((r) => !r.surface))}

Leaving within 30 minutes:
- Bus and streetcar: ${tally(soon.filter((r) => r.surface))}
- Subway and LRT: ${tally(soon.filter((r) => !r.surface))}

## Legs that were not a plain "right"
${rows.filter((r) => r.verdict !== 'right').slice(0, 60).map((r) => `- ${r.verdict}: ${r.route} from ${r.leg.from.name} (${r.slot}, ${r.trip}). ${r.why}`).join('\n') || 'None.'}

## Address search
| Typed | First result | Position |
|---|---|---|
${found.join('\n')}
${failed.length ? `\n## Failed searches\n${failed.map((f) => `- ${f}`).join('\n')}\n` : ''}`;
mkdirSync('docs', { recursive: true });
writeFileSync(`docs/stage1-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}.md`, report);
console.log(report);
