// Cuts a GTFS-Realtime feed down to a few routes without decoding it. Entities are skipped by their length prefix and ids
// are compared as numbers, so a megabyte takes about a millisecond, well inside the free plan's 10 ms.
//
// The reading position is shared by the helpers below. Nothing here waits, so two requests cannot mix.
let at = 0;

function varint(b: Uint8Array): number {
  let x = b[at++]; if (x < 128) return x;
  let v = x & 127;
  for (let m = 128; ; m *= 128) { x = b[at++]; if (x === undefined) throw new Error('Feed ended early'); v += (x & 127) * m; if (x < 128) return v; }
}
function skip(b: Uint8Array, wire: number) {
  if (wire === 2) { const n = varint(b); at += n; } else if (wire === 0) varint(b); else if (wire === 5) at += 4; else if (wire === 1) at += 8; else throw new Error('Bad feed');
}

/** The wanted ids by hash; the few that hit are then compared in full. */
function lookup(ids: Set<string>) {
  const seen = new Set<number>();
  for (const id of ids) { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; seen.add(h); }
  return (b: Uint8Array, from: number, to: number) => {
    let h = 0; for (let i = from; i < to; i++) h = (h * 31 + b[i]) | 0;
    return seen.has(h) && ids.has(String.fromCharCode(...b.subarray(from, to)));
  };
}
type Has = ReturnType<typeof lookup>;

/** Looks for one string field in the message that ends at `end`: -1 when it is not there or empty, 1 when wanted, 0 when not. */
function has(b: Uint8Array, end: number, field: number, wanted: Has): number {
  while (at < end) {
    const k = varint(b);
    if (k === field * 8 + 2) { const n = varint(b), from = at; return n === 0 ? -1 : wanted(b, from, from + n) ? 1 : 0; }
    skip(b, k & 7);
  }
  return -1;
}

/** Keeps the header and the entities on these routes or vehicles. `loose` also keeps those that name no route:
 *  Calgary cancels trips that way. */
export function filterFeed(buf: Uint8Array, routes: Set<string>, vehicles: Set<string>, loose = false): Uint8Array {
  const route = lookup(routes), vehicle = lookup(vehicles), keep: number[] = [];
  let size = 0;
  at = 0;
  while (at < buf.length) {
    const start = at, key = varint(buf);
    let ok = true;
    if (key !== 18) skip(buf, key & 7); // the header
    else {
      const n = varint(buf), end = at + n;
      ok = false;
      while (at < end && !ok) {
        const k = varint(buf);
        if (k !== 26 && k !== 34) { skip(buf, k & 7); continue; } // 3 = trip update, 4 = vehicle
        const m = varint(buf), stop = at + m, idKey = k === 26 ? 26 : 66;
        let named = 0;
        // A trip comes first and its hundred stops after it, so most entities are done after a few bytes
        while (at < stop && !ok && (!named || vehicles.size)) {
          const f = varint(buf);
          if (f === 10) { const l = varint(buf), e = at + l, r = has(buf, e, 5, route); named = 1; ok = r > 0 || (loose && r < 0); at = e; }
          else if (f === idKey && vehicles.size) { const l = varint(buf), e = at + l; ok = has(buf, e, 1, vehicle) > 0; at = e; }
          else skip(buf, f & 7);
        }
        at = stop;
      }
      at = end;
    }
    if (at > buf.length) throw new Error('Feed ended early');
    if (ok) { keep.push(start, at); size += at - start; }
  }
  const out = new Uint8Array(size);
  for (let i = 0, to = 0; i < keep.length; i += 2) { out.set(buf.subarray(keep[i], keep[i + 1]), to); to += keep[i + 1] - keep[i]; }
  return out;
}

/** How many bytes hold whole messages: all of them in a good file, fewer in one that was cut, 0 when it is not a feed at all. */
export function wholeLength(buf: Uint8Array): number {
  let good = 0;
  at = 0;
  // Every feed starts with a header (field 1), and that with its version (field 1)
  if (buf[0] !== 10 || buf[2] !== 10) return 0;
  try { while (at < buf.length) { const key = varint(buf); if (key !== 10 && key !== 18) skip(buf, key & 7); else { const n = varint(buf); at += n; } if (at <= buf.length) good = at; } } catch { /* cut inside a length */ }
  return good;
}

/** When the agency made this feed, from its header; 0 when it does not say. */
export function madeAt(buf: Uint8Array): number {
  at = 0;
  try { if (varint(buf) !== 10) return 0; const n = varint(buf), end = at + n; while (at < end) { const k = varint(buf); if (k === 24) return varint(buf); skip(buf, k & 7); } } catch { /* cut inside the header */ }
  return 0;
}
