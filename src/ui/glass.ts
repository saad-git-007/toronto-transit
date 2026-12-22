// Refraction for the glass sheet and the dock. The rim of each pane is a curved bevel, so the map under it is bent the way the edge
// of thick glass bends light, with a little colour separation. The flat middle is frosted by CSS.
// It draws only when the map or the sheet moves, so it costs nothing at rest.
/** Copy of the map, in CSS pixels times this. The bent rim is soft anyway, so full phone resolution would be wasted. */
const DETAIL = 1.5;
const VERT = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }';
const FRAG = `precision highp float;
uniform sampler2D map; uniform vec2 view, origin, size; uniform vec4 pane; uniform vec3 tint; uniform float radius, px, open, dark, RIM, power;
float edge(vec2 q, vec2 b) { vec2 d = abs(q) - b + radius; return min(max(d.x, d.y), 0.) + length(max(d, 0.)) - radius; }
vec3 look(vec2 p) { return texture2D(map, clamp(p / view, 0.002, 0.998)).rgb; }
vec3 soft(vec2 p, float r) { return (look(p) * 2. + look(p + vec2(r, 0.)) + look(p - vec2(r, 0.)) + look(p + vec2(0., r)) + look(p - vec2(0., r)) + look(p + vec2(r, r) * .7) + look(p - vec2(r, r) * .7)) / 8.; }
void main() {
  vec2 p = origin + vec2(gl_FragCoord.x / px, size.y - gl_FragCoord.y / px), b = pane.zw * .5, q = p - pane.xy - b;
  float d = -edge(q, b);
  if (d < 0. || d > RIM) { gl_FragColor = vec4(0.); return; }
  vec2 n = normalize(vec2(edge(q + vec2(.5, 0.), b) - edge(q - vec2(.5, 0.), b), edge(q + vec2(0., .5), b) - edge(q - vec2(0., .5), b)) + 1e-5);
  // The bevel is steepest at the edge, so light bends most there. The outer rim shows the map flipped, as a real glass edge does
  float t = d / RIM, u = 1. - t, u4 = u * u * u * u, bend = u * u * power;
  float r = (power < 60. ? 1.6 : .5) + t * t * t * 5.;
  vec3 c = vec3(soft(p - n * bend * .92, r).r, soft(p - n * bend, r).g, soft(p - n * bend * 1.08, r).b);
  // Thick glass deepens what it shows; a pale map needs that more than a dark one
  c = mix(vec3(mix(.93, .3, dark)), c, mix(1.3, 1.25, dark));
  c = mix(c, tint, t * .35);
  // Light falls from the top left, runs along the rim and leaves on the far side
  float lit = dot(n, normalize(vec2(-.45, -.9)));
  c *= 1. - .2 * u * u * u * (1. - .6 * max(lit, 0.));
  c += (pow(max(lit, 0.), 2.) * .2 + pow(max(-lit, 0.), 3.) * .16) * u4;
  c += smoothstep(2., .5, d) * mix(.4, .26, dark);
  // On a phone only the top of the sheet is in view, so the sides fade out below the corners
  float alpha = (1. - smoothstep(.55, 1., t)) * smoothstep(0., .8, d) * (1. - open * smoothstep(30., 64., p.y - pane.y));
  gl_FragColor = vec4(min(c, 1.) * alpha, alpha);
}`;

export interface Mark { x: number; y: number; w: number; h: number; color: string; alpha: number }
/** The dock is a thin pill, so its bevel is narrower and bends less than the sheet's. */
const SHAPES = { sheet: { rim: 34, power: 78 }, dock: { rim: 20, power: 46 } };
interface Pane { el: HTMLCanvasElement; kind: keyof typeof SHAPES; stale: boolean }
const panes = new Set<Pane>();
/** One hidden canvas does the drawing for every pane; each pane gets a copy of its part. */
let lab: HTMLCanvasElement | null = null, gl: WebGLRenderingContext | null = null, at: Record<string, WebGLUniformLocation | null> = {}, queued = 0, filled = false, ready = false;
let copy: HTMLCanvasElement | null = null, tint: [number, number, number] = [1, 1, 1], dark = false;

function start() {
  if (gl) return true;
  lab = document.createElement('canvas');
  const g = lab.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' }); if (!g) return false;
  const prog = g.createProgram()!;
  for (const [type, src] of [[g.VERTEX_SHADER, VERT], [g.FRAGMENT_SHADER, FRAG]] as const) { const s = g.createShader(type)!; g.shaderSource(s, src); g.compileShader(s); g.attachShader(prog, s); }
  g.linkProgram(prog); if (!g.getProgramParameter(prog, g.LINK_STATUS)) { console.warn('Glass shader failed', g.getProgramInfoLog(prog)); return false; }
  g.useProgram(prog); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.bindAttribLocation(prog, 0, 'a'); g.vertexAttribPointer(g.getAttribLocation(prog, 'a'), 2, g.FLOAT, false, 0, 0);
  g.bindTexture(g.TEXTURE_2D, g.createTexture()); for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
  for (const n of ['view', 'origin', 'size', 'pane', 'tint', 'radius', 'px', 'open', 'dark', 'RIM', 'power']) at[n] = g.getUniformLocation(prog, n);
  gl = g; return true;
}
function paint() {
  queued = 0;
  if (!gl || !lab || !filled) return;
  const px = Math.min(devicePixelRatio || 1, 2), phone = innerWidth <= 1020;
  gl.uniform2f(at.view, innerWidth, innerHeight); gl.uniform3f(at.tint, ...tint); gl.uniform1f(at.px, px); gl.uniform1f(at.dark, dark ? 1 : 0);
  for (const p of panes) {
    const r = p.el.getBoundingClientRect(); if (!p.stale || r.bottom <= 0 || r.top >= innerHeight || !r.width) continue;
    // Only the top of the sheet is drawn on a phone, where it runs past the end of the screen
    const w = Math.round(r.width * px), h = Math.round(r.height * px), long = phone && p.kind === 'sheet', shape = SHAPES[p.kind];
    if (p.el.width !== w || p.el.height !== h) { p.el.width = w; p.el.height = h; }
    if (lab.width < w || lab.height < h) { lab.width = Math.max(lab.width, w); lab.height = Math.max(lab.height, h); }
    gl.viewport(0, 0, w, h); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(at.origin, r.left, r.top); gl.uniform2f(at.size, r.width, r.height); gl.uniform4f(at.pane, r.left, r.top, r.width, long ? 4000 : r.height); gl.uniform1f(at.open, long ? 1 : 0);
    gl.uniform1f(at.radius, parseFloat(getComputedStyle(p.el).borderTopLeftRadius) || 30); gl.uniform1f(at.RIM, shape.rim); gl.uniform1f(at.power, shape.power);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const c = p.el.getContext('2d')!; c.clearRect(0, 0, w, h); c.drawImage(lab, 0, lab.height - h, w, h, 0, 0, w, h); p.stale = false;
  }
}
/** Ask for a repaint, at most one per frame. */
export const redrawGlass = (kind?: Pane['kind']) => { for (const p of panes) if (!kind || p.kind === kind) p.stale = true; queued ||= requestAnimationFrame(paint); };
/** Called while the map's own frame is still in memory. Vehicles are page elements, so they are drawn into the copy here. */
export function copyMap(map: HTMLCanvasElement, marks: Mark[]) {
  if (!panes.size || !start() || !gl) return;
  copy ??= document.createElement('canvas');
  const w = Math.round(innerWidth * DETAIL), h = Math.round(innerHeight * DETAIL); if (copy.width !== w || copy.height !== h) { copy.width = w; copy.height = h; }
  const c = copy.getContext('2d')!; c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.drawImage(map, 0, 0, w, h); c.scale(DETAIL, DETAIL);
  for (const m of marks) { c.globalAlpha = m.alpha; c.fillStyle = m.color; c.beginPath(); c.roundRect(m.x - m.w / 2, m.y - m.h / 2, m.w, m.h, 11); c.fill(); }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, copy);
  filled = true;
  for (const p of panes) p.stale = true;
  if (queued) cancelAnimationFrame(queued); paint();
}
/** Shown together with the map, so the rim never bends something that is not there yet. */
export const showGlass = () => { ready = true; for (const p of panes) p.el.classList.add('is-ready'); };
export function tintGlass(isDark: boolean) { dark = isDark; tint = isDark ? [0.07, 0.11, 0.2] : [0.97, 0.985, 1]; redrawGlass(); }
export function attachGlass(el: HTMLCanvasElement, kind: Pane['kind']) {
  const pane: Pane = { el, kind, stale: true }, scroller = el.closest('.shell'), all = () => redrawGlass(), own = () => redrawGlass(kind), watch = new ResizeObserver(own);
  panes.add(pane); if (ready) el.classList.add('is-ready');
  scroller?.addEventListener('scroll', own, { passive: true }); addEventListener('resize', all); watch.observe(el); own();
  return () => {
    scroller?.removeEventListener('scroll', own); removeEventListener('resize', all); watch.disconnect(); panes.delete(pane);
    if (!panes.size) { gl?.getExtension('WEBGL_lose_context')?.loseContext(); lab = gl = null; filled = ready = false; }
  };
}
