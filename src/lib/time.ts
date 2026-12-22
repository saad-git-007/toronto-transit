// The chosen city's time without a library. GTFS counts seconds from "noon minus 12 hours" of the service day,
// which is midnight except on the two days a year the clocks change.
const make = (timeZone: string) => ({
  parts: new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  clock: new Intl.DateTimeFormat('en-CA', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }),
});
let zone = make('America/Toronto');
/** Sets the city's time zone. Called once, before anything asks for a time. */
export function setZone(timeZone: string) { zone = make(timeZone); starts.clear(); }

const fields = (epoch: number) => {
  const o: Record<string, number> = {};
  for (const p of zone.parts.formatToParts(epoch * 1000)) if (p.type !== 'literal') o[p.type] = +p.value;
  return o;
};

/** The city's calendar date of an epoch second, as YYYYMMDD. */
export function cityDate(epoch: number): string {
  const f = fields(epoch);
  return `${f.year}${String(f.month).padStart(2, '0')}${String(f.day).padStart(2, '0')}`;
}

/** Hour of day in the city, 0 to 23. */
export const cityHour = (epoch: number) => fields(epoch).hour;

const starts = new Map<string, number>();
/** Epoch second that GTFS time 00:00:00 refers to on a service date. */
export function serviceDayStart(date: string): number {
  let v = starts.get(date);
  if (v !== undefined) return v;
  const y = +date.slice(0, 4), m = +date.slice(4, 6), d = +date.slice(6, 8);
  const guess = Date.UTC(y, m - 1, d, 18) / 1000; // about noon anywhere in Canada
  const noon = guess + (12 - fields(guess).hour) * 3600;
  v = noon - 12 * 3600; // 12 hours of elapsed time, not midnight on the clock
  starts.set(date, v);
  return v;
}

export function addDays(date: string, n: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8) + n));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

/** 0 = Monday, the order of the GTFS calendar columns. */
export const weekday = (date: string) => (new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8))).getUTCDay() + 6) % 7;

/** 9:42 pm */
export const clock = (epoch: number) => zone.clock.format(epoch * 1000).replace(/\./g, '').replace(/\s?([ap])\s?m/i, (_, a) => `\u00a0${a.toLowerCase()}m`);
