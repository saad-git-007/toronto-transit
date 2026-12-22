// Refraction for the glass sheet. The rim of the pane is a curved bevel, so the map under it is bent the way the edge
// of thick glass bends light, with a little colour separation. The flat middle is frosted by CSS.
// It draws only when the map or the sheet moves, so it costs nothing at rest.
const RIM = 34;
/** Copy of the map, in CSS pixels times this. The bent rim is soft anyway, so full phone resolution would be wasted. */
const DETAIL = 1.5;
const VERT = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }';
const FRAG = `precision highp float;
uniform sampler2D map; uniform vec2 view, origin, size; uniform vec4 pane; uniform vec3 tint; uniform float radius, px, open, dark;
const float RIM = ${RIM}.;
float edge(vec2 q, vec2 b) { vec2 d = abs(q) - b + radius; return min(max(d.x, d.y), 0.) + length(max(d, 0.)) - radius; }
vec3 look(vec2 p) { return texture2D(map, clamp(p / view, 0.002, 0.998)).rgb; }
vec3 soft(vec2 p, float r) { return (look(p) * 2. + look(p + vec2(r, 0.)) + look(p - vec2(r, 0.)) + look(p + vec2(0., r)) + look(p - vec2(0., r)) + look(p + vec2(r, r) * .7) + look(p - vec2(r, r) * .7)) / 8.; }
void main() {
  vec2 p = origin + vec2(gl_FragCoord.x / px, size.y - gl_FragCoord.y / px), b = pane.zw * .5, q = p - pane.xy - b;
  float d = -edge(q, b);
  if (d < 0. || d > RIM) { gl_FragColor = vec4(0.); return; }
  vec2 n = normalize(vec2(edge(q + vec2(.5, 0.), b) - edge(q - vec2(.5, 0.), b), edge(q + vec2(0., .5), b) - edge(q - vec2(0., .5), b)) + 1e-5);
  // The bevel is steepest at the edge, so light bends most there. The outer rim shows the map flipped, as a real glass edge does
  float t = d / RIM, u = 1. - t, u4 = u * u * u * u, bend = u * u * 78.;
  float r = .5 + t * t * t * 5.;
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
let canvas: HTMLCanvasElement | null = null, gl: WebGLRenderingContext | null = null, at: Record<string, WebGLUniformLocation | null> = {}, queued = 0, filled = false;
let copy: HTMLCanvasElement | null = null, tint: [number, number, number] = [1, 1, 1], dark = false;

function start() {
  if (!canvas || gl) return !!gl;
  const g = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' }); if (!g) return false;
  const prog = g.createProgram()!;
  for (const [type, src] of [[g.VERTEX_SHADER, VERT], [g.FRAGMENT_SHADER, FRAG]] as const) { const s = g.createShader(type)!; g.shaderSource(s, src); g.compileShader(s); g.attachShader(prog, s); }
  g.linkProgram(prog); if (!g.getProgramParameter(prog, g.LINK_STATUS)) { console.warn('Glass shader failed', g.getProgramInfoLog(prog)); return false; }
  g.useProgram(prog); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.bindAttribLocation(prog, 0, 'a'); g.vertexAttribPointer(g.getAttribLocation(prog, 'a'), 2, g.FLOAT, false, 0, 0);
  g.bindTexture(g.TEXTURE_2D, g.createTexture()); for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
  for (const n of ['view', 'origin', 'size', 'pane', 'tint', 'radius', 'px', 'open', 'dark']) at[n] = g.getUniformLocation(prog, n);
  gl = g; return true;
}
function paint() {
  queued = 0;
  if (!canvas || !gl || !filled) return;
  const r = canvas.getBoundingClientRect(); if (r.bottom <= 0 || r.top >= innerHeight || !r.width) return;
  const px = Math.min(devicePixelRatio || 1, 2), w = Math.round(r.width * px), h = Math.round(r.height * px), phone = innerWidth <= 1020;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  gl.viewport(0, 0, w, h);
  gl.uniform2f(at.view, innerWidth, innerHeight); gl.uniform2f(at.origin, r.left, r.top); gl.uniform2f(at.size, r.width, r.height); gl.uniform4f(at.pane, r.left, r.top, r.width, phone ? 4000 : r.height);
  gl.uniform3f(at.tint, ...tint); gl.uniform1f(at.radius, parseFloat(getComputedStyle(canvas).borderTopLeftRadius) || 30); gl.uniform1f(at.px, px); gl.uniform1f(at.open, phone ? 1 : 0); gl.uniform1f(at.dark, dark ? 1 : 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
/** Ask for a repaint, at most one per frame. */
export const redrawGlass = () => { queued ||= requestAnimationFrame(paint); };
/** Called while the map's own frame is still in memory. Vehicles are page elements, so they are drawn into the copy here. */
export function copyMap(map: HTMLCanvasElement, marks: Mark[]) {
  if (!canvas || !start() || !gl) return;
  copy ??= document.createElement('canvas');
  const w = Math.round(innerWidth * DETAIL), h = Math.round(innerHeight * DETAIL); if (copy.width !== w || copy.height !== h) { copy.width = w; copy.height = h; }
  const c = copy.getContext('2d')!; c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.drawImage(map, 0, 0, w, h); c.scale(DETAIL, DETAIL);
  for (const m of marks) { c.globalAlpha = m.alpha; c.fillStyle = m.color; c.beginPath(); c.roundRect(m.x - m.w / 2, m.y - m.h / 2, m.w, m.h, 11); c.fill(); }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, copy);
  filled = true;
  if (queued) cancelAnimationFrame(queued); paint();
}
/** Shown together with the map, so the rim never bends something that is not there yet. */
export const showGlass = () => canvas?.classList.add('is-ready');
export function tintGlass(isDark: boolean) { dark = isDark; tint = isDark ? [0.07, 0.11, 0.2] : [0.97, 0.985, 1]; redrawGlass(); }
export function attachGlass(el: HTMLCanvasElement) {
  canvas = el; const scroller = el.closest('.shell')!, watch = new ResizeObserver(redrawGlass);
  scroller.addEventListener('scroll', redrawGlass, { passive: true }); addEventListener('resize', redrawGlass); watch.observe(el.parentElement!);
  return () => { scroller.removeEventListener('scroll', redrawGlass); removeEventListener('resize', redrawGlass); watch.disconnect(); gl?.getExtension('WEBGL_lose_context')?.loseContext(); canvas = gl = null; filled = false; };
}

/** Only Chromium can bend what is behind an element with CSS. Anywhere else the same rule would switch the frosting off. */
export const canBend = 'chrome' in window && CSS.supports('backdrop-filter', 'blur(1px)');
/** A displacement picture for a rounded bar inside a w × h box: red moves sideways, green moves up and down. */
export function bendMap(w: number, h: number, top: number, radius: number, rim: number) {
  const el = document.createElement('canvas'); el.width = w; el.height = h;
  const c = el.getContext('2d')!, img = c.createImageData(w, h), bx = w / 2, by = (h - top) / 2;
  const edge = (x: number, y: number) => { const dx = Math.abs(x - bx) - bx + radius, dy = Math.abs(y - top - by) - by + radius; return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - radius; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, d = -edge(x + 0.5, y + 0.5); let r = 0, g = 0;
    if (d > 0 && d < rim) { const f = (1 - d / rim) ** 2, nx = edge(x + 1, y + 0.5) - edge(x, y + 0.5), ny = edge(x + 0.5, y + 1) - edge(x + 0.5, y), l = Math.hypot(nx, ny) || 1; r = -nx / l * f; g = -ny / l * f; }
    img.data[i] = 128 + r * 127; img.data[i + 1] = 128 + g * 127; img.data[i + 2] = 128; img.data[i + 3] = 255;
  }
  c.putImageData(img, 0, 0); return el.toDataURL();
}
