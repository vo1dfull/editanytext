import type { Face, FitResult, Geom, Outline, Quad, RGB, Shadow, Style } from './types'
import { core, floats, out, raw } from './core'
import { gridShape, inkOf, spread, shape, type Layout, advance, blur, coverage, coverageLCD, lifted, nativeLCD, hasGlyphs, layout, soften, loose, quick, wider } from './raster'
import { dilate, grain, harmonicFill, patchFill } from './inpaint'
import type { FontBook } from './fonts'

const clamp = (v: number, a: number, b: number) => v < a ? a : v > b ? b : v

export interface Region {
  w: number; h: number
  I: Float32Array // observed pixels, 3 channels
  B: Float32Array // the same picture with the text taken out
  roi: Int32Array // pixel indexes that count
  angle: number
  height: number // text line height in px
  textured: boolean
  noise: number
  mono?: boolean // one channel only, used for quick shape checks
  draft?: boolean // still searching, so letters may be put together from ones drawn earlier
}

/** How far (u along, v across) a pixel sits inside the quad. 0..1 on both axes means inside. */
function quadAxes(q: Quad) {
  const [a, b, c, d] = q
  const ux = (b.x - a.x + c.x - d.x) / 2, uy = (b.y - a.y + c.y - d.y) / 2, vx = (d.x - a.x + c.x - b.x) / 2, vy = (d.y - a.y + c.y - b.y) / 2
  return { L: Math.hypot(ux, uy), H: Math.hypot(vx, vy), angle: Math.atan2(uy, ux), cx: (a.x + b.x + c.x + d.x) / 4, cy: (a.y + b.y + c.y + d.y) / 4 }
}
export function quadMask(q: Quad, w: number, h: number, padX: number, padY: number) {
  const { L, H, angle, cx, cy } = quadAxes(q), co = Math.cos(angle), si = Math.sin(angle), m = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy
    if (Math.abs(dx * co + dy * si) <= L / 2 + padX && Math.abs(-dx * si + dy * co) <= H / 2 + padY) m[y * w + x] = 1
  }
  return m
}

type Matte = { a: Float32Array; color: RGB }

/** Splits a crop into background and candidate inks. */
export function analyse(I: Float32Array, w: number, h: number, quad: Quad, back?: Float32Array | null): { region: Region; mattes: Matte[]; ink: Uint8Array } {
  const ax = quadAxes(quad), H = ax.H
  const angle = Math.abs(ax.angle) < 0.028 ? 0 : ax.angle
  const inner = quadMask(quad, w, h, 0, 0), outer = quadMask(quad, w, h, Math.max(2, H * 0.16), Math.max(2, H * 0.14))
  const roiM = quadMask(quad, w, h, Math.max(3, H * 0.3), Math.max(3, H * 0.3))
  // The most common colour in the band hugging the text is the best guess for the background.
  const hist = new Map<number, number>()
  const key = (i: number) => ((I[i * 3] + 6) / 12 | 0) << 12 | ((I[i * 3 + 1] + 6) / 12 | 0) << 6 | ((I[i * 3 + 2] + 6) / 12 | 0)
  let band = 0
  for (let i = 0; i < w * h; i++) if (outer[i]) { const wt = inner[i] ? 0.6 : 2; hist.set(key(i), (hist.get(key(i)) ?? 0) + wt); band += wt }
  let bk = 0, bn = -1; hist.forEach((n, k) => { if (n > bn) { bn = n; bk = k } })
  // Fit a colour plane to it, so soft gradients count as flat too.
  let plane = [[(bk >> 12) * 12, 0, 0], [(bk >> 6 & 63) * 12, 0, 0], [(bk & 63) * 12, 0, 0]]
  const at = (ch: number, x: number, y: number) => plane[ch][0] + plane[ch][1] * (x - w / 2) + plane[ch][2] * (y - h / 2)
  const off = back ? (i: number) => Math.max(Math.abs(I[i * 3] - back[i * 3]), Math.abs(I[i * 3 + 1] - back[i * 3 + 1]), Math.abs(I[i * 3 + 2] - back[i * 3 + 2])) : (i: number) => { const x = i % w, y = (i / w) | 0; return Math.max(Math.abs(I[i * 3] - at(0, x, y)), Math.abs(I[i * 3 + 1] - at(1, x, y)), Math.abs(I[i * 3 + 2] - at(2, x, y))) }
  for (let it = 0; it < (back ? 0 : 6); it++) {
    const thr = it < 2 ? 18 : 12, m = [0, 0, 0, 0, 0], v = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; let n = 0
    for (let i = 0; i < w * h; i++) if (outer[i] && off(i) < thr) {
      const x = i % w - w / 2, y = ((i / w) | 0) - h / 2; n++; m[0] += x; m[1] += y; m[2] += x * x; m[3] += x * y; m[4] += y * y
      for (let c = 0; c < 3; c++) { v[c][0] += I[i * 3 + c]; v[c][1] += I[i * 3 + c] * x; v[c][2] += I[i * 3 + c] * y }
    }
    if (n < 12) break
    plane = v.map(b => solve([[n, m[0], m[1]], [m[0], m[2] + 1e-3, m[3]], [m[1], m[3], m[4] + 1e-3]], b))
  }
  let inB = 0, nB = 0, inQ = 0, nQ = 0, inR = 0, nR = 0
  for (let i = 0; i < w * h; i++) { if (outer[i] && !inner[i]) { nB++; if (off(i) < 7) inB++ } else if (roiM[i] && !outer[i]) { nR++; if (off(i) < 7) inR++ } if (inner[i]) { nQ++; if (off(i) < 12) inQ++ } }
  // A glow can cover the near band and a button edge can cover the far one. Only call it texture when both are busy.
  const textured = !back && ((inB / Math.max(1, nB) < 0.72 && inR / Math.max(1, nR) < 0.8) || inQ / Math.max(1, nQ) < 0.12)
  let ink = new Uint8Array(w * h), B: Float32Array, mattes: Matte[] = []
  if (!textured) {
    const thr = 9
    for (let i = 0; i < w * h; i++) if (outer[i] && off(i) > thr) ink[i] = 1
    B = harmonicFill(I, dilate(ink, w, h, Math.max(1, Math.round(H * 0.04))), w, h)
    // Tidy: pick up faint edges that the first threshold missed.
    for (let i = 0; i < w * h; i++) if (outer[i]) { const p = i * 3; if (Math.max(Math.abs(I[p] - B[p]), Math.abs(I[p + 1] - B[p + 1]), Math.abs(I[p + 2] - B[p + 2])) > 5) ink[i] = 1 }
    B = harmonicFill(I, dilate(ink, w, h, 1), w, h)
    const px: number[] = []; let mx = 0
    const d = (i: number) => Math.hypot(I[i * 3] - B[i * 3], I[i * 3 + 1] - B[i * 3 + 1], I[i * 3 + 2] - B[i * 3 + 2])
    for (let i = 0; i < w * h; i++) if (inner[i] && ink[i]) { px.push(i); mx = Math.max(mx, d(i)) }
    const strong = px.filter(i => d(i) > mx * 0.45), cs = kmeans(I, strong.length > 6 ? strong : px, 2)
    const far = cs.length > 1 && Math.hypot(cs[0].c[0] - cs[1].c[0], cs[0].c[1] - cs[1].c[1], cs[0].c[2] - cs[1].c[2]) > 70 && cs[1].n > 0.1 * (cs[0].n + cs[1].n)
    // One ink: project on the line from background to ink. Two inks: closeness to each one.
    const mean = extreme(I, B, px, d, mx)
    if (mean) mattes.push({ color: mean, a: project(I, B, mean, outer) })
    if (far) for (const c of cs) mattes.push({ color: c.c, a: near(I, c.c, outer, 60) })
  } else {
    const core: number[] = [], ring: number[] = []
    for (let i = 0; i < w * h; i++) { if (inner[i]) core.push(i); else if (!outer[i]) ring.push(i) }
    const cs = kmeans(I, core, 6)
    const sc = cs.map(c => {
      const T = 34; let a = 0, b = 0
      for (const i of core) if (Math.hypot(I[i * 3] - c.c[0], I[i * 3 + 1] - c.c[1], I[i * 3 + 2] - c.c[2]) < T) a++
      for (const i of ring) if (Math.hypot(I[i * 3] - c.c[0], I[i * 3 + 1] - c.c[1], I[i * 3 + 2] - c.c[2]) < T) b++
      return { c: c.c, s: a / Math.max(1, core.length) - 1.2 * b / Math.max(1, ring.length) }
    }).sort((a, b) => b.s - a.s)
    for (const s of sc.slice(0, 3)) mattes.push({ color: s.c, a: near(I, s.c, outer, 70) })
    const bestA = mattes[0].a
    for (let i = 0; i < w * h; i++) if (bestA[i] > 0.2) ink[i] = 1
    B = patchFill(I, dilate(ink, w, h, 1), w, h)
  }
  const roi: number[] = []; for (let i = 0; i < w * h; i++) if (roiM[i]) roi.push(i)
  const g = grain(I, dilate(ink, w, h, 1), w, h)
  return { region: { w, h, I, B, roi: Int32Array.from(roi), angle, height: H, textured, noise: textured ? g.mid : Math.min(g.mid, g.high) }, mattes, ink }
}

function extreme(I: Float32Array, B: Float32Array, px: number[], d: (i: number) => number, mx: number): RGB | null {
  if (!px.length) return null
  const s = [0, 0, 0]; let n = 0
  for (const i of px) { const q = d(i); if (q > mx * 0.8) { s[0] += I[i * 3]; s[1] += I[i * 3 + 1]; s[2] += I[i * 3 + 2]; n++ } }
  return n ? [s[0] / n, s[1] / n, s[2] / n] : null
}
function project(I: Float32Array, B: Float32Array, c: RGB, m: Uint8Array) {
  const a = new Float32Array(m.length)
  for (let i = 0; i < m.length; i++) if (m[i]) {
    const p = i * 3, x = c[0] - B[p], y = c[1] - B[p + 1], z = c[2] - B[p + 2]
    a[i] = clamp(((I[p] - B[p]) * x + (I[p + 1] - B[p + 1]) * y + (I[p + 2] - B[p + 2]) * z) / (x * x + y * y + z * z + 1), 0, 1.7)
  }
  return a
}
function near(I: Float32Array, c: RGB, m: Uint8Array, T: number) {
  const a = new Float32Array(m.length)
  for (let i = 0; i < m.length; i++) if (m[i]) a[i] = clamp(1.25 - Math.hypot(I[i * 3] - c[0], I[i * 3 + 1] - c[1], I[i * 3 + 2] - c[2]) / T, 0, 1)
  return a
}
function kmeans(I: Float32Array, px: number[], k: number): { c: RGB; n: number }[] {
  if (!px.length) return []
  const st = Math.max(1, Math.floor(px.length / 4000)), P = px.filter((_, i) => i % st === 0)
  const cs: RGB[] = [[I[P[0] * 3], I[P[0] * 3 + 1], I[P[0] * 3 + 2]]]
  const dd = (i: number, c: RGB) => (I[i * 3] - c[0]) ** 2 + (I[i * 3 + 1] - c[1]) ** 2 + (I[i * 3 + 2] - c[2]) ** 2
  while (cs.length < k) { let b = -1, bi = 0; for (const i of P) { const v = Math.min(...cs.map(c => dd(i, c))); if (v > b) { b = v; bi = i } } if (b < 9) break; cs.push([I[bi * 3], I[bi * 3 + 1], I[bi * 3 + 2]]) }
  let ns: number[] = []
  for (let t = 0; t < 12; t++) {
    const s = cs.map(() => [0, 0, 0, 0])
    for (const i of P) { let b = 0, bd = 1e18; cs.forEach((c, j) => { const v = dd(i, c); if (v < bd) { bd = v; b = j } }); s[b][0] += I[i * 3]; s[b][1] += I[i * 3 + 1]; s[b][2] += I[i * 3 + 2]; s[b][3]++ }
    s.forEach((v, j) => { if (v[3]) cs[j] = [v[0] / v[3], v[1] / v[3], v[2] / v[3]] }); ns = s.map(v => v[3])
  }
  return cs.map((c, i) => ({ c, n: ns[i] })).sort((a, b) => b.n - a.n)
}

export function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]])
  for (let i = 0; i < n; i++) {
    let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j
    ;[M[i], M[p]] = [M[p], M[i]]
    const d = M[i][i] || 1e-9
    for (let j = 0; j < n; j++) if (j !== i) { const f = M[j][i] / d; if (f) for (let k = i; k <= n; k++) M[j][k] -= f * M[i][k] }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-9))
}

/** Extra looks on top of plain letters. Colours are always solved, never guessed. */
export interface Fx { grad: boolean; outline: number; sharp?: boolean; shadow: { dx: number; dy: number; blur: number } | null; lcd: 0 | 1 | -1; native?: string }
export const NOFX: Fx = { grad: false, outline: 0, shadow: null, lcd: 0 }

export interface Layers { L: Float32Array[][]; grad: Float32Array | null }

/** Vertical position inside the letters, -1 at the top and 1 at the baseline, for gradients. */
const span = (l: Layout, g: Geom) => [l.t / l.em * g.size, l.b / l.em * g.size, Math.cos(g.angle), Math.sin(g.angle), g.x, g.y] as const
function ramp(l: Layout, g: Geom, w: number, h: number) {
  const [top, bot, co, si] = span(l, g), r = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = -(x + 0.5 - g.x) * si + (y + 0.5 - g.y) * co; r[y * w + x] = clamp((v - top) / Math.max(1, bot - top) * 2 - 1, -1.6, 1.6) }
  return r
}

/** Draws every layer of a run: fill, outline, shadow. The fill has one or three channels. Returns where each one is kept. */
function sheets(face: Face, l: Layout, g: Geom, fx: Fx, w: number, h: number, only?: (i: number) => boolean, draft = false) {
  const soft = (k: number, s = g.sigma) => soften(k, g.gamma, s, g.halo)
  const F = fx.native ? fx.lcd ? nativeLCD(face, l, g, w, h, fx.lcd, { only, color: fx.native }).map(k => soft(k)) : [soft(coverage(face, l, g, w, h, { native: true, color: fx.native, only }))]
    : fx.lcd ? coverageLCD(face, l, g, w, h, fx.lcd, { only, draft }).map(k => soft(k)) : [soft(coverage(face, l, g, w, h, { only, draft }))]
  const o = fx.outline > 0 ? soft(coverage(face, l, g, w, h, { stroke: fx.outline, sharp: fx.sharp, only, draft })) : -1
  const s = fx.shadow ? soft(coverage(face, l, g, w, h, { dx: fx.shadow.dx, dy: fx.shadow.dy, stroke: fx.outline || undefined, sharp: fx.sharp, only, draft }), Math.hypot(g.sigma, fx.shadow.blur)) : -1
  return { F, o, s }
}

/** The same layers as plain pixels, for painting. */
export function layers(face: Face, l: Layout, g: Geom, fx: Fx, w: number, h: number, only?: (i: number) => boolean): Layers {
  const t = sheets(face, l, g, fx, w, h, only), F = t.F.map(k => lifted(k, w * h)), L = [F]
  if (t.o >= 0) { const o = lifted(t.o, w * h); for (let i = 0; i < o.length; i++) o[i] = Math.max(0, o[i] - F[0][i]); L.push([o]) }
  if (t.s >= 0) { const s = lifted(t.s, w * h); for (let i = 0; i < s.length; i++) s[i] *= Math.max(0, 1 - F[0][i] - (t.o >= 0 ? L[1][0][i] : 0)); L.push([s]) }
  return { L, grad: fx.grad ? ramp(l, g, w, h) : null }
}

export interface Eval { E: number; colors: RGB[]; slope: RGB | null }

// Pictures being compared with, the last few of them.
const held: { I: Float32Array; B: Float32Array; roi: Int32Array; at: number }[] = []; let clock = 0
export function hold(R: Region): number {
  let i = held.findIndex(q => q.I === R.I && q.B === R.B && q.roi === R.roi)
  if (i < 0) {
    if (held.length < 6) i = held.length; else { i = 0; held.forEach((q, k) => { if (q.at < held[i].at) i = k }) }
    floats(0, R.I); if (!R.mono) floats(1, R.B); raw(R.roi); aimed = null
    core.region(i, R.w, R.h, R.mono ? 1 : 3, R.roi.length, R.mono ? 0 : 1); held[i] = { I: R.I, B: R.B, roi: R.roi, at: 0 }
  }
  held[i].at = ++clock; return i
}
let aimed: Float32Array | null = null
/** Sets the shape that `alike` compares with. */
export const aim = (a: Float32Array, R: Region) => { if (aimed !== a) { floats(0, a); core.target(R.w, R.h); aimed = a } }

/** Draws the text with these settings and solves the ink colours that explain the picture best. What is left over stays in `res[to]` on the Rust side. */
export function explain(R: Region, face: Face, l: Layout, g: Geom, fx: Fx, to: 0 | 1 = 1): Eval {
  const { F, o, s } = sheets(face, l, g, fx, R.w, R.h, undefined, R.draft), k = hold(R), lcd = F.length > 1, st = R.mono ? 1 : 3
  if (fx.grad) core.ramp(k, ...span(l, g))
  const E = core.explain(k, F[0], lcd ? F[1] : -1, lcd ? F[2] : -1, o, s, fx.grad ? 1 : 0, to), v = out(12), n = 1 + (o >= 0 ? 1 : 0) + (s >= 0 ? 1 : 0)
  return { E, colors: Array.from({ length: n }, (_, i) => st === 1 ? [v[i * 3], 0, 0] : [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]]), slope: fx.grad ? [v[9], v[10], v[11]] : null }
}

export type P = 'x' | 'y' | 'size' | 'sx' | 'skew' | 'track' | 'gap' | 'sigma' | 'gamma' | 'angle' | 'ow' | 'sdx' | 'sdy' | 'sb' | 'fat' | 'halo' | 'bend' | 'taper'
export interface Cand { face: Face; g: Geom; fx: Fx; E: number; ev?: Eval; like?: number } // `like` is what is left unexplained when letters may slide a little

/** Letters drawn by the system at their real size have their own rounded widths. */
const lay = (c: { face: Face; g: Geom; fx: Fx }, text: string) => quick.on ? loose(c.face, text) : c.g.wide ? wider(layout(c.face, text), c.g.wide) : layout(c.face, text, c.fx.native ? c.g.size : undefined)

const get = (c: Cand, p: P): number => p === 'ow' ? c.fx.outline : p === 'sdx' ? c.fx.shadow!.dx : p === 'sdy' ? c.fx.shadow!.dy : p === 'sb' ? c.fx.shadow!.blur : c.g[p] ?? 0
function put(c: Cand, ps: P[], v: number[]): Cand {
  const g = { ...c.g }, fx: Fx = { ...c.fx, shadow: c.fx.shadow ? { ...c.fx.shadow } : null }
  ps.forEach((p, i) => {
    let q = v[i]
    if (p === 'ow') fx.outline = clamp(q, 0.05, g.size * 0.3); else if (p === 'sdx') fx.shadow!.dx = clamp(q, -g.size * 0.25, g.size * 0.25); else if (p === 'sdy') fx.shadow!.dy = clamp(q, -g.size * 0.25, g.size * 0.25); else if (p === 'sb') fx.shadow!.blur = clamp(q, 0, g.size * 0.3)
    else { if (p === 'size') q = Math.max(2, q); if (p === 'sigma') q = clamp(q, 0, g.size * 0.3); if (p === 'gamma') q = clamp(q, 0.45, 2); if (p === 'sx') q = clamp(q, 0.3, 3); if (p === 'skew') q = clamp(q, -0.6, 0.6); if (p === 'fat') q = clamp(q, -0.03, 0.05); if (p === 'halo') q = clamp(q, 0, 1.2); if (p === 'bend' || p === 'taper') q = clamp(q, -2e-3, 2e-3); g[p] = q }
  })
  return { face: c.face, g, fx, E: Infinity }
}

/** Levenberg-Marquardt: nudges the settings until the drawn text lands on the real pixels. */
export type Hunch = Partial<Record<P, [mean: number, give: number]>>
/** When a photo has to be done, whatever is still being tried. Never set for screenshots. */
export const halt = { at: Infinity, total: 4000 }
export const timeUp = () => performance.now() > halt.at
export function refine(R: Region, text: string, c0: Cand, ps: P[], iters: number, hunch?: Hunch): Cand {
  const l = lay(c0, text), n = ps.length
  const run = (c: Cand, to: 0 | 1 = 1) => { c.ev = explain(R, c.face, l, c.g, c.fx, to); c.E = c.ev.E; return c }
  const span = Math.max(20, advance(l, c0.g))
  const step = (p: P, c: Cand): number => { const s = c.g.size; switch (p) { case 'fat': return 0.004; case 'halo': return 0.06; case 'bend': return 0.3 / span / span; case 'taper': return 0.5 / span / span; case 'x': case 'y': return 0.25; case 'size': return s * 0.008; case 'sx': return 0.004; case 'skew': case 'angle': return 0.004; case 'track': return 0.03; case 'gap': return 0.15; case 'sigma': return c.g.sigma < 0.2 ? 0.2 : 0.08; case 'gamma': return 0.05; case 'ow': return Math.max(0.05, s * 0.004); case 'sdx': case 'sdy': return 0.15; case 'sb': return 0.15 } }
  // On a long line the smallest change of size moves the last letter by more than a stroke, and then nobody can tell which way is better.
  // So every setting is changed on its own: letters get taller while the line keeps its length and its middle, and turn around the middle, not the start.
  const has = (p: P) => ps.includes(p), W = l.width / l.em, count = l.units.length - 1, spaces = l.spaces[count] ?? 0, tall = -(l.t + l.b) / 2 / l.em
  const fine = (p: P, c: Cand) => { const d = step(p, c), L = Math.max(20, W * c.g.size * c.g.sx); switch (p) { case 'size': return Math.max(d, 0.12); case 'sx': return Math.min(d, 0.5 * c.g.sx / L); case 'angle': return Math.min(d, 0.6 / L); case 'track': return has('sx') ? Math.min(0.1, 0.6 / Math.max(1, count)) : Math.min(d, 0.4 / Math.max(1, count)); case 'gap': return Math.min(d, 0.6 / Math.max(1, spaces)); default: return d } }
  const moved = (c: Cand) => (u: number[]): Cand => {
    const v = ps.map((p, i) => get(c, p) + u[i]), at = (p: P) => ps.indexOf(p), g = c.g, d = (p: P) => { const i = at(p); return i < 0 ? 0 : u[i] }, add = (p: P, q: number) => { const i = at(p); if (i >= 0) v[i] += q }, co = Math.cos(g.angle), si = Math.sin(g.angle)
    const size = Math.max(2, g.size + d('size')), dt = d('track'); let sx = g.sx + d('sx'), low = 0, left = 0
    if (at('sx') >= 0) { if (dt && W) sx -= dt * count / (W * g.size); if (at('size') >= 0) sx *= g.size / size; v[at('sx')] = sx; left -= d('sx') * W * g.size / 2 }
    else if (d('size')) { const more = W * g.sx * (size - g.size); if (at('track') >= 0 && count > 0) add('track', -more / count); else left -= more / 2 }
    low += tall * (size - g.size); left -= d('gap') * spaces / 2; if (at('sx') < 0) left -= dt * count / 2
    { const L = W * g.size * g.sx / 2, da = d('angle'); low -= da * L }
    add('x', left * co - low * si); add('y', left * si + low * co); return put(c, ps, v)
  }
  let cur = run({ ...c0 }, 0), lam = 0.01
  // What is likely beforehand only decides where the picture itself can't.
  const pull = hunch ? ps.map(p => { const h = hunch[p]; return h ? 1 / (h[1] * h[1]) : 0 }) : null, soft = pull ? Math.max(cur.E, R.noise * R.noise * R.roi.length) / R.roi.length * 5 : 0
  const cost = (c: Cand) => { if (!pull) return c.E; let t = 0; ps.forEach((p, i) => { if (pull[i]) t += (get(c, p) - hunch![p]![0]) ** 2 * pull[i] }); return c.E + t * soft }
  for (let it = 0; it < iters; it++) {
    const v = ps.map(p => get(cur, p)), go = moved(cur), B: number[][] = []
    for (let k = 0; k < n; k++) {
      if (timeUp()) return cur
      const p = ps[k], d = fine(p, cur), t = go(ps.map((_, i) => i === k ? d : 0))
      run(t); core.slope(k, d); if (pull) B.push(ps.map((p, i) => (get(t, p) - v[i]) / d))
    }
    core.normal(n); const q = out(n * n + n), A = ps.map((_, a) => Array.from(q.subarray(a * n, a * n + n))), b = Array.from(q.subarray(n * n))
    if (pull) ps.forEach((p, i) => { if (!pull[i]) return; const w = soft * pull[i], o = v[i] - hunch![p]![0]; for (let a = 0; a < n; a++) { const q = B[a][i] * w; if (!q) continue; b[a] -= q * o; for (let z = 0; z < n; z++) A[a][z] += q * B[z][i] } })
    let ok = false, gain = 0
    for (let t = 0; t < 4; t++) {
      if (timeUp()) return cur
      const dv = solve(A.map((r, i) => r.map((x, j) => i === j ? x * (1 + lam) + 1e-6 : x)), b)
      const nx = run(go(dv))
      const e = cost(nx), e0 = cost(cur); if (e < e0) { gain = 1 - e / e0; cur = nx; core.keep(); lam = Math.max(1e-5, lam * 0.3); ok = true; break }
      lam *= 6
    }
    if (!ok || gain < 0.002) break
  }
  return cur
}

/** Sizes the font so that its ink box sits on the ink box in the picture. */
function place(face: Face, text: string, box: Box, angle: number, sigma: number, skew: number): { g: Geom; stretch: number } | null {
  const l = inkOf(face, text), fw = l.r - l.l, fh = l.b - l.t
  if (!(fw > 0 && fh > 0)) return null
  const size = box.h / fh * 1000, sx = box.w / fw * 1000 / size
  const u = box.u - l.l * size * sx / 1000, v = box.v - l.t * size / 1000
  return { g: { x: u * Math.cos(angle) - v * Math.sin(angle), y: u * Math.sin(angle) + v * Math.cos(angle), angle, size, sx, skew, track: 0, gap: 0, sigma, gamma: 1 }, stretch: sx }
}
interface Box { u: number; v: number; w: number; h: number }
function inkBox(a: Float32Array, w: number, h: number, angle: number): Box | null {
  const co = Math.cos(angle), si = Math.sin(angle)
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9
  // Ignore specks: a pixel counts only when some neighbour is inked too.
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (a[i] < 0.42) continue
    if ((a[i - 1] > 0.3 ? 1 : 0) + (a[i + 1] > 0.3 ? 1 : 0) + (a[i - w] > 0.3 ? 1 : 0) + (a[i + w] > 0.3 ? 1 : 0) < 1) continue
    const u = (x + 0.5) * co + (y + 0.5) * si, v = -(x + 0.5) * si + (y + 0.5) * co
    if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v
  }
  return u1 > u0 ? { u: u0 - 0.5, v: v0 - 0.5, w: u1 - u0 + 1, h: v1 - v0 + 1 } : null
}

/** Area-average shrink, used so that huge text is matched at a sane size first. */
export function shrink(src: Float32Array, w: number, h: number, W: number, H: number, ch: number, step = 0) {
  const pass = (s: Float32Array, n: number, N: number, stride: number, lines: number, ls: number, out: Float32Array, os: number, ols: number) => {
    const k = step || n / N
    for (let i = 0; i < N; i++) {
      const a = i * k, b = (i + 1) * k
      for (let q = Math.floor(a); q < Math.min(n, Math.ceil(b)); q++) {
        const wt = (Math.min(b, q + 1) - Math.max(a, q)) / k
        for (let j = 0; j < lines; j++) for (let c = 0; c < ch; c++) out[(i * os + j * ols) * ch + c] += s[(q * stride + j * ls) * ch + c] * wt
      }
    }
  }
  const t = new Float32Array(W * h * ch), o = new Float32Array(W * H * ch)
  pass(src, w, W, 1, h, w, t, 1, W); pass(t, h, H, W, W, 1, o, W, 1)
  return o
}

const known = new WeakMap<Float32Array, { B: Float32Array; roi: Int32Array; e: number }>()
const energy = (R: Region) => { const k = known.get(R.I); if (k && k.B === R.B && k.roi === R.roi) return k.e; let e = 0; const st = R.mono ? 1 : 3; for (const i of R.roi) for (let c = 0; c < st; c++) { const d = R.I[i * st + c] - R.B[i * st + c]; e += d * d } e ||= 1; known.set(R.I, { B: R.B, roi: R.roi, e }); return e }
export const score = (R: Region, E: number) => { const fl = R.noise * R.noise * R.roi.length * 3 * 0.9; return clamp(1 - Math.sqrt(Math.max(0, E - fl) / energy(R)), 0, 1) }

const scaleG = (g: Geom, k: number): Geom => ({ ...g, x: g.x * k, y: g.y * k, size: g.size * k, track: g.track * k, gap: g.gap * k, sigma: g.sigma * k })
const scaleFx = (f: Fx, k: number): Fx => ({ ...f, outline: f.outline * k, shadow: f.shadow ? { dx: f.shadow.dx * k, dy: f.shadow.dy * k, blur: f.shadow.blur * k } : null })

export interface FitOpts { photo?: boolean // from a camera: letters may be thicker, softer and off the grid. Gives back every likely font instead of settling on one
  until?: number // when to stop looking and take the best so far
  report?: (part: number, stage: string) => void; prefer?: Face[]; tick?: (t: string) => Promise<void> | void; only?: Face; back?: Float32Array | null }

export const T: Record<string, number> = {}
let t0 = 0; const lap = (n: string) => { const t = performance.now(); T[n] = (T[n] ?? 0) + t - t0; t0 = t }
const plainMatch = (c: Cand, R: Region, alternatives: { face: Face; match: number }[] = []): { res: FitResult } => {
  const match = score(R, c.E), ev = c.ev!
  return { res: { style: { face: c.face, geom: c.g, fill: ev.colors[0], fill2: null, outline: null, shadow: null, lcd: c.fx.lcd, native: !!c.fx.native }, match, textured: R.textured, alternatives: alternatives.length ? alternatives : [{ face: c.face, match }] } }
}

/** A PDF says exactly which font sits where and how large. Start there and only fix the last fractions of a pixel. */
function inPdf(R: Region, quad: Quad, text: string, prefer: Face[]) {
  const f = prefer.find(f => f.src === 'pdf'); if (!f || R.textured || !hasGlyphs(f, text)) return null
  const dx = quad[3].x - quad[0].x, dy = quad[3].y - quad[0].y, size = Math.hypot(dx, dy) / 1.04, t = 0.8 / 1.04
  let c: Cand = { face: f, g: { x: quad[0].x + dx * t, y: quad[0].y + dy * t, angle: R.angle, size, sx: 1, skew: 0, track: 0, gap: 0, sigma: 0, gamma: 1 }, fx: NOFX, E: Infinity }
  c = refine(R, text, c, ['x', 'y', 'size'], 3); if (score(R, c.E) < 0.6) return null
  c = refine(R, text, c, ['x', 'y', 'size', ...(text.length > 1 ? ['track' as P] : []), ...(/ /.test(text) ? ['gap' as P] : []), 'sigma', 'gamma'], 4)
  if (score(R, c.E) < 0.9) c = refine(R, text, c, ['x', 'y', 'size', 'sx', 'sigma', 'gamma'], 4)
  return score(R, c.E) > 0.86 ? plainMatch(c, R) : null
}

/** The place and size of the letters are already known, so just see which complete font lands on the same pixels. */
export async function complete(R: Region, text: string, from: Style, book: FontBook, named: Face[]): Promise<FitResult> {
  const l0 = layout(from.face, text), wide = (l0.r - l0.l) / l0.em, n = Math.max(1, l0.units.length - 1), g0 = from.geom, bare: Fx = { ...NOFX, lcd: from.lcd }
  const at = (f: Face): Cand => { const l = layout(f, text), k = (l.r - l.l) / l.em, g = { ...g0, sx: 1, track: g0.track + (wide * g0.sx - k) * g0.size / n, x: g0.x + (l0.l / l0.em - l.l / l.em) * g0.size }; const c: Cand = { face: f, g, fx: bare, E: Infinity }; c.ev = explain(R, f, l, g, bare); c.E = c.ev.E * (1 + 6 * Math.abs(Math.log(k / wide))); return c }
  const better = (cs: Cand[], m: number) => cs.sort((a, b) => a.E - b.E).slice(0, m).map(c => refine(R, text, c, text.length > 1 ? ['x', 'y', 'size', 'track', 'sigma', 'gamma'] : ['x', 'y', 'size', 'sigma', 'gamma'], 4)).sort((a, b) => a.E - b.E)
  let best = better(named.map(at), 3)
  if (!best.length || score(R, best[0].E) < 0.86) {
    const close = book.bases().filter(f => { const l = inkOf(f, text), r = (l.r - l.l) / 1000 / wide; return !f.map && !named.includes(f) && r > 0.86 && r < 1.16 }).map(at).sort((a, b) => a.E - b.E).slice(0, 5)
    const kin = [...new Set(close.flatMap(c => book.family(c.face)))].filter(f => !named.includes(f) && !close.some(c => c.face === f)); await Promise.all(kin.map(f => book.ensure(f).catch(() => {})))
    best = best.concat(better(close.concat(kin.map(at)), 4)).sort((a, b) => a.E - b.E)
  }
  if (!best.length) throw new Error('no font')
  return plainMatch(best[0], R, best.map(c => ({ face: c.face, match: score(R, c.E) }))).res
}

/** Long lines: find the font from the first words, then fit the whole line with it. */
async function byStart(I: Float32Array, w: number, h: number, quad: Quad, text: string, book: FontBook, opts: FitOpts, R: Region, mattes: Matte[], ink: Uint8Array): Promise<{ res: FitResult } | null> {
  const words = text.split(' '), n = words.length - 1; 
  if (n < 1 || text.length < 28 || R.angle || COMPLEX.test(text)) return null
  let at = 0, len = 0; while (at < n && len < 14) len += words[at++].length // enough letters to tell fonts apart
  if (at >= words.length || words.slice(0, at).join(' ').length > text.length * 0.75) return null
  // Spaces are the widest gaps in the line. Only trust them when they clearly stand out.
  for (const m of mattes.slice(0, 2)) {
    const col = new Float32Array(w), x0 = Math.max(0, Math.round(quad[0].x)), x1 = Math.min(w - 1, Math.round(quad[1].x)), y0 = Math.max(0, Math.round(quad[0].y)), y1 = Math.min(h - 1, Math.round(quad[3].y))
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (m.a[y * w + x] > 0.3) col[x]++
    const gaps: { x: number; n: number }[] = []; let run = 0, seen = false
    for (let x = x0; x <= x1; x++) { if (col[x] < 1) run++; else { if (seen && run) gaps.push({ x: x - run / 2, n: run }); run = 0; seen = true } }
    const big = gaps.slice().sort((a, b) => b.n - a.n); if (big.length < n || (big[n] && big[n - 1].n < big[n].n * 1.3)) continue
    const cut = big.slice(0, n).sort((a, b) => a.x - b.x)[at - 1].x, part = words.slice(0, at).join(' ')
    // Take the rest of the line out, or the next word would leak into the comparison.
    const J = I.slice(), c0 = Math.round(cut); for (let y = 0; y < h; y++) J.set(R.B.subarray((y * w + c0) * 3, (y + 1) * w * 3), (y * w + c0) * 3)
    let r: Awaited<ReturnType<typeof fit>>
    try { r = await fit(J, w, h, [quad[0], { x: cut, y: quad[1].y }, { x: cut, y: quad[2].y }, quad[3]], part, book, opts) } catch (e) { if ((e as Error).message === 'unreadable') continue; throw e }
    if (r.res.match < 0.6) return null
    const s = r.res.style, X: Region = R.textured ? { ...R } : R
    let c: Cand = { face: s.face, g: { ...s.geom }, fx: { grad: !!s.fill2, outline: s.outline?.w ?? 0, sharp: s.outline?.sharp, shadow: s.shadow ? { dx: s.shadow.dx, dy: s.shadow.dy, blur: s.shadow.blur } : null, lcd: s.lcd, native: s.native ? `rgb(${s.fill.map(v => Math.round(v)).join(',')})` : undefined }, E: Infinity }
    if (R.textured) { const y = layers(c.face, lay(c, text), c.g, c.fx, w, h), k = new Uint8Array(w * h); for (let i = 0; i < k.length; i++) for (const L of y.L) for (const a of L) if (a[i] > 0.03) k[i] = 1; X.B = patchFill(R.I, dilate(k, w, h, 1), w, h) }
    if (c.fx.native) { c.ev = explain(X, c.face, lay(c, text), c.g, c.fx); c.E = c.ev.E; if (score(X, c.E) < 0.97) c = climb(X, text, c) }
    else { c = refine(X, text, c, ['x', 'y', 'track', 'gap'], 4); c = refine(X, text, c, ['x', 'y', 'size', 'track', 'gap', 'sigma', 'gamma'], 5) }
    const match = score(X, c.E)
    if (match < r.res.match - 0.07 || match < 0.86) return null // look again with the whole line
    const ev = c.ev!, sl = ev.slope, cl = (v: number) => clamp(v, 0, 255), oi = c.fx.outline ? 1 : 0, f0 = ev.colors[0]
    return { res: { ...r.res, match, style: { ...s, geom: c.g, native: !!c.fx.native, fill: sl ? [cl(f0[0] - sl[0]), cl(f0[1] - sl[1]), cl(f0[2] - sl[2])] : f0, fill2: sl ? [cl(f0[0] + sl[0]), cl(f0[1] + sl[1]), cl(f0[2] + sl[2])] : null, outline: s.outline ? { ...s.outline, color: ev.colors[1] } : null, shadow: s.shadow ? { ...s.shadow, color: ev.colors[1 + oi] } : null } } }
  }
  return null
}
const COMPLEX = /[\u0900-\u0dff\u0590-\u06ff]/

export async function fit(I: Float32Array, w: number, h: number, quad: Quad, text: string, book: FontBook, opts: FitOpts = {}): Promise<{ res: FitResult; region: Region; ink: Uint8Array; cands?: Cand[] }> {
  t0 = performance.now(); for (const n in T) delete T[n]
  const { region: full, mattes, ink } = analyse(I, w, h, quad, opts.back)
  lap('analyse')
  const early = opts.only ? null : inPdf(full, quad, text, opts.prefer ?? []) ?? (opts.photo ? null : await byStart(I, w, h, quad, text, book, opts, full, mattes, ink))
  lap('early')
  if (early) return { ...early, region: full, ink }
  const k = Math.min(1, 42 / full.height)
  let R = full, MM = mattes, cutX = 0, cutY = 0, fullW = w
  if (k < 1) {
    const W = Math.max(8, Math.round(w * k)), H = Math.max(8, Math.round(h * k))
    const q2 = quad.map(p => ({ x: p.x * W / w, y: p.y * H / h })) as Quad
    const roi: number[] = []; const rm = quadMask(q2, W, H, full.height * k * 0.3, full.height * k * 0.3); rm.forEach((v, i) => { if (v) roi.push(i) })
    R = { ...full, w: W, h: H, I: shrink(I, w, h, W, H, 3), B: shrink(full.B, w, h, W, H, 3), roi: Int32Array.from(roi), height: full.height * k }
    MM = mattes.map(m => ({ color: m.color, a: shrink(m.a, w, h, W, H, 1) }))
  }
  { // Everything below only looks at the letters, so cut the picture down to them.
    let x0 = R.w, y0 = R.h, x1 = 0, y1 = 0
    for (const i of R.roi) { const x = i % R.w, y = (i / R.w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(R.w - 1, x1 + 1); y1 = Math.min(R.h - 1, y1 + 1)
    const W = x1 - x0 + 1, H = y1 - y0 + 1, S = R.w, cut = (a: Float32Array, c: number) => { const o = new Float32Array(W * H * c); for (let y = 0; y < H; y++) o.set(a.subarray(((y + y0) * S + x0) * c, ((y + y0) * S + x0 + W) * c), y * W * c); return o }
    MM = MM.map(m => ({ ...m, a: cut(m.a, 1) })); cutX = x0; cutY = y0; fullW = R.w
    R = { ...R, draft: true, w: W, h: H, I: cut(R.I, 3), B: cut(R.B, 3), roi: R.roi.map(i => ((i / S | 0) - y0) * W + i % S - x0) }
  }
  await opts.tick?.('font')
  let last = performance.now()
  /** Lets newer requests in every so often, so a search nobody needs any more stops at once. */
  const late = () => timeUp() || !!opts.until && performance.now() > opts.until
  const pause = async () => { if (opts.tick && performance.now() - last > 20) { await opts.tick('font'); last = performance.now() } }
  const hasSpace = / /.test(text.trim()), complex = /[\u0900-\u097f]/.test(text)

  // Shapes can be told apart at a small size, and small is fast.
  const z = Math.min(1, 25 / R.height), Q: Region = z === 1 ? R : (() => {
    const W = Math.max(8, Math.round(R.w * z)), H = Math.max(8, Math.round(R.h * z)), m = shrink(Float32Array.from({ length: R.w * R.h }, (_, i) => i).fill(0), R.w, R.h, W, H, 1), on = new Float32Array(R.w * R.h)
    for (const i of R.roi) on[i] = 1
    const o = shrink(on, R.w, R.h, W, H, 1), roi: number[] = []; for (let i = 0; i < m.length; i++) if (o[i] > 0.5) roi.push(i)
    return { ...R, w: W, h: H, roi: Int32Array.from(roi), height: R.height * z }
  })()
  const up = (c: Cand): Cand => z === 1 ? c : { ...c, g: scaleG(c.g, R.w / Q.w) }

  // Round one: how alike are the shapes, for every font we have? One quick look each, for each guess at the ink colour.
  const zero = new Float32Array(Q.w * Q.h), QM: Region = { ...Q, I: zero, B: zero, mono: true } // only its list of pixels matters
  type Shot = { face: Face; g: Geom; s: number }
  const small = z === 1 && !R.angle && !opts.photo, tell = (p: number, s: string) => opts.report?.(p, s)
  const rate = (face: Face, box: Box, bt: Float32Array, tn: number, skew = 0, fat = 0, soft = 0.75): Shot | null => {
    if (!hasGlyphs(face, text)) return null
    const p = place(face, text, box, R.angle, 0.6, skew)
    // Small letters are only a few pixels high, so the width says more about their size.
    if (p && small && !skew && Math.abs(p.stretch - 1) < 0.16) { const l = inkOf(face, text), z = (box.w - 0.4) / (l.r - l.l) * 1000; p.g = { ...p.g, size: z, sx: 1, x: box.u + 0.2 - l.l * z / 1000, y: Math.round(box.v + box.h - l.b * z / 1000) } }
    if (!p || p.g.size > Q.height * 4 || p.stretch > 2.6 || p.stretch < 0.38) return null
    const q = hold(QM); aim(bt, Q); core.alike(soften(shape(face, text, p.g, Q.w, Q.h, fat * p.g.size), 1, soft), q, 0); const o = out(6), bb = o[0], ab = o[5]
    return { face, g: p.g, s: ab / Math.sqrt(bb * tn + 1e-6) - 0.08 * Math.abs(Math.log(p.stretch)) - tierCost(face) }
  }
  const tierCost = (f: Face) => f.src === 'pdf' || f.src === 'user' ? -0.02 : f.tier === 2 ? 0.012 : f.tier === 1 ? 0.004 : 0
  const start = (t: { face: Face; g: Geom }): Cand => {
    // Treat a small stretch as letter spacing first, which is far more common.
    const g = { ...t.g }, l = layout(t.face, text), n = Math.max(1, l.units.length - 1)
    if (Math.abs(g.sx - 1) < 0.35 && l.units.length > 1) { const total = (l.r - l.l) * g.size / l.em; g.track = total * (g.sx - 1) / n; g.x += l.l * g.size * (g.sx - 1) / l.em * Math.cos(g.angle); g.sx = 1 }
    if (opts.photo) g.fat = 0
    return { face: t.face, g, fx: NOFX, E: Infinity }
  }
  let faces = opts.only ? [opts.only] : book.bases(complex)
  if (complex && !opts.only) { faces = faces.filter(book.hasScript); await Promise.all(faces.map(f => book.ensureScript(f))) }
  const prefer = opts.only ? [] : opts.prefer ?? []
  // Families whose bold is not at hand get a thickened stand-in, so bold text can still find them.
  const heavy = new Set(faces.filter(f => f.weight >= 600).map(f => f.family))
  const lead = new Set<Face>(); { const by = new Map<string, Face[]>(); for (const f of faces) { const k = f.family + (f.italic ? '/i' : ''); by.set(k, [...(by.get(k) ?? []), f]) } for (const fs of by.values()) for (const w of [400, 700]) lead.add(fs.reduce((a, b) => Math.abs(b.weight - w) < Math.abs(a.weight - w) ? b : a)) }
  const basic: P[] = ['x', 'y', 'size', 'track', 'sigma']; if (text.length < 2) basic.splice(3, 1, 'sx'); if (opts.photo) basic.push('fat')

  /** Lines each font up properly on the ink shape before comparing. */
  const quick = async (sh: Shot[], M: Region): Promise<Cand[]> => {
    const one = (c: Cand) => { const t = refine(M, text, c, basic, 1); t.E *= 1 + 3 * Math.max(-0.02, tierCost(c.face)); return t }
    const all = async (cs: Cand[]) => { const o: Cand[] = []; for (const c of cs) { await pause(); if (o.length > 5 && late()) break; o.push(one(c)) } return o }
    const a = (await all(sh.map(start))).sort((p, q) => p.E - q.E), n = Math.max(12, Math.ceil(a.length * 0.45))
    return (await all(a.slice(0, n))).concat(a.slice(n)).sort((p, q) => p.E - q.E)
  }
  /** The same quick look, but drawn on the pixel grid the way small screen text is.
   *  At these sizes the height is only a handful of pixels, so the width decides the size. */
  const rateGrid = (face: Face, box: Box, tn: number, bt: Float32Array, steps: number[] | number, base?: Geom, soft = 0.5, parts = [0, 0.5]): Shot | null => {
    if (!hasGlyphs(face, text)) return null
    let best: Shot | null = null; const l0 = inkOf(face, text), n = Array.from(text).length
    const byW = box.w / (l0.r - l0.l) * 1000, byH = box.h / (l0.b - l0.t) * 1000, spaced = !base && n > 1 && (byW > byH * 1.16 || byW < byH * 0.86)
    const est = base ? base.size : (spaced || typeof steps === 'number' ? Math.round(byH * 2) / 2 : Math.max(4, Math.round(byW + 0.15))); if (!(est > 3) || est > Q.height * 4) return null
    // Letter spacing is rare, so the plain sizes always get a try as well.
    const ways: [number, boolean][] = typeof steps !== 'number' ? steps.map(d => [est + d, spaced]) : [...fitting(face, text, box.w - 0.4, byW, steps).map(z => [z, false] as [number, boolean]), ...(spaced || (steps > 2 && n > 4 && byW > byH * 1.035) ? [-0.5, 0, 0.5].map(d => [est + d, true] as [number, boolean]) : [])]
    for (const [size, loose] of ways) {
      const slack = loose ? (box.w - (l0.r - l0.l) * size / 1000) / (n - 1) : 0, track = base ? base.track : Math.round(slack * 4) / 4
      if (Math.abs(track) > size * 0.6) continue
      // Words may start between two pixels, and that changes how every letter in them looks.
      const cxm = (l0.l + l0.r) / 2 * size / 1000 + track * (n - 1) / 2, y = Math.round(box.v + box.h - l0.b * size / 1000), x0 = base ? base.x : Math.round(box.u + box.w / 2 - cxm)
      for (const part of parts) {
        const g: Geom = { x: x0 + part, y, angle: 0, size, sx: 1, skew: 0, track, gap: 0, sigma: 0, gamma: 1 }
        const q = hold(QM); aim(bt, Q); core.alike(soften(track ? coverage(face, layout(face, text, size), g, Q.w, Q.h, { native: true }) : gridShape(face, text, g, Q.w, Q.h), 1, soft), q, 1); const v = out(10), bb = 1e-6 + v[0]
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const ab = v[5 + dy * 3 + dx]
          const s = ab / Math.sqrt(bb * tn + 1e-6) - tierCost(face) - (track ? 0.01 : 0); if (!best || s > best.s) best = { face, g: { ...g, x: g.x + dx, y: g.y + dy }, s }
        }
      }
    }
    return best
  }
  const uniq = <T extends { face: Face }>(a: T[], n: number, by: (f: Face) => string) => { const s = new Set<string>(), o: T[] = []; for (const t of a) { const k = by(t.face); if (!s.has(k)) { s.add(k); o.push(t); if (o.length >= n) break } } return o }

  // Plain screen text usually matches to the pixel straight away. If it does, there is nothing left to search for.
  let ahead: Face | null = null // a font that is clearly the one, even if it does not land exactly
  const sure = (cs: Cand[], need = 0.95): Cand[] | undefined => {
    const out: Cand[] = []
    const X = { ...full, B: full.B }
    for (const c0 of cs) {
      let c: Cand = { ...c0, g: { ...scaleG({ ...c0.g, x: c0.g.x + cutX, y: c0.g.y + cutY }, k < 1 ? w / fullW : 1) } }
      c.ev = explain(X, c.face, layout(c.face, text), c.g, c.fx); c.E = c.ev.E
      let b: Cand | null = null
      for (const lcd of [0, 1, -1] as const) { const t = gridOne(X, text, { ...c, fx: { ...NOFX, lcd } }); if (t && (!b || t.E < b.E * (lcd ? 0.85 : 1))) b = t }
      if (b) out.push(b)
      if (b && score(X, b.E) > 0.6) { const t = climb(X, text, b); out[out.length - 1] = t; if (score(X, t.E) > 0.985) break }
    }
    out.sort((p, q) => p.E - q.E);
    const rival = out.find(c => c.face.family !== out[0].face.family); if (rival && out.length > 5 && score(X, out[0].E) > 0.8 && 1 - score(X, out[0].E) < (1 - score(X, rival.E)) * 0.72) ahead = out[0].face
    return out[0] && score(X, out[0].E) > need ? out : undefined
  }

  /** The same for large or smooth text, where letters are not tied to the pixel grid. */
  const smooth = (c: Cand | undefined, need = 0.94): Cand[] | undefined => {
    if (!c || full.textured || score(R, c.E) < 0.86) return
    const s = k < 1 ? w / fullW : 1, X = { ...full, B: full.B }
    let t: Cand = { ...c, g: scaleG({ ...c.g, x: c.g.x + cutX, y: c.g.y + cutY }, s) }
    t.g.sigma = Math.min(t.g.sigma, 0.4 + t.g.sigma * 0.3)
    t = refine(X, text, t, [...basic, 'gamma', ...(hasSpace ? ['gap' as P] : [])], 6)
    return score(X, t.E) > need ? [t] : undefined
  }

  const guess = async (m: Matte) => {
    const ma = z === 1 ? m.a : shrink(m.a, R.w, R.h, Q.w, Q.h, 1)
    const box = inkBox(ma, Q.w, Q.h, Q.angle); if (!box || box.h < 2) return null
    const bt = blur(ma.slice(), Q.w, Q.h, 0.75); let tn = 0; for (const i of Q.roi) tn += bt[i] * bt[i]
    const M: Region = { ...Q, I: Float32Array.from(ma, v => v * 140), B: zero, mono: true, noise: 0 }
    let grid: Shot[] = []
    // Every font gets one quick look, made from letters drawn once. Real drawing is kept for the likely ones.
    const seenAt = new Map<number, Shot[]>()
    const look = async (bx = box, fuzz = 0) => {
      const had = seenAt.get(fuzz); if (had) return had; const looks: Shot[] = [], soft = Math.hypot(0.75, fuzz)
      let seen = 0; const see = async (fs: Iterable<Face>) => { for (const f of fs) { await pause(); if (late() && looks.length > 40) break; if (!(++seen & 15)) tell(0.05 + 0.3 * seen / (seen + faces.length * 0.4), 'look'); const r = rate(f, bx, bt, tn, 0, 0, soft); if (r) looks.push(r); if (f.src === 'lib' && !opts.only && !heavy.has(f.family)) { const q = rate(f, bx, bt, tn, 0, 0.022, soft); if (q) looks.push(q) } } }
      // Regular and bold of every family first, then the weights in between for those that came close.
      const first = new Set([...prefer, ...(small ? faces.filter(f => lead.has(f)) : faces)]); await see(first)
      if (first.size < faces.length) { const near = new Set(uniq(looks.sort((p, q) => q.s - p.s), 22, f => f.family).map(t => t.face.family)); await see(faces.filter(f => near.has(f.family) && !first.has(f))) }
      seenAt.set(fuzz, looks.sort((p, q) => q.s - p.s)); return looks
    }
    let shots: Shot[] = []
    const scan = async (soft: number, fuzz = 0, from = 0, to = 1e9, near = 150) => {
      // Blur makes letters look bigger than they are.
      const bx = { u: box.u + fuzz * 0.45, v: box.v + fuzz * 0.45, w: Math.max(2, box.w - fuzz * 0.9), h: Math.max(2, box.h - fuzz * 0.9) }
      const b5 = blur(ma.slice(), Q.w, Q.h, 0.5); let t5 = 0; for (const i of Q.roi) t5 += b5[i] * b5[i]
      tell(0.38 + from / 400, 'fonts'); const more: Shot[] = []; for (const f of [...new Set([...prefer, ...(await look(bx, fuzz)).map(t => t.face)])].slice(from, to)) { await pause(); if (late()) break; const t = rateGrid(f, bx, t5, b5, 1, undefined, soft); if (t) more.push(t) }
      shots = (from ? shots : []).concat(more).sort((p, q) => q.s - p.s)
      grid = uniq([...shots.slice(0, near), ...(await look(bx, fuzz)).slice(0, near >> (from ? 1 : 0))], 999, f => f.key).map(t => { let v: Shot | null = shots.find(q => q.face === t.face) ?? null; const o = rateGrid(t.face, bx, t5, b5, 3, undefined, soft); if (o && (!v || o.s > v.s)) v = o; if (v) { const o = rateGrid(t.face, bx, t5, b5, [0], v.g, soft, [-0.25, 0.25]); if (o && o.s > v.s) v = o } return v ?? { ...t, s: 0 } }).sort((p, q) => q.s - p.s)

    }
    if (prefer.length && !opts.only && !R.angle && !complex && !opts.photo) for (const f of prefer.filter(f => f.src === 'pdf' || !small)) { // a PDF's own font, or the last one used
      const p = hasGlyphs(f, text) && place(f, text, box, 0, 0.6, 0)
      const hit = p ? smooth(refine(M, text, start({ face: f, g: p.g }), basic, 3).E < Infinity ? refine(R, text, up(refine(M, text, start({ face: f, g: p.g }), basic, 3)), basic, 3) : undefined) : undefined
      lap('own'); if (hit) return { m, M, grid, looks: [] as Shot[], top: [], hit }
    }
    if (prefer.length && !opts.only && !R.angle && !complex && !opts.photo) { // text in one picture tends to share a font, so ask the last ones first
      const c = small ? prefer.map(f => rateGrid(f, box, 1, ma, [-0.5, 0, 0.5])).filter(x => !!x).map(t => ({ face: t!.face, g: t!.g, fx: NOFX, E: Infinity }))
        : prefer.map(f => { const p = hasGlyphs(f, text) && place(f, text, box, 0, 0.6, 0); return p ? refine(R, text, up(start({ face: f, g: p.g })), basic, 4) : null }).filter(x => !!x) as Cand[]
      const hit = c.length ? sure(c, 0.965) : undefined; lap('prefer')
      if (hit) return { m, M, grid, looks: [] as Shot[], top: [], hit }
    }
    if (small && !opts.only) {
      // The likely fonts first. If one of them lands exactly there is no need to look at the rest.
      const tried = new Set<Face>(), go = () => sure(grid.filter(t => !tried.has(t.face)).slice(0, 12).map(t => { tried.add(t.face); return { face: t.face, g: t.g, fx: NOFX, E: Infinity } }))
      await look(); lap('look'); await scan(0.5, 0, 0, 24, 14); lap('grid'); let hit = go(); lap('fast')
      if (!hit && !ahead) { await scan(0.5, 0, 24, 90, 30); lap('rest'); hit = go(); lap('fast') }
      if (hit) return { m, M, grid, looks: [] as Shot[], top: [], hit }
    }
    const a = await look(); if (!a.length) return null
    lap('s1')
    if (opts.only) return { m, M, grid, looks: a, hit: undefined as Cand[] | undefined, top: await quick([a[0], ...(opts.only.italic ? [] : [0.2, -0.2].map(k => rate(opts.only!, box, bt, tn, k)).filter(x => !!x) as Shot[])], M) }
    if (!small && !R.angle && !opts.photo) { const near = uniq(a, 16, f => f.key).map(t => refine(R, text, up(start(t)), basic, 2)).sort((p, q) => p.E - q.E).slice(0, 4).map(c => refine(R, text, c, basic, 2)); const hit = smooth(near[0]) ?? (score(R, near[0].E) > 0.55 ? sure(near) : undefined); lap('fast'); if (hit) return { m, M, grid, looks: [] as Shot[], top: [], hit } }
    if (small) { // blurry text needs an equally blurry comparison
      const s = (await quick(uniq(a, 12, f => f.key), M)).slice(0, 5).map(c => c.g.sigma).sort((p, q) => p - q)[2] ?? 0
      if (s > 0.6 && !ahead) { await scan(Math.hypot(s, 0.5), s, 0, 48, 20) }
      grid = grid.map(t => ({ ...t, g: { ...t.g, sigma: s > 0.6 ? s : 0 } }))
    }
    const firstQ = ahead ? a.filter(t => t.face.family === ahead!.family).slice(0, 4) : uniq(a, small ? 26 : 48, f => f.key); for (const t of grid.slice(0, 16)) if (!firstQ.some(q => q.face === t.face)) firstQ.push(t)
    let q = await quick(firstQ, M)
; lap('s2'); tell(0.5, 'fonts'); await opts.tick?.('weight')
    // Round two: every weight and slant of the closest families.
    const sib = uniq(q, 10, f => f.family).flatMap(c => book.family(c.face)).filter(f => !q.some(c => c.face === f) && !(f.src === 'lib' && faces.includes(f)))
    await Promise.all(sib.map(f => book.ensure(f).catch(() => {})))
    if (complex) await Promise.all(sib.map(f => book.ensureScript(f).catch(() => {})))
    const more = sib.map(f => rate(f, box, bt, tn)).filter(x => !!x) as Shot[]
    q = q.slice(0, 24).concat(await quick(more.sort((a, b) => b.s - a.s).slice(0, 24), M)).sort((a, b) => a.E - b.E)
    if (score(M, q[0].E) < 0.8) { // nothing upright fits, so try leaning the letters
      const sk = a.filter(t => !t.face.italic).slice(0, 14).flatMap(t => [0.2, -0.2].map(k => rate(t.face, box, bt, tn, k))).filter(x => !!x) as Shot[]
      q = q.concat(await quick(sk, M)).sort((a, b) => a.E - b.E)
    }
    lap('s3'); return { m, M, grid, looks: a, top: q, hit: undefined as Cand[] | undefined }
  }
  const psFor = (c: Cand, base: P[]): P[] => [...(c.fx.native ? ['sigma', 'gamma'] as P[] : base), ...(c.fx.outline ? ['ow' as P] : []), ...(c.fx.shadow ? ['sdx', 'sdy', 'sb'] as P[] : [])]
  const byE = (a: Cand, b: Cand) => a.E - b.E

  let hit: Cand[] | undefined
  const done = (win: Cand, F: Region, all: Cand[]) => {
    lap('final')
    const alts: { face: Face; match: number }[] = []
    for (const c of all.sort((a, b) => a.E - b.E)) if (!alts.some(a => a.face.key === c.face.key)) alts.push({ face: c.face, match: score(hit ? full : R, c.E) })
    const ev = win.ev!
    const fill = ev.colors[0], sl = ev.slope
    const cl = (v: number) => clamp(v, 0, 255)
    const oi = win.fx.outline ? 1 : 0
    const style: Style = {
      face: win.face, geom: win.g,
      fill: sl ? [cl(fill[0] - sl[0]), cl(fill[1] - sl[1]), cl(fill[2] - sl[2])] : fill,
      fill2: sl ? [cl(fill[0] + sl[0]), cl(fill[1] + sl[1]), cl(fill[2] + sl[2])] : null,
      outline: win.fx.outline ? { w: win.fx.outline, sharp: win.fx.sharp, color: ev.colors[1] } as Outline : null,
      shadow: win.fx.shadow ? { ...win.fx.shadow, color: ev.colors[1 + oi] } as Shadow : null,
      lcd: win.fx.lcd, native: !!win.fx.native,
    }
    return { res: { style, match: score(F, win.E), textured: full.textured, alternatives: alts.slice(0, 12) }, region: F, ink }
  }

  let c1: Cand[] = [], bestE = Infinity
  const guesses: NonNullable<Awaited<ReturnType<typeof guess>>>[] = []
  const near2 = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 45
  MM = MM.filter((m, i) => !MM.slice(0, i).some(q => near2(q.color, m.color)))
  for (const m of MM) { const g = await guess(m); if (g?.hit) { hit = g.hit; break } if (g) guesses.push(g) }
  if (hit) return done(hit[0], full, hit)
  if (!guesses.length) throw new Error('unreadable')
  guesses.sort((a, b) => score(b.M, b.top[0].E) - score(a.M, a.top[0].E))
  tell(0.62, 'fit'); await opts.tick?.('fit')

  // Round three: draw the original word with each finalist and compare real pixels.
  for (const { top, M, grid } of guesses.slice(0, 3)) {
    if (c1.length && late()) break
    if (c1.length && (score(R, c1[0].E) > 0.9 || score(M, top[0].E) < score(guesses[0].M, guesses[0].top[0].E) * 0.6)) break
    const pick = uniq(top, opts.only ? 3 : 10, f => f.key); for (const p of prefer) { const c = top.find(t => t.face.key === p.key); if (c && !pick.includes(c)) pick.push(c) }
    let c = pick.map(t => refine(R, text, up(t), basic, 3)).sort(byE)
    lap('lm'); if (opts.photo) { c1 = c.concat(c1).sort(byE); bestE = c1[0].E; await pause(); continue }
    tell(0.7, 'fit')
    // Screens often tint letter edges red and blue. Settle that before looking for real effects.
    let lcd: 0 | 1 | -1 = 0
    for (const d of [1, -1] as const) { const t = refine(R, text, { ...c[0], fx: { ...NOFX, lcd: d } }, basic, 3); if (t.E < c[0].E * 0.85) { lcd = d; c = c.map(q => refine(R, text, { ...q, fx: { ...NOFX, lcd } }, basic, 2)).sort(byE); break } }
    lap('lcd')
    // Small screen text sits on the pixel grid, and each font bends to it in its own way. Try that for a wider group.
    if (k === 1 && !R.angle) {
      const from: Cand[] = [...grid.slice(0, 20).map(t => ({ face: t.face, g: t.g, fx: NOFX, E: 0 })), ...top.filter(t => !t.g.skew).slice(0, 16).map(up)]
      const wide = uniq(from.filter(t => !c.some(q => q.face === t.face)), 26, f => f.key).map(t => { const q: Cand = { ...t, fx: { ...NOFX, lcd } }; q.ev = explain(R, q.face, layout(q.face, text), q.g, q.fx); q.E = q.ev.E; return q })
      const n1 = [...c.filter(q => !q.g.skew), ...wide].map(q => gridOne(R, text, q)).filter(q => !!q).sort((a, b) => a!.E - b!.E) as Cand[]
      c = c.concat(n1.slice(0, 8).map(q => tryNative(R, text, c.find(o => o.face === q.face && !o.fx.native) ?? wide.find(o => o.face === q.face) ?? q)))
      c.sort(byE)
      if (!lcd && c[0].fx.native) for (const d of [1, -1] as const) { const t = climb(R, text, { ...c[0], fx: { ...c[0].fx, lcd: d } }); if (t.E < c[0].E * 0.8 && t.E < explain(R, c[0].face, lay(c[0], text), c[0].g, c[0].fx).E * 0.8) { c = c.map(q => q.fx.native ? climb(R, text, { ...q, fx: { ...q.fx, lcd: d } }) : q).sort(byE); break } }
    }
    lap('native')
    // Outline, shadow and gradient are found on the leading font, then every finalist is judged with them on.
    let lead = await effects(R, text, c[0], psFor, basic, pause)
    const rival = c.find(q => q.face.family !== c[0].face.family)
    if (rival && !c1.length && score(R, lead.E) < 0.84) { const alt = await effects(R, text, rival, psFor, basic, pause); if (alt.E < lead.E) lead = alt }
    if (lead.fx.outline || lead.fx.shadow || lead.fx.grad) c = uniq(c, score(R, lead.E) > 0.9 ? 3 : 7, f => f.key).map(q => { const n = { ...q, fx: { ...lead.fx, native: q.fx.native } }; return refine(R, text, n, psFor(n, basic), 4) }).concat(lead, c.slice(0, 3)).sort(byE)
    lap('fx')
    if (c[0].E < bestE) { bestE = c[0].E; c1 = c.concat(c1) } else c1 = c1.concat(c)
    c1.sort(byE)
    await opts.tick?.('fit')
  }

  if (opts.photo) return { ...done(c1[0], full, c1), cands: uniq(c1, 10, f => f.key).map(c => ({ ...c, g: scaleG({ ...c.g, x: c.g.x + cutX, y: c.g.y + cutY }, k < 1 ? w / fullW : 1) })) }
  tell(0.82, 'fit')
  // Last round: let the details move too.
  // From here on everything is really drawn.
  const X: Region = { ...R, draft: false }, real = (c: Cand): Cand => { const ev = explain(X, c.face, lay(c, text), c.g, c.fx); return { ...c, ev, E: ev.E } }
  const more: P[] = [...basic, 'gamma', ...(hasSpace ? ['gap' as P] : [])]
  if (late()) { const c = real(c1[0]); return done({ ...c, g: scaleG({ ...c.g, x: c.g.x + cutX, y: c.g.y + cutY }, k < 1 ? w / fullW : 1), fx: scaleFx(c.fx, k < 1 ? w / fullW : 1) }, R, c1) }
  const two = uniq(c1, c1[0].fx.outline || c1[0].fx.shadow ? 2 : 4, f => f.key).concat(c1.slice(0, 1)).flatMap((c, i) => {
    if (score(R, c1[0].E) > 0.985 && i) return []
    const near = c.fx.native ? c : refine(R, text, c, psFor(c, more), 8), a = refine(X, text, near, psFor(c, more), c.fx.native ? 8 : 4), out = [a]
    if (!c.fx.native && text.length > 1 && Math.abs(c.g.track) > 0.15) {
      const l = layout(c.face, text), tot = advance(l, c.g), nat = l.width * c.g.size / l.em
      out.push(refine(X, text, { ...c, g: { ...c.g, track: 0, gap: 0, sx: tot / nat } }, psFor(c, [...(more.filter(p => p !== 'track') as P[]), 'sx']), 8))
    }
    if (!c.face.italic && !c.fx.native) { const s = refine(X, text, a, psFor(a, [...more, 'skew']), 5); if (s.E < a.E * 0.85) out.push(s) }
    return out
  })
  two.push(...c1.slice(0, 4).map(real))
  // Between near ties take the plainer explanation: no stretch, no slant.
  const cost = (c: Cand) => c.E * (1 + (c.fx.native && !c.g.track ? 0 : k === 1 && small && !c.fx.native && Math.abs(c.g.track) > 0.08 ? 0.05 : 0.02) + (Math.abs(c.g.sx - 1) > 0.004 ? 0.04 : 0) + (c.g.skew ? 0.04 : 0) + (c.face.tier === 2 ? 0.05 : 0) + (c.face.src === 'lib' ? 0.01 : 0) ) + R.noise * R.noise * R.roi.length * 0.3
  two.sort((a, b) => cost(a) - cost(b))
  let win = two[0]
  const ang = win.fx.native ? win : refine(X, text, win, psFor(win, [...more, 'angle']), 5); if (ang.E < win.E * 0.9 && Math.abs(ang.g.angle - win.g.angle) > 0.002) win = ang

  const scaleBack = k < 1 ? w / fullW : 1
  let F = full
  win = { ...win, g: { ...win.g, x: win.g.x + cutX, y: win.g.y + cutY } }
  if (k < 1) win = { ...win, g: scaleG(win.g, scaleBack), fx: scaleFx(win.fx, scaleBack) }
  if (full.textured) { // now that we know the letters, rebuild what is behind them properly
    F = { ...full, B: rebuild(full, text, win, ink) }
  }
  const seen = (c: Cand) => { c.ev = explain(F, c.face, lay(c, text), c.g, c.fx); c.E = c.ev.E; return c }
  win = seen(win)
  if (full.textured) for (const c of uniq(c1, 3, f => f.key)) { const t = seen({ ...c, g: scaleG({ ...c.g, x: c.g.x + cutX, y: c.g.y + cutY }, scaleBack), fx: scaleFx(c.fx, scaleBack) }), n = tryNative(F, text, t); if (n.E < win.E) win = n }
  const nat = tryNative(F, text, win); if (nat.E < win.E) win = nat
  if ((k < 1 || full.textured) && score(F, win.E) < 0.97) { const t = refine(F, text, win, psFor(win, more), k < 0.6 ? 3 : k < 1 ? 5 : 6); if (t.E < win.E) win = t; if (!win.fx.native) win = tryNative(F, text, win) }
  tell(0.92, 'fit'); await opts.tick?.('fit')
  win = settle(F, text, polish(F, text, win, seen))
  // Nothing we have is the real font. Then the one to use is the one whose letters look most alike, whatever their spacing.
  if (!late() && !opts.only && !complex && !R.angle && !full.textured && !win.fx.outline && score(F, win.E) < 0.66) {
    await pause(); const bl = blocks(full), s = await kin(R, guesses[0].m.a, text, bl.n > 1 ? faces.filter(f => PIXEL.test(f.key)) : [...new Set([win.face, ...guesses[0].looks.slice(0, 110).map(t => t.face), ...faces.filter(f => f.tier === 2 && f.weight === 400).slice(0, 12)])], pause, tierCost)
    if (s && (bl.n > 1 || s.face === win.face || s.lead > 0.035)) {
      const g: Geom = { ...s.g, x: s.g.x + cutX, y: s.g.y + cutY, sigma: 0 }, put = scaleG(g, scaleBack), at: Geom = { ...put, x: cutX * scaleBack, track: 0 }, fx: Fx = { ...win.fx, native: '' }
      const em = bl.n > 1 ? squares(s.face) * bl.n : 0, sq = em > 0 && Math.round(put.size / em) > 0 && Math.abs(Math.log(put.size / em / Math.round(put.size / em))) < 0.24; if (sq) { // onto the same squares as the picture
        const snap = (v: number, o: number) => Math.round((v - o) / bl.n) * bl.n + o; put.size = Math.round(put.size / em) * em; put.track = Math.round(put.track / bl.n) * bl.n; put.y = snap(put.y, bl.y); put.x = snap(put.x, bl.x); at.y = put.y
      }
      let c: Cand | null = null; for (const sigma of [0, 0.25, 0.45, 0.7, 1, 1.5, 2.2]) { const ev = explain(F, s.face, s.l, { ...at, sigma }, fx); if (!c || ev.E < c.E) c = { face: s.face, g: { ...at, sigma }, fx, ev, E: ev.E } }
      c = settle(F, text, c!, s.l); const r = done({ ...c, g: { ...put, sigma: sq ? 0 : c.g.sigma } }, F, c1.concat(two)); r.res.match = Math.min(0.71, r.res.match); return r
    }
  }
  lap('kin'); return done(win, F, c1.concat(two))
}

/** More fonts for the list, judged on the same pixels and in the same way as the one in use. */
export async function alike(F: Region, text: string, s: Style, fx: Fx, faces: Face[], ms: number): Promise<{ face: Face; match: number }[]> {
  const k = Math.min(1, 42 / F.height), W = k < 1 ? Math.max(8, Math.round(F.w * k)) : F.w, H = k < 1 ? Math.max(8, Math.round(F.h * k)) : F.h, z = W / F.w; let R: Region = { ...F, draft: true }
  if (k < 1) { const on = new Float32Array(F.w * F.h); for (const i of F.roi) on[i] = 1; const o = shrink(on, F.w, F.h, W, H, 1), roi: number[] = []; o.forEach((v, i) => { if (v > 0.5) roi.push(i) }); R = { ...R, w: W, h: H, I: shrink(F.I, F.w, F.h, W, H, 3), B: shrink(F.B, F.w, F.h, W, H, 3), roi: Int32Array.from(roi), height: F.height * k } }
  const g = scaleG(s.geom, z), f0: Fx = { ...scaleFx(fx, z), native: undefined }, l0 = layout(s.face, text), long = advance(l0, g), top = l0.t / l0.em, out: { face: Face; match: number }[] = [], t = performance.now()
  for (const face of faces) {
    if (performance.now() - t > ms) break; const l = layout(face, text), size = g.size * Math.max(0.6, Math.min(1.6, top / (l.t / l.em))), gaps = Math.max(1, l.units.length - 1), track = Math.max(-0.08 * size, Math.min(0.12 * size, (long - l.width * size / l.em) / gaps))
    const c = refine(R, text, { face, g: { ...g, size, track, sx: 1, skew: 0, gap: 0 }, fx: f0, E: Infinity }, ['x', 'y', 'size', 'track', 'sigma'], 3), m = score(R, c.E); if (m > 0) out.push({ face, match: m }); await new Promise(r => setTimeout(r))
  }
  return out
}

function rebuild(R: Region, text: string, c: Cand, ink: Uint8Array) {
  const y = layers(c.face, lay(c, text), c.g, c.fx, R.w, R.h), m = new Uint8Array(R.w * R.h)
  for (let i = 0; i < m.length; i++) { let s = 0; for (const L of y.L) for (const a of L) s = Math.max(s, a[i]); if (s > 0.03) m[i] = 1 }
  
  return patchFill(R.I, dilate(m, R.w, R.h, 1), R.w, R.h)
}

/** Puts the outline or shadow back on letters that were matched without it, using the untouched picture. */
export async function dress(R: Region, text: string, s: Style, rim: { w: number; color: RGB } | null): Promise<{ style: Style; match: number }> {
  const bare: Cand = { face: s.face, g: { ...s.geom }, fx: { ...NOFX, lcd: s.lcd, native: s.native ? `rgb(${s.fill.map(v => Math.round(v)).join(',')})` : undefined }, E: Infinity }
  const see = (c: Cand): Cand => { const ev = explain(R, c.face, lay(c, text), c.g, c.fx); return { ...c, ev, E: ev.E } }
  let best = see(bare)
  const k = rim?.w ?? 1
  for (const o of rim ? [k * 0.6, k * 0.85, k, k * 1.2] : [k * 0.5, k]) { const t = see({ ...bare, fx: { ...bare.fx, outline: o } }); if (t.E < best.E * (best.fx.outline ? 1 : 0.8)) best = t }
  if (best.fx.outline) { const t = refine(R, text, best, ['ow'], 3); if (t.E < best.E && t.fx.outline < k * 1.6 + 0.6) best = t }
  for (const [dx, dy] of [[0, 1], [1, 1], [1, 0], [0, 2], [2, 2]]) for (const blur of [0, 0.8]) { const t = see({ ...best, fx: { ...best.fx, shadow: { dx: dx * Math.max(1, k * 0.7), dy: dy * Math.max(1, k * 0.7), blur } } }); if (t.E < best.E * (best.fx.shadow ? 1 : 0.8)) best = t }
  const c = best.ev!.colors, oi = best.fx.outline ? 1 : 0, cl = (v: RGB) => v.map(x => clamp(x, 0, 255)) as RGB
  return { match: score(R, best.E), style: { ...s, outline: best.fx.outline ? { w: best.fx.outline, sharp: best.fx.sharp, color: cl(c[1]) } : null, shadow: best.fx.shadow ? { ...best.fx.shadow, color: cl(c[1 + oi]) } : null } }
}

async function effects(R: Region, text: string, c: Cand, psFor: (c: Cand, b: P[]) => P[], basic: P[], pause: () => Promise<void>): Promise<Cand> {
  const l = lay(c, text), s = c.g.size
  let cur = c
  const done = () => score(R, cur.E) > 0.955
  if (done()) return cur
  const quick = (fx: Fx): Cand => { const ev = explain(R, c.face, l, cur.g, fx); return { ...cur, fx, ev, E: ev.E } }
  const bestOf = (a: Fx[], n = 1) => a.map(quick).sort((p, q) => p.E - q.E).slice(0, n)
  const fit = (t: Cand, it: number) => refine(R, text, t, psFor(t, basic), it)
  const grad = () => { const t = fit({ ...cur, fx: { ...cur.fx, grad: true } }, 3), sl = t.ev!.slope!; if (Math.max(...sl.map(Math.abs)) > 7 && t.E < cur.E * 0.8) cur = t }
  const outline = () => bestOf([0.02, 0.045, 0.08, 0.13].map(v => ({ ...cur.fx, outline: Math.max(0.4, v * s) })), 2).map(t => fit(t, 5)).sort((a, b) => a.E - b.E)[0]
  const shadow = () => {
    const u = Math.max(0.7, s * 0.04), sh: Fx[] = []
    for (const [dx, dy] of [[0, 0], [0, 1], [1, 1], [1, 0], [0, 2], [2, 2], [1, 2], [-1, 1], [-1, -1], [0, -1], [1, -1], [3, 3], [0, 3]]) for (const b of [0, u * 1.2, u * 3]) if (dx || dy || b) sh.push({ ...cur.fx, shadow: { dx: dx * u, dy: dy * u, blur: b } })
    return bestOf(sh, 2).map(t => fit(t, 6)).sort((a, b) => a.E - b.E)[0]
  }
  grad(); if (done()) return cur
  await pause(); const o = outline(); await pause(); const h = shadow(); await pause()
  // Whichever explains more comes first. The other one has to earn its place on top.
  if (Math.min(o.E, h.E) < cur.E * 0.78) {
    const first = o.E < h.E ? 'o' : 'h'; cur = first === 'o' ? o : h
    if (!done()) { const t = first === 'o' ? shadow() : outline(); if (t.E < cur.E * 0.72) cur = t }
  }
  if (!done() && !cur.fx.grad) grad()
  return cur
}

/** Designers use round numbers. Try them, plus pointed outline corners. */
function polish(R: Region, text: string, c: Cand, seen: (c: Cand) => Cand): Cand {
  let cur = c; const go = (fx: Fx) => { const t = seen({ ...cur, fx }); if (t.E < cur.E * 1.0001) { cur = t; return true } return false }
  // Drop anything that is not pulling its weight.
  for (const less of [{ outline: 0 }, { shadow: null }, { grad: false }] as Partial<Fx>[]) {
    if (!(Object.keys(less) as (keyof Fx)[]).some(k => cur.fx[k])) continue
    let t = seen({ ...cur, fx: { ...cur.fx, ...less } })
    if (t.E >= cur.E * 1.06 && t.E < cur.E * 3) t = refine(R, text, t, t.fx.native ? ['x', 'y', 'sigma', 'gamma'] : ['x', 'y', 'size', 'track', 'sigma', 'gamma'], 4) // the rest may have been bent around it
    if (t.E < cur.E * 1.06 || score(R, t.E) > 0.985) cur = t
  }
  if (cur.fx.outline) { go({ ...cur.fx, sharp: true }); for (const q of [0.5, 1]) go({ ...cur.fx, outline: Math.max(0.5, Math.round(cur.fx.outline / q) * q) }) }
  if (cur.fx.shadow) for (const q of [0.5, 1]) for (const bl of [0, 1, 2]) { const s = cur.fx.shadow!; go({ ...cur.fx, shadow: { dx: Math.round(s.dx / q) * q, dy: Math.round(s.dy / q) * q, blur: bl === 0 ? s.blur : bl === 1 ? 0 : Math.round(s.blur * 2) / 2 } }) }
  if ((cur.fx.outline || cur.fx.shadow || cur.fx.grad) && cur.fx.native) cur = climb(R, text, cur)
  return cur
}

// Sizes between the halves that real pages use: whole points, and round sizes on zoomed screens.
const ODD = [...new Set([...Array.from({ length: 60 }, (_, i) => (i + 5) * 4 / 3), ...[1.1, 1.25, 1.75].flatMap(z => Array.from({ length: 40 }, (_, i) => (i + 8) * z)), 11.2, 12.8, 13.6, 14.4, 15.2, 17.6, 19.2, 22.4].map(v => Math.round(v * 1e4) / 1e4))].filter(v => v * 2 % 1).sort((a, b) => a - b)
const NICE = [...ODD, ...Array.from({ length: 180 }, (_, i) => 4 + i / 2)].sort((a, b) => a - b)
/** The real sizes at which this font makes the words as wide as they are. */
function fitting(face: Face, text: string, width: number, near: number, n: number): number[] {
  const tol = Math.max(1.05, near * 0.09), l = inkOf(face, text), k = (l.r - l.l) / 1000, o: { z: number; e: number }[] = []
  for (const z of NICE) if (Math.abs(z - near) <= tol) o.push({ z, e: Math.abs(k * z - width) + (z % 1 ? z * 2 % 1 ? 0.25 : 0.1 : 0) })
  return o.sort((p, q) => p.e - q.e).slice(0, n).map(t => t.z)
}

/** When no font is a perfect match, the best fit goes soft and pale to hedge its bets, and new letters would look washed out.
 *  So measure how dark and how sharp the real letters are, and hold the new ones to that. */
export function settle(R: Region, text: string, c: Cand, l = lay(c, text)): Cand {
  const m = score(R, c.E); if (m > 0.95 || R.textured || c.fx.outline || c.fx.shadow || c.fx.grad || !c.ev) return c
  const F = c.ev.colors[0], { w, h, I, B } = R, on = new Uint8Array(w * h); for (const i of R.roi) on[i] = 1
  const toned = (at: (i: number, k: number) => number) => { // how far each pixel is from paper to ink, then the darkest and steepest places
    const a = new Float32Array(w * h), top: number[] = [], edge: number[] = []
    for (const i of R.roi) { let p = 0, q = 0; for (let k = 0; k < 3; k++) { const d = F[k] - B[i * 3 + k]; p += at(i, k) * d; q += d * d } a[i] = p / (q || 1) }
    for (const i of R.roi) { if (a[i] > 0.12) top.push(a[i]); if (i + w < w * h && on[i + 1] && on[i + w]) { const g = Math.max(Math.abs(a[i] - a[i + 1]), Math.abs(a[i] - a[i + w])); if (g > 0.08) edge.push(g) } }
    const mean = (v: number[]) => { v.sort((x, y) => y - x); const n = Math.max(4, Math.round(v.length * 0.12)); let t = 0; for (let i = 0; i < n && i < v.length; i++) t += v[i]; return t / Math.max(1, Math.min(n, v.length)) }
    return { dark: mean(top), sharp: mean(edge) }
  }
  const real = toned((i, k) => I[i * 3 + k] - B[i * 3 + k]); if (!(real.dark > 0.2)) return c
  const drawn = (sigma: number) => { const L = layers(c.face, l, { ...c.g, sigma }, c.fx, w, h).L[0]; return toned((i, k) => (L[k] ?? L[0])[i] * (F[k] - B[i * 3 + k])) }
  let g = c.g, now = drawn(g.sigma)
  if (g.sigma > 0.05 && now.sharp / now.dark < real.sharp / real.dark * 0.95) {
    let lo = 0, hi = g.sigma; for (let k = 0; k < 6; k++) { const s = (lo + hi) / 2, t = drawn(s); if (t.sharp / t.dark < real.sharp / real.dark) hi = s; else lo = s }
    g = { ...g, sigma: hi < 0.06 ? 0 : hi }; now = drawn(g.sigma)
  }
  const k = clamp(1 + (real.dark / Math.max(0.05, now.dark) - 1) * 0.75, 0.92, 1.5), ev = explain(R, c.face, l, g, c.fx); let b = [0, 0, 0]; for (const i of R.roi) for (let j = 0; j < 3; j++) b[j] += B[i * 3 + j] / R.roi.length
  const fill = F.map((v, j) => clamp(b[j] + (v - b[j]) * k, 0, 255)) as RGB
  return { ...c, g, ev: { ...ev, colors: [fill, ...ev.colors.slice(1)] }, E: Math.min(ev.E, c.E * 1.05) }
}

const PIXEL = /:(press-start-2p|vt323|silkscreen|pixelify-sans|jersey-\d+|tiny5|micro-5|dotgothic16):/
/** How many screen pixels one drawn pixel takes, for text made of visible squares. 1 for everything else. */
function blocks(R: Region): { n: number; x: number; y: number } {
  const { w, h, I } = R, on = new Uint8Array(w * h); for (const i of R.roi) on[i] = 1
  const across: number[] = new Array(w).fill(0), down: number[] = new Array(h).fill(0), d = (i: number, j: number) => { const v = Math.abs(I[i * 3] - I[j * 3]) + Math.abs(I[i * 3 + 1] - I[j * 3 + 1]) + Math.abs(I[i * 3 + 2] - I[j * 3 + 2]); return v > 40 ? v : 0 }
  for (const i of R.roi) { const x = i % w, y = i / w | 0; if (x + 1 < w && on[i + 1]) across[x] += d(i, i + 1); if (y + 1 < h && on[i + w]) down[y] += d(i, i + w) }
  // Steps between squares all fall on every n-th column and row. Soft edges spill over by one at most.
  const share = (v: number[], n: number) => { const s = new Array(n).fill(0); let t = 0; v.forEach((q, i) => { s[i % n] += q; t += q }); return Math.max(...s) / (t || 1) }
  const phase = (v: number[], n: number) => { const s = new Array(n).fill(0); v.forEach((q, i) => { s[i % n] += q }); return (s.indexOf(Math.max(...s)) + 1) % n }
  let n = 1; for (let k = 2; k <= Math.min(12, R.height / 6); k++) { const a = Math.min(share(across, k), share(down, k)); if (a > 0.72 || (k > 2 && a > 2.1 / k && a > 0.6)) n = k }
  return { n, x: phase(across, n), y: phase(down, n) }
}
/** How many squares tall one em of a pixel font is. */
function squares(f: Face): number {
  const v = Array.from('HnxoaTg1').flatMap(c => { const b = inkOf(f, c); return [b.l, b.r, b.t, b.b] })
  for (let n = 6; n <= 40; n++) if (v.every(q => Math.abs(q * n / 1000 - Math.round(q * n / 1000)) < 0.07)) return n
  return 0
}

/** Compares fonts letter by letter: every letter is laid over its own spot in the picture, so only the shapes count. */
async function kin(R: Region, a: Float32Array, text: string, faces: Face[], pause: () => Promise<void>, tier: (f: Face) => number): Promise<{ face: Face; g: Geom; l: Layout; lead: number } | null> {
  const { w, h } = R, box = inkBox(a, w, h, 0); if (!box || box.h < 5) return null
  const runs: [number, number][] = []; let from = -1
  for (let x = 0; x <= w; x++) { let s = 0; if (x < w) for (let y = Math.max(0, box.v - 1); y < Math.min(h, box.v + box.h + 1); y++) s += Math.max(0, a[y * w + x] - 0.08); if (s > 0.25) { if (from < 0) from = x } else if (from >= 0) { runs.push([from, x]); from = -1 } }
  const l0 = layout(faces[0], text), ids = l0.units.map((_, i) => i).filter(i => l0.units[i] !== ' '); if (ids.length < 3) return null
  // Where the ink of a letter starts and stops, to a fraction of a pixel.
  const edges = ([p, q]: [number, number]) => {
    const row = Array.from({ length: h }, (_, y) => { let m = 0; for (let x = p; x < q; x++) m = Math.max(m, a[y * w + x]); return Math.min(1, m) }), col = Array.from({ length: q - p }, (_, x) => { let m = 0; for (let y = Math.max(0, box.v - 2); y < Math.min(h, box.v + box.h + 2); y++) m = Math.max(m, a[y * w + p + x]); return Math.min(1, m) })
    const ends = (v: number[]) => { let i = v.findIndex(x => x > 0.2), j = v.length - 1; if (i < 0) return [0, v.length]; while (v[j] <= 0.2) j--; return [i + 1 - v[i], j + v[j]] }
    const [t, d] = ends(row), [l, r] = ends(col); return { x: p + (l + r) / 2, t, d, w: r - l }
  }
  // Which letters belong to which stretch of ink. Touching letters move together.
  const mid = (i: number) => { const b = inkOf(faces[0], l0.units[i]); return box.u + (l0.pos[i] + (b.l + b.r) / 2 - l0.l) / (l0.r - l0.l) * box.w }
  const own = ids.map((i, n) => runs.length === ids.length ? n : runs.reduce((b, r, k) => { const d = (r: [number, number]) => Math.max(0, r[0] - mid(i), mid(i) - r[1]) + Math.abs((r[0] + r[1]) / 2 - mid(i)) * 0.05; return d(r) < d(runs[b]) ? k : b }, 0))
  const sets: { a: number; b: number; x: number; t: number; d: number; w: number }[] = []; own.forEach((r, n) => { const e = sets[sets.length - 1]; if (n && own[n - 1] === r) e.b = ids[n]; else sets.push({ a: ids[n], b: ids[n], ...edges(runs[r]) }) })
  if (sets.length < 3) return null
  const M: Region = { ...R, I: new Float32Array(w * h), B: new Float32Array(w * h), mono: true }, bt = blur(a.slice(), w, h, 0.75); let tn = 0; for (const i of R.roi) tn += bt[i] * bt[i]
  const laid = (face: Face, z: number) => {
    const l = layout(face, text), b = sets.map(s => { let t = 1e9, d = -1e9; for (let i = s.a; i <= s.b; i++) if (l.units[i] !== ' ') { const o = inkOf(face, l.units[i]); t = Math.min(t, o.t); d = Math.max(d, o.b) } return { t, d, w: l.pos[s.b] + inkOf(face, l.units[s.b]).r - l.pos[s.a] - inkOf(face, l.units[s.a]).l } })
    // The size and the line the letters stand on, from the top and bottom of every letter at once.
    let n = 0, sx = 0, sy = 0, xx = 0, xy = 0; sets.forEach((s, i) => { for (const [p, q] of [[b[i].t, s.t], [b[i].d, s.d]]) { n++; sx += p; sy += q; xx += p * p; xy += p * q } })
    const k = (n * xy - sx * sy) / (n * xx - sx * sx || 1) * z, size = k * l.em, y = (sy - k * sx) / n; if (!(size > 3) || size > h * 3) return null
    let off = 0; sets.forEach((s, i) => { off += (Math.abs(b[i].t * k + y - s.t) + Math.abs(b[i].d * k + y - s.d) + Math.abs(b[i].w * k - s.w)) * (s.b - s.a + 1) }); off /= ids.length * box.h
    const pos = l.pos.slice(), pts: [number, number][] = []
    for (const s of sets) { const d = s.x / k - (l.pos[s.a] + inkOf(face, l.units[s.a]).l + l.pos[s.b] + inkOf(face, l.units[s.b]).r) / 2; for (let i = s.a; i <= s.b; i++) pos[i] += d; pts.push([(s.a + s.b) / 2, d * k]) }
    // The spacing new words should have: a straight line through how far each letter had to move.
    const mx = pts.reduce((t, p) => t + p[0], 0) / pts.length, my = pts.reduce((t, p) => t + p[1], 0) / pts.length, track = pts.reduce((t, p) => t + (p[0] - mx) * (p[1] - my), 0) / (pts.reduce((t, p) => t + (p[0] - mx) ** 2, 0) || 1)
    return { l: spread(l, pos, (box.u - 1) / k, (box.u + box.w + 1) / k), off, g: { x: 0, y, angle: 0, size, sx: 1, skew: 0, track: 0, gap: 0, sigma: 0, gamma: 1 } as Geom, track, x: my - track * mx }
  }
  const rate = (face: Face, z: number) => {
    const p = laid(face, z); if (!p) return null
    const q = hold(M); aim(bt, M); core.alike(soften(coverage(face, p.l, p.g, w, h, { draft: true }), 1, 0.75), q, 1); const v = out(10); let s = -1, y = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const t = v[5 + dy * 3 + dx] / Math.sqrt((1e-6 + v[0]) * tn + 1e-6) - tier(face) * 0.5; if (t > s) { s = t; y = dy } }
    s -= p.off * 1.2 + 0.22 * Math.abs(Math.log((v[0] + 1e-3) / (tn + 1e-3))) // as much ink as the real letters, or fat fonts win just by covering more
    return { face, s, off: p.off, l: p.l, g: { ...p.g, x: p.x, y: p.g.y + y, track: p.track } }
  }
  let best: NonNullable<ReturnType<typeof rate>>[] = []
  for (const f of faces) { if (!hasGlyphs(f, text)) continue; await pause(); const r = rate(f, 1); if (r) best.push(r) }
  // Then the likely ones again, looking at the strokes themselves: where they run, where they end, and the gaps between them.
  const thin = (b: Float32Array) => { const lo = blur(b.slice(), w, h, Math.max(1.6, box.h * 0.12)); for (let i = 0; i < b.length; i++) lo[i] = b[i] - lo[i]; return lo }, want = thin(blur(a.slice(), w, h, 0.6)); let wn = 0; for (const i of R.roi) wn += want[i] * want[i]
  const strokes = (t: (typeof best)[0]) => { const m = thin(lifted(soften(coverage(t.face, t.l, { ...t.g, x: 0, track: 0 }, w, h, { draft: true }), 1, 0.6), w * h)); let s = -1; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { let ab = 0, bb = 0; for (const i of R.roi) { const v = m[i], j = i + dy * w + dx; ab += v * (want[j] || 0); bb += v * v } s = Math.max(s, ab / Math.sqrt(bb * wn + 1e-6)) } t.s = t.s * 0.5 + s * 0.5 }
  best.sort((p, q) => q.s - p.s); const mine = best.find(t => t.face === faces[0]); best = best.slice(0, 32); if (mine && !best.includes(mine)) best.push(mine);
  for (const t of best) { await pause(); strokes(t) }
  best.sort((p, q) => q.s - p.s); best = best.slice(0, 7).concat(mine ?? []).flatMap(t => [t, ...([0.94, 1.06].map(z => rate(t.face, z)).filter(x => !!x) as typeof best).map(t => (strokes(t), t))]).sort((p, q) => q.s - p.s)
  return best[0] ? { ...best[0], lead: best[0].s - Math.max(-9, ...best.filter(t => t.face === faces[0]).map(t => t.s)) } : null
}

/** One cheap try on the pixel grid per size, lining the ink boxes up. */
function gridOne(R: Region, text: string, c: Cand, spaced: boolean | null = null): Cand | null {
  const g = c.g; if (g.angle || g.skew || g.size > 90) return null
  const css = `rgb(${c.ev!.colors[0].map(v => Math.round(v)).join(',')})`; let best: Cand | null = null
  const tr = Math.round(g.track * 4) / 4, ways = spaced === false || !tr ? [false] : spaced || Math.abs(tr) > 1.2 ? [true] : [false, true], a = layout(c.face, text), n = Math.max(1, a.units.length - 1)
  const wide = (a.r - a.l) * g.size / a.em + g.track * n
  for (const way of ways) for (const size of way || text.length < 2 ? [-1, -0.5, 0, 0.5, 1, 1.5].map(d => Math.round(g.size * 2) / 2 + d) : fitting(c.face, text, wide, wide * a.em / Math.max(1, a.r - a.l), 6)) {
    // The text is as wide as it is, so a smaller size means wider spacing.
    const b = layout(c.face, text, size), track = way ? Math.round((g.track + ((a.r - a.l) * g.size / a.em - (b.r - b.l) * size / b.em) / n) * 4) / 4 : 0
    const mid = (l: Layout, z: number, t: number) => (l.l + l.r) / 2 * z / l.em + t * (l.units.length - 1) / 2
    const x = Math.round((g.x + mid(a, g.size, g.track) - mid(b, size, track)) * 4) / 4
    const ng: Geom = { ...g, size, x, y: Math.round(g.y), track, gap: 0, sx: 1, sigma: g.sigma > 0.55 ? g.sigma : 0, gamma: 1 }, fx: Fx = { ...c.fx, native: css }
    const ev = explain(R, c.face, b, ng, fx)
    if (!best || ev.E < best.E) best = { face: c.face, g: ng, fx, E: ev.E, ev }
  }
  if (!best) return null // no real size comes near
  // Tinted edges move a letter by a third of a pixel, so settle where it starts before judging.
  for (const d of [-0.25, 0.25, -0.5, 0.5]) { const b: Cand = best!, ng: Geom = { ...b.g, x: b.g.x + d }, ev = explain(R, c.face, layout(c.face, text, ng.size), ng, b.fx); if (ev.E < b.E) best = { ...b, g: ng, E: ev.E, ev } }
  return best
}

/** Small screen text is drawn on the pixel grid. If this browser draws it the same way, use that. */
function tryNative(R: Region, text: string, c: Cand): Cand {
  if (c.fx.native || Math.abs(c.g.track) < 0.12 || c.g.angle || c.g.skew || c.g.size > 90) return climb(R, text, c)
  const a = gridOne(R, text, c, false), b = gridOne(R, text, c, true), best = [a, b].filter(q => !!q).map(q => climb(R, text, q!)).sort((p, q) => p.E * (p.g.track ? 1.02 : 1) - q.E * (q.g.track ? 1.02 : 1))[0]
  return best && best.E < c.E * 0.98 ? best : c
}
function climb(R: Region, text: string, c: Cand): Cand {
  const g = c.g
  if (g.angle || g.skew || g.size > 90 || (!c.fx.native && Math.abs(g.sx - 1) > 0.05)) return c
  let css = c.fx.native ?? `rgb(${c.ev!.colors[0].map(v => Math.round(v)).join(',')})`
  const from = c.fx.native ? c : gridOne(R, text, c); if (!from) return c
  let best: Cand = { ...from }
  const go = (size: number, track: number, x: number, y: number, sigma = best.g.sigma, gamma = 1) => {
    const ng: Geom = { ...best.g, size, x, y, track, sigma, gamma }, fx: Fx = { ...c.fx, native: css }
    const ev = explain(R, c.face, layout(c.face, text, size), ng, fx)
    if (ev.E < best.E) { best = { face: c.face, g: ng, fx, E: ev.E, ev }; return true }
    return false
  }
  for (let round = 0; round < 3; round++) {
    const E = best.E, b = best.g
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) if (dx || dy) go(b.size, b.track, b.x + dx, b.y + dy)
    const e = best.g, whole = Math.round(e.size * 2) / 2; if (whole !== e.size) for (const dx of [-0.5, 0, 0.5]) go(whole, e.track, e.x + dx, e.y)
    for (const d of [-0.5, 0.5, ...ODD.filter(v => Math.abs(v - e.size) < 0.5 && Math.abs(v - e.size) > 0.01).map(v => v - e.size)]) for (const dx of [-0.5, 0, 0.5]) go(e.size + d, e.track, e.x + dx, e.y)
    if (best.E === E) break
  }
  const b = best.g; for (const d of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) go(b.size, b.track, b.x + d, b.y)
  // Some sites scale their fonts, which gives sizes no list has.
  if (text.length > 2 && score(R, best.E) < 0.97 && score(R, best.E) > 0.5) {
    const round = best
    for (const step of [0.24, 0.12, 0.06]) for (const d of [-step, step]) { const b = best.g, l = inkOf(c.face, text), dx = -(l.l + l.r) / 2000 * d; for (const e of [0, -0.25, 0.25]) go(b.size + d, b.track, Math.round((b.x + dx) * 4) / 4 + e, b.y) }
    if (best.E > round.E * 0.8) best = round // a round size is far more likely, unless the other one is clearly better
  }
  if (text.length > 1) { const b = best.g; for (const d of [-0.5, -0.25, 0.25, 0.5]) go(b.size, b.track + d, b.x, b.y); const e = best.g; if (e.track) for (const d of [-0.12, -0.06, 0.06, 0.12]) go(e.size, e.track + d, e.x, e.y) }
  // The browser sharpens letters a little differently for each colour, so redraw with the colour we measured.
  for (let i = 0; i < 2; i++) { css = `rgb(${best.ev!.colors[0].map(v => Math.round(v)).join(',')})`; const b = best.g; if (!go(b.size, b.track, b.x, b.y)) break }
  if (score(R, best.E) < 0.97) { const t = refine(R, text, best, ['sigma', 'gamma'], 4); if (t.E < best.E * 0.93) best = t }
  return c.fx.native || best.E < c.E * 0.98 ? best : c
}
