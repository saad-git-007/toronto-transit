// Cuts a GTFS-Realtime feed down to a few routes without decoding it. Entities are skipped by their length prefix, so
// half a megabyte takes about a millisecond, well inside the free plan's 10 ms.
export function filterFeed(buf: Uint8Array, routes: Set<string>, vehicles: Set<string>): Uint8Array {
  let pos = 0;
  const varint = () => { let v = 0, m = 1, b; do { if (pos >= buf.length) throw new Error('Feed ended early'); b = buf[pos++]; v += (b & 127) * m; m *= 128; } while (b & 128); return v; };
  const skip = (wire: number) => { if (wire === 0) varint(); else if (wire === 1) pos += 8; else if (wire === 5) pos += 4; else if (wire === 2) { const n = varint(); pos += n; } else throw new Error('Bad feed'); };
  const text = (n: number) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(buf[pos + i]); return s; };
  /** Reads one string field out of the message that ends at `end`. */
  const find = (end: number, field: number) => { let out = ''; while (pos < end) { const k = varint(); if (k === field * 8 + 2) { const n = varint(); out = text(n); pos += n; } else skip(k & 7); } return out; };
  const keep: [number, number][] = [];
  while (pos < buf.length) {
    const start = pos, key = varint();
    if (key !== 18) { skip(key & 7); keep.push([start, pos]); continue; } // the header
    const size = varint(), end = pos + size;
    let ok = false;
    while (pos < end && !ok) {
      const k = varint();
      if (k !== 26 && k !== 34) { skip(k & 7); continue; } // 3 = trip update, 4 = vehicle
      const n = varint(), stop = pos + n, idField = k === 26 ? 3 : 8;
      while (pos < stop && !ok) {
        const f = varint();
        if (f === 10) { const m = varint(), e = pos + m; ok = routes.has(find(e, 5)); pos = e; }
        else if (f === idField * 8 + 2 && vehicles.size) { const m = varint(), e = pos + m; ok = vehicles.has(find(e, 1)); pos = e; }
        else skip(f & 7);
      }
      pos = stop;
    }
    pos = end;
    if (ok) keep.push([start, end]);
  }
  const out = new Uint8Array(keep.reduce((s, [a, b]) => s + b - a, 0));
  let at = 0; for (const [a, b] of keep) { out.set(buf.subarray(a, b), at); at += b - a; }
  return out;
}
