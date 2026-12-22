// Where each agency publishes its live feeds. Only these addresses are ever fetched: nothing a visitor sends becomes part of one.
export interface Source {
  url: string; /** Seconds to keep an answer. */ ttl: number;
  /** Cut down to the asked routes. Alerts and the subway are small and always sent whole. */
  filter?: true;
  /** Also keep trips that name no route: Calgary cancels trips that way. */
  loose?: true;
  /** Often published half-written, so a complete copy is kept for the other servers of the same data centre too. */
  cut?: true;
  /** Routes that a complete file always has by day. Calgary adds the CTrain last, from another system, and now and then without it. */
  must?: Set<string>;
}
const pair = (vehicles: string, trips: string, alerts?: string): [string, Source][] => [
  ['vehicles', { url: vehicles, ttl: 8, filter: true }], ['trips', { url: trips, ttl: 8, filter: true }],
  ...(alerts ? [['alerts', { url: alerts, ttl: 60 }] as [string, Source]] : []),
];
const TTC = 'https://gtfsrt.ttc.ca/', BRAMPTON = 'https://gtfs-rt-merge.prod.bt-cadavl.com/BramptonTransit/GTFS/merged_', HAMILTON = 'https://opendata.hamilton.ca/GTFS-RT/GTFS_', MILTON = 'https://metrolinx.tmix.se/gtfs-realtime-milton/', BURLINGTON = 'https://opendata.burlington.ca/gtfs-rt/GTFS_';
// Calgary answers with a redirect to a signed address that dies after five minutes, so always start here
const calgary = (id: string) => `https://data.calgary.ca/download/${id}/application%2Foctet-stream`;

// Maps, not objects: `__proto__` and `constructor` must be unknown names like any other
export const FEEDS = new Map<string, Map<string, Source>>([
  ['ttc', new Map([...pair(`${TTC}vehicles/position?format=binary`, `${TTC}trips/update?format=binary`, `${TTC}alerts/all?format=binary`), ['subway', { url: `${TTC}trips/subway?format=binary`, ttl: 5 }]])],
  ['yrt', new Map(pair('https://rtu.york.ca/gtfsrealtime/VehiclePositions', 'https://rtu.york.ca/gtfsrealtime/TripUpdates', 'https://storage.googleapis.com/transit-terminal-alerts-bucket-production/yrt.pb'))],
  ['miway', new Map(pair('https://www.miapp.ca/GTFS_RT/Vehicle/VehiclePositions.pb', 'https://www.miapp.ca/GTFS_RT/TripUpdate/TripUpdates.pb', 'https://www.miapp.ca/gtfs_rt/Alerts/Alerts.pb'))],
  ['brampton', new Map(pair(`${BRAMPTON}VehiclePosition.pb`, `${BRAMPTON}TripUpdate.pb`, `${BRAMPTON}Alert.pb`))],
  // Durham's alerts file was last written in August 2023
  ['drt', new Map(pair('https://drtonline.durhamregiontransit.com/gtfsrealtime/VehiclePositions', 'https://drtonline.durhamregiontransit.com/gtfsrealtime/TripUpdates'))],
  ['hsr', new Map(pair(`${HAMILTON}VehiclePositions.pb`, `${HAMILTON}TripUpdates.pb`, `${HAMILTON}ServiceAlerts.pb`))],
  ['milton', new Map(pair(`${MILTON}vehiclepositions.pb`, `${MILTON}tripupdates.pb`, `${MILTON}alerts.pb`))],
  ['burlington', new Map(pair(`${BURLINGTON}VehiclePositions.pb`, `${BURLINGTON}TripUpdates.pb`, `${BURLINGTON}ServiceAlerts.pb`))],
  // Its vehicles name no route, so that file (25 KB) goes out whole
  ['cal', new Map<string, Source>([['vehicles', { url: calgary('am7c-qe3u'), ttl: 8 }], ['trips', { url: calgary('gs4m-mdc2'), ttl: 8, filter: true, loose: true, cut: true, must: new Set(['201', '202']) }], ['alerts', { url: calgary('jhgn-ynqj'), ttl: 60 }]])],
]);
