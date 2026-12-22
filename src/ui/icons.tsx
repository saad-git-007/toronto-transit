
const P: Record<string, string> = {
  home: 'M3 11 12 4l9 7M5.5 9.5V20h13V9.5M10 20v-5h4v5', near: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 17h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7', alert: 'M12 4 2.8 20h18.4L12 4ZM12 10v4.5M12 17.3v.1',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM16.2 16.2 21 21', star: 'm12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.600 9.700l5.800-.8L12 3.600Z',
  back: 'M15 5l-7 7 7 7', swap: 'M7 4v15M7 4 3.500 7.500M7 4l3.500 3.500M17 20V5M17 20l-3.500-3.500M17 20l3.500-3.500', walk: 'M13 5.500a1.600 1.600 0 1 0 0-3.200 1.600 1.600 0 0 0 0 3.200ZM9 21l2.500-6.500L9.500 12l1-5 3 1 1.500 3 3 1.200M10.500 7 7 9l-.5 3.500M12 14.500l3 2.500 1 4',
  live: 'M12 13.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM8 16a5.600 5.600 0 0 1 0-8M16 8a5.600 5.600 0 0 1 0 8M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7.500V12l3 2',
  here: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM12 2v3M12 19v3M2 12h3M19 12h3M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z', work: 'M4 8h16v11H4V8ZM9 8V5h6v3M4 13h16', pin: 'M12 21s7-6.200 7-11.500A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21Z', map: 'm9 4-6 2.500V20l6-2.500 6 2.500 6-2.500V4l-6 2.500L9 4ZM9 4v13.500M15 6.500V20',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400ZM9 19.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400Z', info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5.500M12 7.700v.1', check: 'm5 12.500 4.500 4.500L19 7.500', close: 'M6 6l12 12M18 6 6 18',
  go: 'M9 5l7 7-7 7', trash: 'M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13', refresh: 'M20 12a8 8 0 1 1-2.400-5.700M20 4v4.500h-4.500', people: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.500 19c.4-3.300 2.600-5 5.500-5s5.100 1.700 5.500 5M16 5.300a3 3 0 0 1 0 5.500M17.500 14.300c1.800.7 2.800 2.300 3 4.700', flag: 'M6 21V4M6 5h11l-2 3.500 2 3.500H6',
};
/** Seen from the front and filled in, like the signs at a stop. */
export const SOLID: Record<string, string> = {
  bus: 'M6.6 2h10.8A3.6 3.6 0 0 1 21 5.6v11.6a2 2 0 0 1-1 1.7v1.9a1.2 1.2 0 0 1-1.2 1.2h-1.1a1.2 1.2 0 0 1-1.2-1.2v-1.6h-9v1.6A1.2 1.2 0 0 1 6.3 22H5.2A1.2 1.2 0 0 1 4 20.8v-1.9a2 2 0 0 1-1-1.7V5.6A3.6 3.6 0 0 1 6.6 2ZM8.7 3.7a.75.75 0 0 0 0 1.5h6.6a.75.75 0 0 0 0-1.5ZM6.2 6.9a1 1 0 0 0-1 1v4.7a1 1 0 0 0 1 1h11.6a1 1 0 0 0 1-1V7.9a1 1 0 0 0-1-1ZM7.1 15.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6ZM16.9 15.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6ZM1.3 7.6a.8.8 0 0 1 .8.8v2.9a.8.8 0 0 1-1.6 0V8.4a.8.8 0 0 1 .8-.8ZM22.7 7.6a.8.8 0 0 1 .8.8v2.9a.8.8 0 0 1-1.6 0V8.4a.8.8 0 0 1 .8-.8Z',
  train: 'M8 2h8a4.5 4.5 0 0 1 4.5 4.5v8a4 4 0 0 1-4 4h-9a4 4 0 0 1-4-4v-8A4.5 4.5 0 0 1 8 2ZM7 6a1.2 1.2 0 0 0-1.2 1.2v3.3a1 1 0 0 0 1 1h4.4V6ZM12.8 6v5.5h4.4a1 1 0 0 0 1-1V7.2A1.2 1.2 0 0 0 17 6ZM7.7 13.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6ZM16.3 13.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6ZM6.4 19.6h2.7L7.3 22H4.6ZM14.9 19.6h2.7l1.8 2.4h-2.7Z',
};
export function Icon({ n, size = 22, fill, ...rest }: { n: keyof typeof P | string; size?: number; fill?: boolean } & { class?: string }) {
  if (SOLID[n]) return <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true" {...rest}><path fill-rule="evenodd" d={SOLID[n]} /></svg>;
  return <svg viewBox="0 0 24 24" width={size} height={size} fill={fill ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...rest}><path d={P[n]} /></svg>;
}
const raw = (n: string) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="${SOLID[n]}"/></svg>`;
export const busSvg = raw('bus'), trainSvg = raw('train');
