// The cities to choose from and who runs their transit. Everything tied to one place or one agency starts here.
//
// Ids are unique across agencies: `yrt.098` is York Region's route 98. The TTC's ids carry no prefix, because favourites
// and links were saved that way before there was more than one agency.

export type Mode = 'bus' | 'streetcar' | 'lrt' | 'subway' | 'train';
export interface Agency {
  id: string; name: string; short: string;
  /** What its live feeds offer. None: the timetable only. */
  live: { vehicles?: true; trips?: true; alerts?: true };
  /** The badge colour where the schedule gives none. */
  color: string;
  /** The tag its ids carry in the shared planner (Transitous). It has no trips for York Region, only stops. */
  tag?: string;
  credit: { text: string; url: string };
}
export interface Region {
  id: 'gta' | 'calgary'; name: string; /** One line under the name when choosing */ about: string;
  tz: string; agencies: string[];
  /** west, south, east, north */ box: [number, number, number, number]; /** lon, lat */ centre: [number, number];
}

const list: Agency[] = [
  { id: 'ttc', name: 'Toronto Transit Commission', short: 'TTC', live: { vehicles: true, trips: true, alerts: true }, color: '#c81e1e', tag: 'ca-on-TTC', credit: { text: 'Contains information licensed under the Open Government Licence – Toronto.', url: 'https://open.toronto.ca/open-data-licence/' } },
  { id: 'go', name: 'GO Transit', short: 'GO', live: {}, color: '#00663a', tag: 'ca-on-Metrolinx-gotransit', credit: { text: 'Contains information licensed under the Open Government Licence – Ontario – Metrolinx.', url: 'https://assets.metrolinx.com/image/upload/v1663237565/Documents/Metrolinx/Open-Government-Licence-Ontario-Metrolinx.pdf' } },
  { id: 'up', name: 'UP Express', short: 'UP', live: {}, color: '#6b4a2b', tag: 'ca-on-UP-Express', credit: { text: 'Contains information licensed under the Open Government Licence – Ontario – Metrolinx.', url: 'https://assets.metrolinx.com/image/upload/v1663237565/Documents/Metrolinx/Open-Government-Licence-Ontario-Metrolinx.pdf' } },
  { id: 'yrt', name: 'York Region Transit', short: 'YRT', live: { vehicles: true, trips: true, alerts: true }, color: '#0b5fa5', tag: 'ca-on-York-Region-Transit', credit: { text: 'Contains public transit information made available under YRT’s Open Data Licence.', url: 'https://www.yrt.ca/about-yrt/open-data/' } },
  { id: 'miway', name: 'MiWay (Mississauga)', short: 'MiWay', live: { vehicles: true, trips: true, alerts: true }, color: '#b34700', tag: 'ca-on-MiWay', credit: { text: 'City of Mississauga open data, under its Terms of Use.', url: 'https://mississauga.maps.arcgis.com/sharing/rest/content/items/961c790805c14d8da258ec91bf4117e3/data' } },
  { id: 'brampton', name: 'Brampton Transit', short: 'Brampton', live: { vehicles: true, trips: true, alerts: true }, color: '#b3123a', tag: 'ca-on-Brampton-Transit', credit: { text: 'City of Brampton open data, CC BY.', url: 'https://brampton.maps.arcgis.com/home/item.html?id=a355aabd5a8c490186bdce559c9c75fb' } },
  { id: 'drt', name: 'Durham Region Transit', short: 'DRT', live: { vehicles: true, trips: true }, color: '#1b6e3c', tag: 'ca-on-Durham-Region-Transit', credit: { text: 'Contains public sector information made available under The Regional Municipality of Durham’s Open Data Licence.', url: 'https://www.durham.ca/regional-government/access-to-information/open-data/' } },
  { id: 'hsr', name: 'Hamilton Street Railway', short: 'HSR', live: { vehicles: true, trips: true, alerts: true }, color: '#7a4b00', tag: 'ca-on-Hamilton-Street-Railway', credit: { text: 'Contains public sector Data made available under the City of Hamilton’s Open Data Licence.', url: 'https://www.hamilton.ca/city-council/data-maps/open-data/open-data-licence-terms-and-conditions' } },
  { id: 'oakville', name: 'Oakville Transit', short: 'Oakville', live: {}, color: '#1f4e79', tag: 'ca-on-Oakville-Transit', credit: { text: 'Contains information licensed under the Open Government Licence – Town of Oakville.', url: 'https://www.oakville.ca/town-hall/plans-strategies/open-data/open-data-licence/' } },
  { id: 'milton', name: 'Milton Transit', short: 'Milton', live: { vehicles: true, trips: true }, color: '#00607a', tag: 'ca-on-Milton-Transit', credit: { text: 'Contains information licensed under the Open Government Licence – Milton.', url: 'https://discover-milton.hub.arcgis.com/pages/disclaimer-and-terms-of-use' } },
  { id: 'burlington', name: 'Burlington Transit', short: 'Burlington', live: { vehicles: true, trips: true, alerts: true }, color: '#00558c', credit: { text: 'City of Burlington open data, under its Terms of Use.', url: 'https://opendata.burlington.ca/opendata-terms-of-use/City%20of%20Burlington%20-%20Open%20Data%20Terms%20of%20Use.pdf' } },
  { id: 'cal', name: 'Calgary Transit', short: 'Calgary Transit', live: { vehicles: true, trips: true, alerts: true }, color: '#b0122b', tag: 'ca-Calgary-Transit', credit: { text: 'Contains information licensed under the Open Government Licence – City of Calgary.', url: 'https://data.calgary.ca/stories/s/Open-Calgary-Terms-of-Use/u45n-7awa' } },
];
export const AGENCIES: Record<string, Agency> = Object.fromEntries(list.map((a) => [a.id, a]));

export const REGIONS: Region[] = [
  { id: 'gta', name: 'Toronto area', about: 'TTC, GO, York Region, Mississauga, Brampton, Durham, Halton and Hamilton', tz: 'America/Toronto', agencies: ['ttc', 'go', 'up', 'yrt', 'miway', 'brampton', 'drt', 'hsr', 'oakville', 'milton', 'burlington'], box: [-80.45, 43.05, -78.3, 44.5], centre: [-79.3925, 43.6575] },
  // Alberta stopped changing its clocks in 2026 and stays at UTC-6. Phones without a recent update still have the old rule,
  // so the offset is written out ("+6" is how that zone name spells UTC-6)
  { id: 'calgary', name: 'Calgary', about: 'Calgary Transit buses and the CTrain', tz: 'Etc/GMT+6', agencies: ['cal'], box: [-114.45, 50.8, -113.7, 51.3], centre: [-114.0651, 51.0461] },
];

/** `yrt.098` → yrt. An id without a prefix is the TTC's. */
export const agencyOf = (id: string) => { const i = id.indexOf('.'); return i > 0 && AGENCIES[id.slice(0, i)] ? id.slice(0, i) : 'ttc'; };
/** The agency's own id, as its feeds write it. */
export const ownId = (id: string) => { const a = agencyOf(id); return a === 'ttc' ? id : id.slice(a.length + 1); };
/** Durham's file calls one stop "2241_merged_94460" and its live feed calls it "2241". */
export const oneStop = (agency: string, id: string) => (agency === 'drt' ? id.replace(/_merged_\d+$/, '') : id);
export const globalId = (agency: string, own: string) => (!own || agency === 'ttc' ? own : `${agency}.${own}`);
