// Where each agency publishes its official GTFS zip. Names, colours and credits are in src/lib/regions.ts.
//   least   fewer trips than this means a broken file, and the last good one is used instead
//   earlier official files the agency has already replaced, kept by the Mobility Database, by the time they were published
//   lrt     routes (by short name) that are light rail, whatever GTFS type the agency gives them
const METROLINX = 'https://assets.metrolinx.com/raw/upload/Documents/Metrolinx/Open%20Data/';
const ARCGIS = 'https://www.arcgis.com/sharing/rest/content/items/';
export const SOURCES = {
  ttc: { ckan: 'https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show?id=merged-gtfs-ttc-routes-and-schedules', least: 20000, lrt: ['5', '6'] },
  go: { url: METROLINX + 'GO-GTFS.zip', least: 1000 },
  up: { url: METROLINX + 'UP-GTFS.zip', least: 500 },
  yrt: { url: 'https://tirs.yrt.ca/google/google_transit.zip', least: 4000 },
  miway: { url: 'https://www.miapp.ca/GTFS/google_transit.zip', least: 4000 },
  brampton: { url: ARCGIS + 'a355aabd5a8c490186bdce559c9c75fb/data', least: 4000 },
  drt: { url: 'https://maps.durham.ca/OpenDataGTFS/GTFS_Durham_TXT.zip', least: 1500 },
  hsr: { url: 'https://opendata.hamilton.ca/GTFS-Static/google_transit.zip', least: 2500 },
  oakville: { url: ARCGIS + 'd78a1c1ad6a940009de8b68839a8f606/data', least: 1000 },
  milton: { url: 'https://metrolinx.tmix.se/gtfs/gtfs-milton.zip', least: 150 },
  burlington: { url: 'https://opendata.burlington.ca/gtfs-rt/GTFS_Data.zip', least: 700,
    // On 2 December Burlington replaced this one, valid until 9 January, with the next
    earlier: { '20261113T020509': 'https://files.mobilitydatabase.org/mdb-724/mdb-724-202611130205/mdb-724-202611130205.zip' } },
  cal: { url: 'https://data.calgary.ca/download/npk7-z3bj/application%2Fzip', least: 8000, lrt: ['201', '202'] },
};
