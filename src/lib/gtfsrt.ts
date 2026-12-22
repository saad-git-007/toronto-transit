// A small GTFS-Realtime reader. It decodes only the fields this app uses and skips the rest,
// which keeps the protobuf library (and its size) out of the phone's download.

export interface StopPrediction {
  stopId: string; seq: number;
  /** When it gets there, or when it leaves if only that is known. */
  time: number; skipped: boolean;
  /** When it leaves, only where it waits: a bus can stand at a terminal for a quarter of an hour. */
  leaves?: number;
}
export interface TripUpdate {
  tripId: string; routeId: string; relationship: number; vehicleId: string; timestamp: number; stops: StopPrediction[];
  /** As in Vehicle. */
  vehicleLabel?: string;
}
export interface Vehicle {
  id: string; tripId: string; routeId: string; relationship: number; lat: number; lon: number; bearing: number | null; speed: number | null;
  timestamp: number; stopId: string; seq: number; status: number; occupancy: number | null;
  /** The number painted on it, where that is not the id: MiWay's 2137 is bus 1037. */
  label?: string;
  /** Only from the backup feed, which knows a direction but no trip. */
  dir?: number;
}
export interface Alert {
  id: string; periods: { start: number; end: number }[]; routes: string[]; stops: string[]; trips: string[];
  /** Pairs keep "route 47 at stop 5220" apart from "all of route 47". */
  entities: { route: string; stop: string; trip: string }[]; cause: number; effect: number; header: string; description: string; url: string;
}
export interface Feed { timestamp: number; vehicles: Vehicle[]; trips: TripUpdate[]; alerts: Alert[] }

/** GTFS-RT trip schedule relationships. */
export const CANCELED = 3;
export const NO_DATA_OR_SKIPPED = { SKIPPED: 1, NO_DATA: 2 };

const utf8 = new TextDecoder();

class Reader {
  pos: number;
  readonly buf: Uint8Array;
  readonly end: number;
  private view: DataView;
  constructor(buf: Uint8Array, start = 0, end = buf.length) {
    this.buf = buf; this.pos = start; this.end = end;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  /** Unsigned varint as a double; exact up to 2^53, which covers times and enums. */
  varint(): number {
    let v = 0, m = 1, b;
    do {
      if (this.pos >= this.end) throw new Error('Feed ended early');
      b = this.buf[this.pos++]; v += (b & 127) * m; m *= 128;
    } while (b & 128);
    return v;
  }
  float(): number { const v = this.view.getFloat32(this.pos, true); this.pos += 4; return v; }
  sub(): Reader {
    const n = this.varint(), s = this.pos;
    if (s + n > this.end) throw new Error('Feed ended early');
    this.pos = s + n;
    return new Reader(this.buf, s, s + n);
  }
  str(): string { const r = this.sub(); return utf8.decode(this.buf.subarray(r.pos, r.end)); }
  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) { const n = this.varint(); this.pos += n; }
    else if (wire === 5) this.pos += 4;
    else throw new Error(`Unknown wire type ${wire}`);
    if (this.pos > this.end) throw new Error('Feed ended early');
  }
  /** Calls `on(field)` for each field; returning false means "not mine, skip it". */
  each(on: (field: number, wire: number) => unknown): void {
    while (this.pos < this.end) {
      const key = this.varint(), field = Math.floor(key / 8), wire = key & 7;
      if (on(field, wire) === false) this.skip(wire);
    }
  }
}

function trip(r: Reader) {
  const t = { tripId: '', routeId: '', relationship: 0 };
  r.each((f) => { if (f === 1) t.tripId = r.str(); else if (f === 5) t.routeId = r.str(); else if (f === 4) t.relationship = r.varint(); else return false; });
  return t;
}
function vehicleId(r: Reader) { let id = '', label = ''; r.each((f) => { if (f === 1) id = r.str(); else if (f === 2) label = r.str(); else return false; }); return { id, label: label && label !== id ? label : undefined }; }
function eventTime(r: Reader) { let t = 0; r.each((f) => { if (f === 2) t = r.varint(); else return false; }); return t; }
function text(r: Reader) {
  let best = '', en = '';
  r.each((f) => {
    if (f !== 1) return false;
    const t = r.sub(); let s = '', lang = '';
    t.each((g) => { if (g === 1) s = t.str(); else if (g === 2) lang = t.str(); else return false; });
    best ||= s; if (!en && /^en/i.test(lang)) en = s;
  });
  return en || best;
}

function tripUpdate(r: Reader): TripUpdate {
  const u: TripUpdate = { tripId: '', routeId: '', relationship: 0, vehicleId: '', timestamp: 0, stops: [] };
  r.each((f) => {
    if (f === 1) Object.assign(u, trip(r.sub()));
    else if (f === 3) { const d = vehicleId(r.sub()); u.vehicleId = d.id; if (d.label) u.vehicleLabel = d.label; }
    else if (f === 4) u.timestamp = r.varint();
    else if (f === 2) {
      const s = r.sub(); let arr = 0, dep = 0, rel = 0; const p: StopPrediction = { stopId: '', seq: 0, time: 0, skipped: false };
      s.each((g) => {
        if (g === 1) p.seq = s.varint(); else if (g === 4) p.stopId = s.str(); else if (g === 2) arr = eventTime(s.sub());
        else if (g === 3) dep = eventTime(s.sub()); else if (g === 5) rel = s.varint(); else return false;
      });
      p.time = arr || dep; if (arr && dep > arr) p.leaves = dep; p.skipped = rel === NO_DATA_OR_SKIPPED.SKIPPED;
      u.stops.push(p);
    } else return false;
  });
  return u;
}

function vehicle(r: Reader): Vehicle {
  const v: Vehicle = { id: '', tripId: '', routeId: '', relationship: 0, lat: 0, lon: 0, bearing: null, speed: null, timestamp: 0, stopId: '', seq: 0, status: 2, occupancy: null };
  r.each((f) => {
    if (f === 1) Object.assign(v, trip(r.sub()));
    else if (f === 2) { const p = r.sub(); p.each((g) => { if (g === 1) v.lat = p.float(); else if (g === 2) v.lon = p.float(); else if (g === 3) v.bearing = p.float(); else if (g === 5) v.speed = p.float(); else return false; }); }
    else if (f === 3) v.seq = r.varint(); else if (f === 4) v.status = r.varint(); else if (f === 5) v.timestamp = r.varint();
    else if (f === 7) v.stopId = r.str(); else if (f === 8) { const d = vehicleId(r.sub()); v.id = d.id; if (d.label) v.label = d.label; } else if (f === 9) v.occupancy = r.varint();
    else return false;
  });
  return v;
}

function alert(r: Reader, id: string): Alert {
  const a: Alert = { id, periods: [], routes: [], stops: [], trips: [], entities: [], cause: 1, effect: 8, header: '', description: '', url: '' };
  r.each((f) => {
    if (f === 1) { const p = r.sub(); const o = { start: 0, end: 0 }; p.each((g) => { if (g === 1) o.start = p.varint(); else if (g === 2) o.end = p.varint(); else return false; }); a.periods.push(o); }
    else if (f === 5) {
      const e = r.sub(); const o = { route: '', stop: '', trip: '' };
      e.each((g) => { if (g === 2) o.route = e.str(); else if (g === 4) { const t = trip(e.sub()); o.trip = t.tripId; o.route ||= t.routeId; } else if (g === 5) o.stop = e.str(); else return false; });
      a.entities.push(o);
    } else if (f === 6) a.cause = r.varint(); else if (f === 7) a.effect = r.varint();
    else if (f === 8) a.url = text(r.sub()); else if (f === 10) a.header = text(r.sub()); else if (f === 11) a.description = text(r.sub());
    else return false;
  });
  a.routes = [...new Set(a.entities.map((e) => e.route).filter(Boolean))];
  a.stops = [...new Set(a.entities.map((e) => e.stop).filter(Boolean))];
  a.trips = [...new Set(a.entities.map((e) => e.trip).filter(Boolean))];
  return a;
}

export function decodeFeed(buf: Uint8Array): Feed {
  const feed: Feed = { timestamp: 0, vehicles: [], trips: [], alerts: [] };
  const r = new Reader(buf);
  r.each((f, wire) => {
    if (f === 1 && wire === 2) { const h = r.sub(); h.each((g) => { if (g === 3) feed.timestamp = h.varint(); else return false; }); return; }
    if (f !== 2 || wire !== 2) return false;
    const e = r.sub(); let id = '', deleted = false; const at: [number, Reader][] = [];
    e.each((g) => { if (g === 1) id = e.str(); else if (g === 2) deleted = !!e.varint(); else if (g >= 3 && g <= 5) at.push([g, e.sub()]); else return false; });
    if (deleted) return;
    for (const [g, s] of at) {
      if (g === 3) feed.trips.push(tripUpdate(s)); else if (g === 4) feed.vehicles.push(vehicle(s)); else feed.alerts.push(alert(s, id));
    }
  });
  return feed;
}
