// Asking the phone where it is, without waiting for ever. Chrome on an iPhone may never answer at all when iOS keeps
// the location from it, neither with a position nor with an error (github.com/mapbox/mapbox-gl-js/issues/12531).
export interface Spot { lat: number; lon: number; accuracy: number }
/** `blocked`: not allowed. `silent`: no answer, or the phone is still asking you. `unknown`: allowed, but no position. */
export type Answer = Spot | 'blocked' | 'silent' | 'unknown';

/** A good position first. If the phone has none in time, a rough one will do. One that arrives after `silent` goes to `late`. */
export function ask(geo: Pick<Geolocation, 'getCurrentPosition'>, fresh: boolean, late: (s: Spot) => void): Promise<Answer> {
  return new Promise((done) => {
    let over = false, guard: ReturnType<typeof setTimeout>;
    const end = (a: Answer) => { clearTimeout(guard); if (over) { if (typeof a === 'object') late(a); return; } over = true; done(a); };
    const attempt = (rough: boolean) => {
      const timeout = rough ? 12000 : 8000; clearTimeout(guard); if (!over) guard = setTimeout(() => end('silent'), timeout + 2000);
      geo.getCurrentPosition((p) => end({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }), (e) => (e.code === 1 ? end('blocked') : rough ? end('unknown') : attempt(true)),
        { enableHighAccuracy: !rough, timeout, maximumAge: rough ? 60000 : fresh ? 0 : 30000 });
    };
    attempt(false);
  });
}

/** Where to allow it. On an iPhone each browser needs iOS's own permission first, which a website cannot ask for again. */
export function stepsFor(ua: string, touch: boolean): { app: string; phone: string; steps: string[]; also?: string } {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch), app = /CriOS|Chrome\//.test(ua) && !/Edg|OPR|SamsungBrowser/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Edg/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /GSA\//.test(ua) ? 'Google' : ios || /Safari\//.test(ua) && !/OPR/.test(ua) ? 'Safari' : 'Your browser';
  if (ios) {
    const name = app === 'Safari' ? 'Safari Websites' : app, phone = /iPad|Macintosh/.test(ua) ? 'iPad' : 'iPhone';
    return { app, phone, steps: [`Open your ${phone}'s Settings, then Privacy & Security, then Location Services.`, `Check that Location Services is on, then tap ${name}.`, 'Choose While Using the App and turn on Precise Location.', 'Come back here and tap Try again.'],
      also: app === 'Safari' ? "Already on? Open Safari's page menu beside the address, then Website Settings, and set Location to Allow." : 'Already on? Choose Never, then While Using the App again.' };
  }
  if (/Android/.test(ua)) return { app, phone: 'phone', steps: ["Turn on Location in your phone's quick settings.", `In ${app === 'Your browser' ? 'your browser' : app}, tap the icon beside the address, then Permissions, and allow Location.`, 'Come back here and tap Try again.'] };
  return { app, phone: 'computer', steps: ["Allow location for this site from the icon beside the address, or in the browser's settings.", 'Then tap Try again.'] };
}
