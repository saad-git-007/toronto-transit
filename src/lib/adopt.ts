// Turns one agency's decoded feed into the app's common form: global ids, honest times, nobody else's buses.
import type { Alert, Feed, TripUpdate, Vehicle } from './gtfsrt.ts';
import { globalId, REGIONS } from './regions.ts';
import type { RouteInfo } from './schedule.ts';

/** What to look ids up with: an own route id or short name, and the route of a global trip id. */
export interface Find { route(own: string): string | undefined; tripRoute(globalTripId: string): string | undefined }

/** Calgary's live feeds leave the period off: "48" for the schedule's "48-20803". Its short names will not do, as MAX Orange is "MO" there and 303 here. */
const UNDATED = new Set(['cal']);
/** An extra bus on one of its trips has that trip's id with "#" and a number behind it.
 *  About eleven small towns share Milton's feed, and theirs also have a route 5. Only a trip of Milton's own proves a bus is Milton's. */
const SHARED = new Set(['milton']);
/** Calgary's vehicles name no route, so all of the city's come at once and only those on a known trip are of use. */
const ROUTELESS = new Set(['cal']);

/** The route ids to ask the server for, as this agency's live feed writes them. */
export function feedRoutes(agency: string, routes: RouteInfo[]): string[] {
  const own = routes.flatMap((r) => r.raw ?? [r.id]).map((x) => (UNDATED.has(agency) ? x.split('-')[0] : x));
  // The server refuses a whole list over one odd id
  return [...new Set(own)].filter((x) => /^[\w.-]{1,40}$/.test(x));
}

/** Clocks before this (2017) are broken: Calgary's vehicles nearly all say 1978. */
const SANE = 1_500_000_000;

export function adopt(agency: string, feed: Feed, find: Find, now = Date.now() / 1000): Feed {
  const g = (own: string) => globalId(agency, own), shared = SHARED.has(agency), strict = shared || ROUTELESS.has(agency);
  const [west, south, east, north] = REGIONS.find((r) => r.agencies.includes(agency))?.box ?? [-180, -90, 180, 90];
  const sane = (t: number) => t > SANE && t < now + 300;
  // A feed that does not say when it was made is as old as the newest report in it
  const timestamp = sane(feed.timestamp) ? feed.timestamp : [...feed.vehicles, ...feed.trips].reduce((m, x) => (sane(x.timestamp) && x.timestamp > m ? x.timestamp : m), 0);
  // An old but believable time is kept: that bus really has not reported for hours
  const at = (t: number) => (sane(t) ? t : timestamp);
  const route = (own: string, trip: string) => (shared ? find.tripRoute(trip) ?? find.tripRoute(trip.split('#')[0]) : (own && find.route(own)) || (trip && find.tripRoute(trip)) || g(own)) || '';

  // Some systems fill in 0 because they do not know the direction. Real buses never all face due north
  const compass = feed.vehicles.length < 3 || feed.vehicles.some((v) => v.bearing);
  const vehicles: Vehicle[] = [];
  for (const v of feed.vehicles) {
    if (!(v.lon >= west && v.lon <= east && v.lat >= south && v.lat <= north)) continue;
    const tripId = g(v.tripId), routeId = route(v.routeId, tripId);
    if (strict && !routeId) continue;
    vehicles.push({ ...v, id: g(v.id), tripId, routeId, stopId: g(v.stopId), timestamp: at(v.timestamp), bearing: compass && v.bearing !== null && v.bearing >= 0 && v.bearing <= 360 ? v.bearing % 360 : null });
  }

  const trips: TripUpdate[] = [];
  for (const t of feed.trips) {
    const tripId = g(t.tripId), routeId = route(t.routeId, tripId), last = Math.max(0, ...t.stops.map((s) => s.leaves ?? s.time));
    // Some trips stay in the feed long after they ended; the TTC's Line 6 has kept the same ones for weeks
    if (!tripId || (strict && !routeId) || (last && timestamp - last > 3600)) continue;
    trips.push({ ...t, tripId, routeId, vehicleId: g(t.vehicleId), timestamp: at(t.timestamp), stops: t.stops.map((s) => ({ ...s, stopId: g(s.stopId) })) });
  }

  // Nothing in a shared feed's alert says whose route 5 it means
  return { timestamp, vehicles, trips, alerts: shared ? [] : feed.alerts.map((a) => adoptAlert(a, g, find)) };
}

// The text and the kind of alert stay as sent: alerts.ts reads those
function adoptAlert(a: Alert, g: (own: string) => string, find: Find): Alert {
  const entities = a.entities.map((e) => ({ route: e.route && (find.route(e.route) ?? g(e.route)), stop: g(e.stop), trip: g(e.trip) }));
  const all = (k: 'route' | 'stop' | 'trip') => [...new Set(entities.map((e) => e[k]).filter(Boolean))];
  return { ...a, id: g(a.id), entities, routes: all('route'), stops: all('stop'), trips: all('trip') };
}
