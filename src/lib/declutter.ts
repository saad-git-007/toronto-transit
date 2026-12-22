// Keeps vehicle markers from covering each other: where they would touch, they get smaller one step at a time.

/** One of the sizes a marker can have, in pixels. `arrow` is the length of the arrow outside its edge, 0 for none. */
export interface Size { w: number; h: number; arrow: number }
export interface Spot {
  x: number; y: number; /** Which way it heads on the screen, in radians clockwise from up */ turn: number | null;
  /** Of two that touch, the lower rank gives way */ rank: number;
  /** The first and the last of the sizes it may have */ from: number; to: number; sizes: Size[];
}
export interface Placed { size: number; dx: number; dy: number }
type Box = [x: number, y: number, w: number, h: number];

const GAP = 3;
/** How far a marker may step aside: a little for its equals, more to come out from behind the bus you are waiting for. */
const REACH = 12, WIDE = 24;
/** How far a marker's edge is from its middle in one direction. */
export const edge = (w: number, h: number, turn: number) => Math.min(w / 2 / Math.max(Math.abs(Math.sin(turn)), 0.01), h / 2 / Math.max(Math.abs(Math.cos(turn)), 0.01));

function boxes(s: Spot, p: Placed): Box[] {
  const { w, h, arrow } = s.sizes[p.size], x = s.x + p.dx, y = s.y + p.dy, body: Box = [x, y, w, h]; if (!arrow || s.turn === null) return [body];
  const far = edge(w, h, s.turn) + 2 + arrow / 2; return [body, [x + Math.sin(s.turn) * far, y - Math.cos(s.turn) * far, arrow * 0.8, arrow * 0.8]];
}
/** How far to move `a` sideways, and how far up or down, for either to clear `b`. Null when they are clear already. */
function clash(a: Box[], b: Box[]): [number, number] | null {
  for (const [ax, ay, aw, ah] of a) for (const [bx, by, bw, bh] of b) {
    const x = (aw + bw) / 2 + GAP - Math.abs(ax - bx), y = (ah + bh) / 2 + GAP - Math.abs(ay - by); if (x <= 0 || y <= 0) continue;
    return [ax < bx ? -x : x, ay < by ? -y : y];
  }
  return null;
}

/** Whether a marker lies over a square sign of this size. */
export const covers = (s: Spot, p: Placed, x: number, y: number, side: number) => boxes(s, p).some(([bx, by, w, h]) => Math.abs(bx - x) < (w + side) / 2 && Math.abs(by - y) < (h + side) / 2);

export function declutter(spots: Spot[]): Placed[] {
  const out: Placed[] = spots.map((s) => ({ size: s.from, dx: 0, dy: 0 })), of = spots.map((s, i) => boxes(s, out[i])), again = (i: number) => { of[i] = boxes(spots[i], out[i]); };
  // Only pairs that could ever touch are looked at again and again. Most of a route's vehicles are far apart
  const span = (s: Spot) => Math.max(...s.sizes.slice(s.from, s.to + 1).map((z) => Math.hypot(z.w, z.h) / 2 + z.arrow * 1.4 + 2)) + WIDE, wide = spots.map(span), near: [number, number][] = [];
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) { const r = wide[i] + wide[j] + GAP; if (Math.abs(spots[i].x - spots[j].x) < r && Math.abs(spots[i].y - spots[j].y) < r) near.push([i, j]); }
  const each = (f: (i: number, j: number) => boolean) => { let any = false; for (const [i, j] of near) if (f(i, j)) any = true; return any; };
  const smaller = (i: number) => { if (out[i].size >= spots[i].to) return false; out[i].size++; again(i); return true; };
  // Equals shrink together, so a row of buses keeps one size. A marker that matters more shrinks only when the other cannot
  const shrink = (i: number, j: number) => {
    let any = false;
    while (clash(of[i], of[j])) {
      const [low, high] = spots[i].rank <= spots[j].rank ? [i, j] : [j, i]; let did: boolean;
      if (spots[low].rank < spots[high].rank) did = smaller(low) || smaller(high);
      else { const d = out[low].size - out[high].size; did = d < 0 ? smaller(low) : d > 0 ? smaller(high) : false; if (!did) { const a = smaller(low), b = smaller(high); did = a || b; } }
      if (!did) break; any = true;
    }
    return any;
  };
  while (each(shrink));
  // Vehicles at one spot still touch at the smallest size, so they step aside
  const reach = spots.map(() => REACH), cap = (i: number, v: number) => Math.max(-reach[i], Math.min(reach[i], v)), aside = (i: number, x: number, y: number) => { const p = out[i], a = cap(i, p.dx + x), b = cap(i, p.dy + y); if (Math.abs(a - p.dx) + Math.abs(b - p.dy) < 0.2) return false; p.dx = a; p.dy = b; again(i); return true; };
  // It ends early when nobody can move any more
  for (let n = 0; n < 40 && each((i, j) => {
    const by = clash(of[i], of[j]); if (!by) return false;
    const d = spots[i].rank - spots[j].rank, a = d <= 0 ? (d ? 1 : 0.5) : 0, b = 1 - a, [x, y] = by; if (d) reach[d < 0 ? i : j] = WIDE;
    /** How much of a push is left once both have gone as far as they may */
    const left = (k: 'dx' | 'dy', v: number) => Math.abs(v - (cap(i, out[i][k] + v * a) - out[i][k]) + (cap(j, out[j][k] - v * b) - out[j][k])), [lx, ly] = [left('dx', x), left('dy', y)];
    // The shorter way, unless there is no room left that way
    const flat = Math.abs(lx - ly) > 1 ? lx < ly : Math.abs(x) <= Math.abs(y), first = flat ? aside(i, x * a, 0) : aside(i, 0, y * a), second = flat ? aside(j, -x * b, 0) : aside(j, 0, -y * b); return first || second;
  }); n++);
  return out.map((p) => ({ size: p.size, dx: Math.round(p.dx), dy: Math.round(p.dy) }));
}
