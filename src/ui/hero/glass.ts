import G from './lens.json'


import lightUrl from './light.webp?url'

// A joke card and a glass lens over it, traced ray by ray. Under the glass the name on the card is another one.
// The solid glass is four spheres and a cylinder, so every ray is worked out exactly. The light it throws on the card is baked by tools/bake.mjs.

type V2 = [number, number]; type V3 = [number, number, number]
/** A framing. Lengths are in half heights of the frame; the card lies on z = 0 and the middle of the frame looks at 0, 0. */
export interface View {
  w: number; h: number; pitch: number; card: { at: V2; half: V2; turn: number }; R: number; park: V2; bow: number
}
const card = (x: number, y: number, half: number, turn: number) => ({ at: [x, y] as V2, half: [half, half * .63] as V2, turn })
export const VIEWS: Record<'wide' | 'side' | 'tall' | 'small', View> = {
  wide: { w: 1080, h: 543, pitch: .40, card: card(-.08, .05, 1.24, .085), R: .58, park: [1.0, -.48], bow: -.12 },
  side: { w: 510, h: 330, pitch: .38, card: card(-.05, .05, 1.10, .08), R: .505, park: [.74, -.47], bow: -.10 },
  tall: { w: 390, h: 463, pitch: .34, card: card(0, .06, .745, .13), R: .345, park: [.33, -.50], bow: -.06 },
  small: { w: 320, h: 272, pitch: .36, card: card(-.02, .05, .99, .09), R: .455, park: [.50, -.46], bow: -.08 },
}
/** What lies under the glass: the picture before and after, how round its corners are, and the middle of the word that changes, in parts of its half sizes. */
export interface Scene { before: string; after: string; round: number; word: V2 }

export const HOLD = 3.0, GO = 1.9, REST = 1.2, LOOP = HOLD + 2 * GO + REST

const ease = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * t * (t * (6 * t - 15) + 10) }
/** The spot on the card that the glass looks at, by time. */
export function path(v: View, t: number, NAME: V2): V2 {
  const u = ((t + HOLD / 2) % LOOP + LOOP) % LOOP, a: V2 = [NAME[0] * v.card.half[0], NAME[1] * v.card.half[1]] // time 0 is the middle of the rest on the name
  const f = ease((u - HOLD) / GO) - ease((u - HOLD - GO - REST) / GO), w = 2 * Math.PI * t / LOOP, sway: V2 = [Math.sin(w) * .009, Math.sin(w * 2 + 1) * .006], arc = Math.sin(Math.PI * f) * v.bow * (u < HOLD + GO + REST / 2 ? 1 : -.5)
  const dx = v.park[0] - a[0], dy = v.park[1] - a[1], l = Math.hypot(dx, dy)
  return [a[0] + dx * f - dy / l * arc + sway[0], a[1] + dy * f + dx / l * arc + sway[1]]
}

const f = (n: number) => { const s = String(n); return /[.e]/.test(s) ? s : s + '.' }
const FRAG = `#version 300 es
precision highp float; precision highp int;
out vec4 o;
uniform vec4 box; uniform vec3 cam, cr, cu, cf; uniform float px; uniform vec4 card; uniform vec2 turn;
uniform vec3 lc, ln; uniform float R, round_;
uniform sampler2D before, after, light;
const vec3 L = normalize(vec3(${G.light.map(f)})); const float IOR = ${f(G.ior)}, HOV = ${f(G.hover)};
const vec2 SP[4] = vec2[4](${G.spheres.map(s => `vec2(${s.map(f)})`).join(',')});
const vec3 W = normalize(vec3(-.74, .66, .62)); const vec3 PAGE = vec3(.9131, .9131, .9301);

float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
// The colour of the page or the card at a spot, before (false) or behind (true) the glass. T is the light that arrives there past the glass.
vec3 ground(vec2 q, float lod, bool behind, vec3 T) {
  mat2 M = mat2(turn.x, -turn.y, turn.y, turn.x); vec2 p = M * (q - card.xy), l = M * L.xy, b = card.zw; float rr = b.x * round_, d = rbox(p, b, rr), on = clamp(.5 - d / px, 0., 1.); vec3 col = PAGE;
  if (on < 1.) {
    vec2 z = p + vec2(0., b.y * .022); float e = rbox(z, b, rr); // the thickness of the plastic, on the side you see
    float a = smoothstep(.05, -.035, rbox(p + l * .035, b, rr)), w = smoothstep(.22, -.16, rbox(p + l * .10, b - .02, rr));
    col *= (1. - .34 * a - .20 * w * w) * T; col = mix(col, vec3(.66, .70, .76) * mix(vec3(1.), T, .9) * (1. - .22 * smoothstep(0., -b.y * .02, -d)), clamp(.5 - e / px, 0., 1.));
  }
  if (on > 0.) {
    vec2 t = p / b * vec2(.5, -.5) + .5; vec3 a = behind ? textureLod(after, t, lod).rgb : textureLod(before, t, lod).rgb;
    a *= .985 - .05 * dot(p / b, vec2(.35, -.5)); a *= mix(vec3(1.), T, .94);
    float s = dot(p, vec2(.80, .60)) - .62 * b.x + cam.x * 1.6, g = smoothstep(-.30, -.27, s) * smoothstep(.02, -.01, s) + .6 * smoothstep(.07, .09, s) * smoothstep(.15, .13, s); // a window far away, on the gloss
    a += g * .038 * (.4 + .6 * t.x) * T; a += .20 * smoothstep(-3. * px, -px, d) * max(0., dot(normalize(p / b), normalize(l)));
    col = mix(col, a, on);
  }
  return col;
}
vec3 thrown(vec2 q, float much) { vec2 t = (q - lc.xy) / R / ${f(G.span * 2)} + .5; if (t != clamp(t, 0., 1.)) return vec3(1.); vec3 a = texture(light, t).rgb; return mix(vec3(1.), a * a * 3.96875, much); }

// A white studio with a tall window to the upper left, and a dark side so the glass has lines.
vec3 room(vec3 d) {
  float up = d.z; vec3 c = mix(vec3(.30, .32, .35), vec3(.86, .88, .90), smoothstep(-.1, .75, up)); c = mix(vec3(.80, .80, .81), c, smoothstep(-.35, .05, up));
  c *= mix(.42, 1., smoothstep(-.75, .35, dot(normalize(d.xy + 1e-4), normalize(L.xy))) );
  vec3 u = normalize(cross(vec3(0., 0., 1.), W)), v = cross(W, u); float k = dot(d, W);
  if (k > 0.) { vec2 w = vec2(dot(d, u), dot(d, v)) / k; float e = .012, on = smoothstep(.20 + e, .20 - e, abs(w.x)) * smoothstep(.15 + e, .15 - e, abs(w.y)); on *= smoothstep(.006, .016, abs(w.x)); c += on * vec3(9., 9.4, 10.); }
  return c;
}
bool solid(vec3 p, vec3 d, out float tn, out int a, out float tf, out int b) {
  float A = dot(d.xy, d.xy), B = dot(p.xy, d.xy), C = dot(p.xy, p.xy) - 1., q = B * B - A * C; if (q < 0.) return false;
  q = sqrt(q); A = max(A, 1e-7); tn = (-B - q) / A; tf = (-B + q) / A; a = b = 4;
  for (int i = 0; i < 4; i++) { vec3 m = p - vec3(0., 0., SP[i].x); float e = dot(m, d), g = e * e - dot(m, m) + SP[i].y * SP[i].y; if (g < 0.) return false; g = sqrt(g); if (-e - g > tn) { tn = -e - g; a = i; } if (-e + g < tf) { tf = -e + g; b = i; } }
  return tf > tn;
}
// The facets meet in edges that are polished a little round.
vec3 facing(vec3 p) {
  vec3 n = vec3(p.xy, 0.) * exp((length(p.xy) - 1.) / .011);
  for (int i = 0; i < 4; i++) { vec3 m = p - vec3(0., 0., SP[i].x); float l = length(m); n += m / l * exp((l - SP[i].y) / .011); }
  return normalize(n);
}
float fres(float c) { c = 1. - clamp(c, 0., 1.); float c2 = c * c; return .03 + .97 * c2 * c2 * c; }

vec3 trace(vec3 d, float lod) {
  // the ray in the glass's own frame, one radius long
  vec3 u = normalize(cross(vec3(0., 1., 0.), ln)), v = cross(ln, u); mat3 M = mat3(u, v, ln); vec3 p = (cam - lc) * M / R, r = d * M; float tn, tf; int a, b;
  float near = -p.z / r.z; vec2 e = p.xy + r.xy * near;
  if (dot(e, e) < 2.6 && solid(p, r, tn, a, tf, b)) {
    vec3 h = p + r * tn, n = facing(h); float fr = fres(-dot(r, n)); vec3 i = refract(r, n, 1. / IOR), c = vec3(0.), q = h, m; float len = 0.; vec3 first = vec3(0.); bool out1 = false;
    for (int k = 0; k < 4; k++) {
      float t0, t1; int x, y; vec3 s = q + i * 1e-4; if (!solid(s, i, t0, x, t1, y)) break; q = s + i * t1; len += t1; m = facing(q); float ci = dot(i, m);
      if (refract(i, -m, IOR) != vec3(0.)) { out1 = true; break; } i = reflect(i, -m);
    }
    if (out1) {
      float w = 1. - fres(dot(i, m) * .9);
      for (int k = 0; k < 3; k++) {
        vec3 g = refract(i, -m, IOR + float(k - 1) * .005); if (g == vec3(0.)) g = reflect(i, -m); g = M * g; vec3 P = lc + M * q * R; 
        if (g.z < -.02) { vec2 z = P.xy - g.xy * P.z / g.z; c[k] = ground(z, lod - .3, true, thrown(z, .30))[k] * w; } else c[k] = room(g)[k] * .8;
      }
      // the window once more, small, from the inside of the lower face
      vec3 g = reflect(i, -m); float t0, t1; int x, y; if (solid(q + g * 1e-4, g, t0, x, t1, y)) { vec3 z = q + g * t1, nn = facing(z), j = refract(g, -nn, IOR); if (j != vec3(0.)) c += room(M * j) * fres(dot(i, m)) * .75; }
    } else c = vec3(.75);
    c *= exp(-len * vec3(.075, .028, .040)); return c * (1. - fr) + room(M * reflect(r, n)) * fr;
  }
  vec2 z = cam.xy - d.xy * cam.z / d.z; return ground(z, lod, false, thrown(z, .52));
}
void main() {
  vec2 s = (gl_FragCoord.xy - box.xy) / box.z - vec2(box.w, 1.); vec3 d = normalize(cf + cr * s.x + cu * s.y), col = vec3(0.);
  float lod = max(0., log2(800. / card.z * px));
  // four rays where the glass has its edges, one everywhere else
  vec3 p = cam - lc; float t = -dot(p, ln) / dot(d, ln), rho = length(p + d * t) / R; bool rim = rho > .74 && rho < 1.5;
  if (rim) { for (int i = 0; i < 4; i++) { vec2 j = vec2(i == 0 || i == 3 ? .125 : -.125, i < 2 ? .375 : -.375); if (i == 1) j = vec2(-.375, .125); if (i == 3) j = vec2(.375, -.125); vec2 z = s + j / box.z; vec3 q = trace(normalize(cf + cr * z.x + cu * z.y), lod); col += min(q, vec3(1.25)); } col *= .25; }
  else col = trace(d, lod);
  col = min(col, vec3(1.)); vec3 g = mix(col * 12.92, 1.055 * pow(max(col, vec3(1e-5)), vec3(1. / 2.4)) - .055, step(.0031308, col));
  if (distance(col, PAGE) > .002) g += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.;
  o = vec4(g, 1.);
}`

const pic = async (u: string) => { const r = await fetch(u); if (!r.ok) throw Error(u); return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }) }

const pics = new Map<string, Promise<ImageBitmap[]>>()
export const load = (s: Scene) => { let p = pics.get(s.before); if (!p) pics.set(s.before, p = Promise.all([s.before, s.after, lightUrl].map(pic)).catch(e => { pics.delete(s.before); throw e })); return p }

export interface Pose { at: V2; tilt: V2 }
export class Glass {
  private gl: WebGL2RenderingContext; private pr: WebGLProgram; private tex: WebGLTexture[] = []; private loc: Record<string, WebGLUniformLocation | null> = {}; private view: View | null = null
  /** Takes a canvas and the three baked pictures. Compiles in the background where the browser can. */
  static async make(cv: HTMLCanvasElement, s: Scene): Promise<Glass> { const p = await load(s), g = new Glass(cv, p); await g.ready(); g.gl.uniform1f(g.loc.round_, s.round); return g }
  private constructor(readonly cv: HTMLCanvasElement, p: ImageBitmap[]) {
    const gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'default', failIfMajorPerformanceCaveat: true }); if (!gl) throw Error('no WebGL')
    this.gl = gl; const pr = this.pr = gl.createProgram()!
    for (const [t, s] of [[gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }'], [gl.FRAGMENT_SHADER, FRAG]] as const) { const o = gl.createShader(t)!; gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(pr, o); gl.deleteShader(o) }
    gl.linkProgram(pr); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    p.forEach((b, i) => {
      const t = gl.createTexture()!; this.tex.push(t); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, i < 2 ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, b); if (i < 2) gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, i < 2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    })
  }
  private async ready() {
    const gl = this.gl, x = gl.getExtension('KHR_parallel_shader_compile')
    if (x) while (!gl.isContextLost() && !gl.getProgramParameter(this.pr, x.COMPLETION_STATUS_KHR)) await new Promise(r => setTimeout(r, 16))
    if (!gl.getProgramParameter(this.pr, gl.LINK_STATUS)) { const why = gl.getAttachedShaders(this.pr)?.map(s => gl.getShaderInfoLog(s)).join('\n') || gl.getProgramInfoLog(this.pr); this.free(); throw Error('glass: ' + why) }
    gl.useProgram(this.pr); const n = gl.getProgramParameter(this.pr, gl.ACTIVE_UNIFORMS) as number; for (let i = 0; i < n; i++) { const k = gl.getActiveUniform(this.pr, i)!.name.replace('[0]', ''); this.loc[k] = gl.getUniformLocation(this.pr, k) }
    ;['before', 'after', 'light'].forEach((k, i) => gl.uniform1i(this.loc[k], i))
  }
  private set(v: View) { const gl = this.gl, u = this.loc, s = v.card; gl.uniform1f(u.R, v.R); gl.uniform4f(u.card, ...s.at, ...s.half); gl.uniform2f(u.turn, Math.cos(s.turn), Math.sin(s.turn)); this.view = v }
  /** Draws the frame `v` as large as it fits in a canvas of w by h pixels. */
  draw(v: View, p: Pose, w: number, h: number) {
    const gl = this.gl, u = this.loc; if (gl.isContextLost()) return
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h }
    if (v !== this.view) this.set(v)
    const c = eye(v, p), q = world(v, p.at), k = Math.min(w / v.w, h / v.h) * v.h / 2, asp = v.w / v.h, z = G.hover * v.R, g = z / c.cam[2]
    gl.viewport(0, 0, w, h); gl.uniform4f(u.box, w / 2 - asp * k, h / 2 - k, k, asp); gl.uniform1f(u.px, 1 / k)
    gl.uniform3f(u.cam, ...c.cam); gl.uniform3f(u.cr, ...c.r); gl.uniform3f(u.cu, ...c.u); gl.uniform3f(u.cf, ...c.f)
    gl.uniform3f(u.lc, q[0] + (c.cam[0] - q[0]) * g, q[1] + (c.cam[1] - q[1]) * g, z); const n = Math.hypot(p.tilt[0], p.tilt[1], 1); gl.uniform3f(u.ln, p.tilt[0] / n, p.tilt[1] / n, 1 / n)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  get lost() { return this.gl.isContextLost() }
  free() { const gl = this.gl; for (const t of this.tex) gl.deleteTexture(t); gl.deleteProgram(this.pr); gl.getExtension('WEBGL_lose_context')?.loseContext(); this.cv.width = this.cv.height = 1 }
}

const FAR = 5.6
/** The camera. The card answers the glass by leaning a hair towards it, which is the camera leaning the other way. */
function eye(v: View, p: Pose): { cam: V3; r: V3; u: V3; f: V3 } {
  const q = world(v, p.at), a = v.pitch - q[1] * .012, b = q[0] * .014, sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b)
  return { cam: [FAR * sb * ca, -FAR * sa, FAR * cb * ca], r: [cb, 0, -sb], u: [sb * sa, ca, cb * sa], f: [-FAR * sb * ca, FAR * sa, -FAR * cb * ca] }
}
/** From the card to the table it lies on. */
function world(v: View, a: V2): V2 { const c = Math.cos(v.card.turn), s = Math.sin(v.card.turn); return [v.card.at[0] + a[0] * c - a[1] * s, v.card.at[1] + a[0] * s + a[1] * c] }
/** The spot on the card under a point of the frame, given in half heights from its middle. */
export function under(v: View, p: Pose, x: number, y: number): V2 {
  const e = eye(v, p), d = [0, 1, 2].map(i => e.f[i] + e.r[i] * x + e.u[i] * y), t = -e.cam[2] / d[2], X = e.cam[0] + d[0] * t - v.card.at[0], Y = e.cam[1] + d[1] * t - v.card.at[1], c = Math.cos(v.card.turn), s = Math.sin(v.card.turn); return [X * c + Y * s, -X * s + Y * c]
}
