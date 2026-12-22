import { describe, expect, it } from 'vitest';
import { baseName, rankPlaces, searchLandmarks, searchStops } from '../src/lib/places.ts';
import type { Stop } from '../src/lib/stops.ts';

const at = (name: string, lat = 43.7, lon = -79.4, detail = '') => ({ name, lat, lon, detail });
const stop = (id: string, name: string, lat: number, lon: number, routes = ['1'], code = ''): Stop => ({ id, code, name, lat, lon, routes, wheelchair: false });
describe('place search', () => {
  it('puts the place that was typed before one that shares a word', () => { expect(rankPlaces('York University', [at('55 University', 43.647, -79.384), at('York University', 43.775, -79.509), at('York University Map', 43.774, -79.507)]).map((p) => p.name)).toEqual(['York University', 'York University Map', '55 University']); });
  it('prefers the airport to the hotels named after it', () => { expect(rankPlaces('Calgary Airport', [at('Super 8 Calgary Airport', 51.08), at('Westin Calgary Airport', 51.138), at('Calgary International Airport', 51.097)])[0].name).toBe('Calgary International Airport'); });
  it('reads the city in an address as part of the detail', () => { expect(rankPlaces('789 Yonge Street, Toronto', [at('789 Yonge Street', 43.671, -79.386, 'Toronto'), at('789 Yonge Street', 44.2, -79.4, 'Barrie')])[0].detail).toBe('Toronto'); });
  it('lists one place once', () => { expect(rankPlaces('Union Station', [at('Union Station', 43.645, -79.38), at('Union Station - Northbound Platform', 43.6455, -79.3805)])).toHaveLength(1); });
  it.each([['Ossington Station - Westbound Platform', 'Ossington Station'], ['Cooksville GO Station Platform 4', 'Cooksville GO Station'], ['Tuscany Station, northbound', 'Tuscany Station'], ['Dundas West Station at Bay 4', 'Dundas West Station'], ['Yonge / Clark', 'Yonge / Clark']])('%s', (a, b) => { expect(baseName(a)).toBe(b); });
  const stops = [stop('a', 'Ossington Station - Westbound Platform', 43.662, -79.426, ['2']), stop('b', 'Ossington Station - Eastbound Platform', 43.6621, -79.4262, ['2']), stop('c', 'Ossington Ave at Dundas St West', 43.6495, -79.4205, ['63'], '5962'), stop('yrt.1', 'Vaughan Mills Terminal Platform 1', 43.825, -79.538, ['yrt.020']), stop('yrt.2', 'Vaughan Mills Terminal Platform 2', 43.8251, -79.5381, ['yrt.085'])];
  it('joins the platforms of a station', () => { expect(searchStops(stops, 'ossington station')).toMatchObject([{ name: 'Ossington Station', detail: 'TTC, 2 stops' }]); });
  it('finds a stop by its corner in either order and by its number', () => { expect(searchStops(stops, 'dundas and ossington')[0]).toMatchObject({ stopId: 'c' }); expect(searchStops(stops, '5962')[0]).toMatchObject({ stopId: 'c', detail: 'TTC stop 5962' }); });
  it('knows York Region', () => { expect(searchStops(stops, 'vaughan mills')).toMatchObject([{ name: 'Vaughan Mills Terminal', detail: 'YRT, 2 stops' }]); });
  it('reads Ave, Av and Avenue, and 16th and 16, as the same', () => {
    const l = [stop('yrt.9', '16th Av / Leslie St', 43.86, -79.39), stop('cal.1', '17 Av SW at 4 St SW, eastbound', 51.03, -114.07), stop('cal.2', '17 Av SW at 45 St SW, eastbound', 51.03, -114.15)];
    expect(searchStops(l, '16th ave and leslie').map((s) => s.name)).toEqual(['16th Av / Leslie St']); expect(searchStops(l, '16 avenue leslie street')).toHaveLength(1);
    expect(searchStops(l, '17 ave sw and 4 st sw').map((s) => s.name)).toEqual(['17 Av SW at 4 St SW']); expect(searchStops(l, '17 ave sw at 4')).toHaveLength(2); // still typing
  });
  it.each([['gta', 'pearson', 'Toronto Pearson Airport, Terminal 1'], ['gta', 'Toronto Pearson International Airport', 'Toronto Pearson Airport, Terminal 1'], ['gta', 'humber colege', 'Humber Polytechnic, North Campus'], ['gta', 'oakville hospital', 'Oakville Trafalgar Memorial Hospital'], ['calgary', 'calgary airport', 'Calgary International Airport'], ['calgary', 'u of c', 'University of Calgary']])('knows main places without a connection: %s, %s', (city, typed, name) => { expect(rankPlaces(typed, searchLandmarks(city, typed))[0].name).toBe(name); });
  it('puts a station and a hospital before a shop of the same name, and an address before both', () => {
    expect(rankPlaces('union', [{ ...at('Union'), pull: -1 }, { ...at('Union Station', 43.645), pull: 1.7 }])[0].name).toBe('Union Station');
    expect(rankPlaces('sickkids', [at('SickKids', 43.855, -79.437), ...searchLandmarks('gta', 'sickkids')])[0].name).toBe('SickKids Hospital');
    expect(rankPlaces('100 Queen Street West', [{ ...at('Queen Station', 43.65), pull: 1.7 }, at('1000 Queen Street West', 43.64), at('100 Queen Street West', 43.653)])[0].name).toBe('100 Queen Street West');
  });
  it('keeps the way to the terminal, not the middle of the runways', () => { const l = rankPlaces('pearson international airport', [{ ...at('Toronto Pearson International Airport', 43.677, -79.665), pull: 1.2 }, ...searchLandmarks('gta', 'pearson international airport')]); expect(l[0].lon).toBeCloseTo(-79.613, 2); expect(l.filter((p) => p.lon < -79.65)).toEqual([]); });
});
