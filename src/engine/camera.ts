import type { Align, Face, FitResult, Geom, Overrides, Quad, RGB, Style } from './types'
import { type Layout, advance, wider, along, blur, coverage, layout, lifted, soften, unitX } from './raster'
import { dilate, patchFill } from './inpaint'
import { type Cand, type Hunch, type P, type Region, NOFX, T, fit, halt, refine, score, settle, shrink, timeUp } from './fit'
import type { FontBook } from './fonts'
import { isolate, type Rule } from './isolate'
import { inkMap, seek, slanted, strangers } from './seek'
import { type Lit, type Path, follow, grainOf, light, onPic, pathOf, smooth, straight, toLine, toPic } from './photo'
import { type Drawn, type Page, type Rect, clampRect, crop3, jpegLook, pack } from './session'

type Ground = { r: Rect; I: Float32Array; lit: Lit; busy: Uint8Array; G: Float32Array }
interface Cut { x: number; y: number; k: number; R: Region }
type Tell = (part: number, stage: string) => void
const COMPLEX = /[\u0590-\u08ff\u0900-\u0dff]/
let t0 = 0; const lap = (n: string) => { const t = performance.now(); T[n] = (T[n] ?? 0) + t - t0; t0 = t }
const zoom = (g: Geom, k: number): Geom => ({ ...g, x: g.x * k, y: g.y * k, size: g.size * k, track: g.track * k, gap: g.gap * k, sigma: g.sigma * k, bend: (g.bend ?? 0) / k, taper: (g.taper ?? 0) / k })
/** Odd gaps stay with the words around them when others are retyped. */
function carry(wide: number[] | undefined, a: string, b: string): number[] | undefined {
  if (!wide || a === b) return wide; const p = a.split(' '), q = b.split(' '), n = p.length, m = q.length; if (n === m) return wide; let i = 0, j = 0; while (i < Math.min(n, m) && p[i] === q[i]) i++; while (j < Math.min(n, m) - i && p[n - 1 - j] === q[m - 1 - j]) j++
  return Array.from({ length: m - 1 }, (_, k) => (k < i ? wide[k] : k >= m - 1 - j ? wide[k + n - m] : 0) ?? 0)
}
/** Which old word a word of the new text takes the place of. */
function heir(a: string, b: string): (k: number) => number {
  const p = a.split(' '), q = b.split(' '), n = p.length, m = q.length; if (n === m) return k => k; let i = 0, j = 0; while (i < Math.min(n, m) && p[i] === q[i]) i++; while (j < Math.min(n, m) - i && p[n - 1 - j] === q[m - 1 - j]) j++
  return k => k < i ? k : k >= m - j ? k + n - m : n - i - j > 0 ? i + Math.floor((k - i) * (n - i - j) / (m - i - j)) : Math.max(0, i - 1)
}
/** A word set in another cut of the font than the rest of its line, such as one bold word. Sizes are parts of the size of the line. */
interface Odd { face: Face; du: number; dv: number; sx: number; skew: number; track: number; fat: number }
interface Word { k: number; i: number; n: number; text: string }
const wordsOf = (l: Layout): Word[] => { const o: Word[] = []; l.units.forEach((u, i) => { if (u === ' ') return; if (!i || l.units[i - 1] === ' ') o.push({ k: l.spaces[i], i, n: 0, text: '' }); const w = o[o.length - 1]; w.n++; w.text += u }); return o }
const oddGeom = (o: Odd, g: Geom, x: number): Geom => { const q = along(g, x + o.du * g.size); return { ...g, x: q.x - o.dv * g.size * Math.sin(q.a), y: q.y + o.dv * g.size * Math.cos(q.a), angle: q.a, size: g.size * q.k, sx: o.sx, skew: o.skew, track: o.track * g.size * q.k, fat: o.fat, gap: 0, wide: undefined, bend: g.bend, taper: 0 } }
/** Where a letter starts along the line. */
const place = (l: Layout, g: Geom, i: number, odd?: Map<number, Odd> | null) => { const o = l.units[i] !== ' ' && odd?.get(l.spaces[i]); if (!o) return unitX(l, g, i); const w = wordsOf(l).find(w => i >= w.i && i < w.i + w.n)!, x = unitX(l, g, w.i); return x + o.du * g.size + unitX(layout(o.face, w.text), oddGeom(o, g, x), i - w.i) }
const mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1] ?? 0

/** Likeness as a score. Measured on photos whose fonts are known: the right font gives 0.98 and up, others less. */
const SCALE = [[0, 0], [0.8, 0.3], [0.9, 0.6], [0.95, 0.8], [0.98, 0.9], [0.993, 0.965], [1, 1]]
const along1 = (v: number[], u: number) => { const t = Math.max(0, Math.min(v.length - 1, u * (v.length - 1))), i = Math.min(v.length - 2, Math.floor(t)); return v[i] + (v[i + 1] - v[i]) * (t - i) }
const verdict = (v: number) => { for (let i = 1; i < SCALE.length; i++) if (v <= SCALE[i][0]) { const [a, p] = SCALE[i - 1], [b, q] = SCALE[i]; return p + (q - p) * Math.max(0, v - a) / (b - a) } return 1 }
/** Ink that goes on in a straight line for longer than any letter does. */
function runs(ink: Uint8Array, w: number, h: number, across: number, down: number): Uint8Array {
  const o = new Uint8Array(w * h), go = (n: number, m: number, at: (a: number, b: number) => number, min: number) => { for (let b = 0; b < m; b++) for (let a = 0, s = -1; a <= n; a++) { const on = a < n && ink[at(a, b)]; if (on) { if (s < 0) s = a } else if (s >= 0) { if (a - s >= min) for (let k = s; k < a; k++) o[at(k, b)] = 1; s = -1 } } }
  go(w, h, (a, b) => b * w + a, across); go(h, w, (a, b) => a * w + b, down); return o
}
/** Text on a photographed page. The ink is matched on evenly lit paper, and drawn back under the real light, on the real curve of the page. */
export class Shot {
  main!: FitResult
  private rect!: Rect
  private path!: Path
  private ground!: Ground
  private wide: Ground | null = null // when new words reach further than the old ones did
  private alien!: Uint8Array
  private own!: Uint8Array // every pixel of the old words
  private rules: { u: Rule; mask: Uint8Array }[] = []
  private k = 1 // scale of the straightened line
  private pad = 0; private mid = 0
  private cuts: number[] = []
  raw = 0 // how much of the ink is explained, pixel by pixel
  private until = Infinity; private stop = Infinity // after these no more fonts are tried: on the line, and in the first look at one part of it
  private tip = 0 // how far uprights lean because of the camera
  private list: { face: Face; match: number }[] | null = null // the closest fonts, best first
  private laid = new Map<string, { c: Cand; match: number }>() // fonts of the list, as far as they are fitted
  private settle: ((c: Cand, match: number) => FitResult) | null = null
  private like = -1 // how much the found letters look like the real ones, 0..1
  private odd: Map<number, Odd> | null = null // words in another cut of the font
  private fade: number[] | null = null // how strong the ink is along the line, where light falls on it unevenly
  hurried = false // time ran out before every font had its turn
  rough = false // the paper was too busy for the usual look
  private behind: Float32Array | null = null // what the words hide where they run over the edge of a sign
  private kn = 1 // how much of the grain is left inside the ink
  private fits = new Map<string, FitResult>()
  private flat!: { J: Float32Array; w: number; h: number; quad: Quad; back: Float32Array | null }
  constructor(private page: Page, private quad: Quad, readonly text: string, private book: FontBook, private board: Rect | null = null, private over: { page: Page; edge?: Rect; frame?: number[]; out?: (x: number, y: number) => boolean } | null = null) {}
  origin() { return { x: this.rect.x, y: this.rect.y } }

  /** False when this is not words on paper after all. */
  async open(prefer: Face[], tick?: (t: string) => Promise<void> | void, report?: Tell, most = halt.total): Promise<boolean> {
    const q = this.quad, xs = q.map(p => p.x), ys = q.map(p => p.y), p0 = pathOf(q), H = p0.H; if (H < 7 || p0.L < 4) return false
    for (const n in T) delete T[n]; t0 = performance.now(); this.until = t0 + most * 0.8; this.stop = t0 + most * 0.5
    const pad = Math.max(16, H * 1.1); this.rect = clampRect({ x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad }, this.page)
    // What is around a sign says nothing about the words on it.
    if (this.board) { const a = this.rect, b = this.board, x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); this.rect = { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y } }
    const { w, h } = this.rect; p0.x -= this.rect.x; p0.y -= this.rect.y
    const near = new Uint8Array(w * h); let n = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const t = toLine(p0, x + 0.5, y + 0.5); if (t.u > -H * 0.15 && t.u < p0.L + H * 0.15 && Math.abs(t.v) < H * 0.62) { near[y * w + x] = 1; n++ } }
    const I = crop3(this.page, this.rect), count = (a: Uint8Array) => { let k = 0; for (let i = 0; i < near.length; i++) if (near[i] && a[i]) k++; return k }; let lit = light(I, w, h, H, near), full = count(lit.ink)
    // On wood or old paper the grain alone looks like ink. Then only what stands out from it counts.
    if (full / n > 0.75 && lit.tone >= 9) {
      const was = lit.dark, look = (dark: boolean, rough: boolean) => { const l = light(I, w, h, H, near, dark, rough), k = count(l.ink); if (l.tone >= 9 && k < full) { lit = l; full = k } }; look(was, true); this.rough = true
      if (full / n > 0.6) { look(!was, false); look(!was, true) } // a bright window around a dark sign makes it look like paper
    }
    if (full / n > 0.75 || lit.tone < 9) { T['no: ' + (lit.tone < 9 ? 'faint' : 'full')] = 1; return false }
    this.lit = lit; report?.(0.04, 'look'); await tick?.('look')

    // Search on a small, straight, evenly lit copy.
    const k = this.k = Math.min(1, 42 / H), W = Math.max(8, k < 1 ? Math.floor(w * k) : w), Z = Math.max(8, k < 1 ? Math.floor(h * k) : h); let S = k < 1 ? shrink(lit.N, w, h, W, Z, 3, 1 / k) : lit.N.slice()
    const small: Path = { ...p0, x: p0.x * k, y: p0.y * k, L: p0.L * k, H: H * k }, ns = lit.noise * (k < 1 ? Math.max(0.35, k) : 1); if (ns > 2.2) S = smooth(S, W, Z, Math.min(1.1, 0.35 + ns * 0.07))
    const quiet = ns > 2.2 ? ns * 0.55 : ns, A = new Float32Array(W * Z)
    for (let i = 0; i < W * Z; i++) { let d = 0; for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(S[i * 3 + c] - lit.ref[c])); const t = Math.max(0, Math.min(1, (d - 1.2 * quiet) / (2.6 * quiet + 1))); for (let c = 0; c < 3; c++) S[i * 3 + c] = lit.ref[c] + (S[i * 3 + c] - lit.ref[c]) * t; A[i] = d * t > lit.tone * 0.15 ? Math.min(1, d / lit.tone) : 0 }
    const run = follow(A, W, Z, small); this.path = { ...run, x: run.x / k, y: run.y / k, L: run.L / k, H: run.H / k, b: run.b * k, t: run.t * k }
    const f = straight(S, W, Z, run, Math.ceil(Math.max(12, run.H * 0.9))); this.pad = f.pad; this.mid = f.mid
    const al = isolate(f.J, f.w, f.h, f.quad), back = al.back ?? Float32Array.from(f.J, (_, i) => lit.ref[i % 3]); this.flat = { J: al.J, w: f.w, h: f.h, quad: f.quad, back };
    // On busy paper nobody has looked yet at what belongs to the lines around this one.
    if (!al.back) { const m = inkMap({ J: f.J, w: f.w, h: f.h, quad: f.quad, ref: lit.ref, noise: ns }, true); if (m) al.alien = strangers(m, f.w, f.h, f.quad) }
    lap('light'); const hit = await this.search({ prefer, tick, tell: (p, s) => report?.(0.05 + p * 0.62, s) }); if (!hit?.cands.length) return false; lap('search'); this.hurried = performance.now() > this.stop

    // What belongs to somebody else, back on the picture.
    this.alien = new Uint8Array(w * h); this.rules = al.rules.map(u => ({ u, mask: new Uint8Array(w * h) }))
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const t = toLine(this.path, x + 0.5, y + 0.5), X = Math.floor(t.u * k + f.pad), Y = Math.floor(t.v * k + f.mid), i = y * w + x; if (X < 0 || Y < 0 || X >= f.w || Y >= f.h) { this.alien[i] = lit.ink[i]; continue } const j = Y * f.w + X; if (al.alien[j]) this.alien[i] = 1; al.rules.forEach((u, q) => { if (u.mask[j]) this.rules[q].mask[i] = 1 }) }
    for (const u of this.rules) u.mask = dilate(u.mask, w, h, 1) as Uint8Array
    this.ground = this.lay(this.rect, I, lit); lap('mask')
    const on = (c: Cand) => ({ ...c, g: zoom(onPic(run, f, c.g), 1 / k) }), res = await this.land(hit.cands.map(on), hit.part, (hit.rest ?? []).map(on), tick, p => report?.(0.67 + p * 0.3, 'fit'))
    lap('land'); if (performance.now() > this.until) this.hurried = true; if (this.raw < 0.08) { T["no: match"] = this.raw * 1000; return false }
    this.main = res; this.fits.set('', res); this.fits.set(res.style.face.key, res); this.separate(); lap('cut'); return true
  }
  private lit!: Lit
  private async search(o: { only?: Face; prefer?: Face[]; tick?: (t: string) => Promise<void> | void; tell?: Tell }): Promise<{ cands: Cand[]; rest?: Cand[]; part: [number, number] } | null> {
    const f = this.flat
    // Scripts whose letters change shape next to each other can't be put together from single letters.
    if (COMPLEX.test(this.text) || o.only?.map) return (await fit(f.J, f.w, f.h, f.quad, this.text, this.book, { only: o.only, prefer: o.prefer, tick: o.tick, back: f.back, photo: true, report: o.tell, until: o.only ? undefined : this.stop }).then(r => r.cands?.length ? { cands: r.cands, part: [0, this.text.length] as [number, number] } : null))
    const r = await seek({ J: f.J, w: f.w, h: f.h, quad: f.quad, ref: this.lit.ref, noise: this.lit.noise * (this.k < 1 ? Math.max(0.35, this.k) : 1) }, this.text, this.book, { ...o, until: o.only ? undefined : this.stop }); this.tip = r?.lean ?? 0; return r
  }

  /** The evenly lit picture around a stretch of the line, cut close. `x`, `y` say where it was cut. */
  private region(k: number, u0 = 0, u1 = this.path.L, m0 = this.path.H * 0.24, m1 = m0): Cut {
    const { w, h } = this.rect, lit = this.lit, p = this.path, m = p.H * 0.24, V = p.H / 2 + m, xs: number[] = [], ys: number[] = []
    for (let i = 0; i <= 8; i++) for (const v of [-V, V]) { const q = toPic(p, u0 - m0 + (u1 - u0 + m0 + m1) * i / 8, v); xs.push(q.x); ys.push(q.y) }
    const e = 3 / k, X = Math.max(0, Math.floor(Math.min(...xs) - e)), Y = Math.max(0, Math.floor(Math.min(...ys) - e)), cw = Math.min(w, Math.ceil(Math.max(...xs) + e)) - X, ch = Math.min(h, Math.ceil(Math.max(...ys) + e)) - Y, W = Math.max(4, Math.floor(cw * k)), Z = Math.max(4, Math.floor(ch * k)), roi: number[] = [], no = new Uint8Array(cw * ch)
    let I: Float32Array = new Float32Array(cw * ch * 3); for (let y = 0; y < ch; y++) { const s = (y + Y) * w + X; I.set(lit.N.subarray(s * 3, (s + cw) * 3), y * cw * 3); for (let x = 0; x < cw; x++) if (this.alien[s + x] || this.rules.some(u => u.mask[s + x])) { const j = y * cw + x; no[j] = 1; for (let c = 0; c < 3; c++) I[j * 3 + c] = lit.ref[c] } }
    if (k < 1) I = shrink(I, cw, ch, W, Z, 3, 1 / k) as Float32Array; const B = new Float32Array(W * Z * 3); for (let i = 0; i < W * Z; i++) for (let c = 0; c < 3; c++) B[i * 3 + c] = lit.ref[c]
    for (let y = 0; y < Z; y++) for (let x = 0; x < W; x++) { const px = (x + 0.5) / k, py = (y + 0.5) / k; if (no[Math.min(ch - 1, Math.floor(py)) * cw + Math.min(cw - 1, Math.floor(px))]) continue; const t = toLine(p, px + X, py + Y); if (t.u < u0 - m0 || t.u > u1 + m1 || Math.abs(t.v) > V) continue; roi.push(y * W + x) }
    return { x: X, y: Y, k, R: { w: W, h: Z, I, B, roi: Int32Array.from(roi), angle: p.a, height: p.H * k, textured: false, noise: lit.noise * (k < 1 ? Math.max(0.4, k) : 1), draft: true } }
  }

  /** Settles every likely font on the real picture, and picks the one that explains it best. A telling part of the line is enough for that, only the winner is laid along all of it. */
  private async land(cs: Cand[], part: [number, number], rest: Cand[] | null, tick?: (t: string) => Promise<void> | void, tell?: (p: number) => void): Promise<FitResult> {
    const p = this.path, H = p.H, text = this.text, some = part[0] > 0 || part[1] < text.length, bit = some ? text.slice(...part) : text
    let soft = 9; const late = () => performance.now() > this.until // as far as blur can go
    const hunch = (c: Cand, L: number, tight = 1): Hunch => { const z = c.g.size; L = Math.max(20, L); return { sx: [c.g.sx, 0.03 * tight], skew: [c.g.skew, 0.03 * tight], fat: [0, 0.012], halo: [0.3, 0.35], sigma: [Math.min(c.g.sigma, soft), 0.5], taper: [c.g.taper ?? 0, 0.05 / L], bend: [c.g.bend ?? 0, 0.048 * z / L / L], gap: [0, z * 0.06] } }
    const tier = (f: Face) => f.tier === 2 ? 1.02 : f.tier === 1 ? 1.007 : 1, likes = new Map(cs.map(c => [c.face.key, c.like ?? 1])), cost = (c: Cand) => c.E * likes.get(c.face.key)! * tier(c.face) * slanted(c, this.tip) * (1 + 6 * Math.max(0, Math.abs(c.g.fat ?? 0) - 0.008) + 0.4 * Math.max(0, Math.abs(c.g.sx - 1) - 0.03)), by = (a: Cand, b: Cand) => cost(a) - cost(b)
    const few = (s: string): P[] => ['x', 'y', 'angle', 'size', ...(Array.from(s).length > 1 ? ['track' as P] : []), ...(/ /.test(s.trim()) ? ['gap' as P] : []), 'sigma', 'fat'], all = (s: string, L: number): P[] => [...few(s), 'sx', 'skew', 'halo', ...(L > H * 4 ? ['bend', 'taper'] as P[] : [])]
    const into = (c: Cand, r: Cut): Cand => ({ ...c, E: Infinity, ev: undefined, g: zoom({ ...c.g, x: c.g.x - r.x, y: c.g.y - r.y }, r.k) }), outof = (c: Cand, r: Cut): Cand => { const g = zoom(c.g, 1 / r.k); return { ...c, g: { ...g, x: g.x + r.x, y: g.y + r.y } } }
    // The same letters, seen from where the part starts, and back again.
    const skip = (f: Face) => layout(f, text.slice(0, part[0])).units.length, sub = (c: Cand): Cand => { if (!some) return c; const g = c.g, l = wider(layout(c.face, text), g.wide), i = skip(c.face), q = along(g, unitX(l, g, i)); return { ...c, g: { ...g, wide: g.wide?.slice(l.spaces[i]), x: q.x, y: q.y, angle: q.a, size: g.size * q.k, track: g.track * q.k, gap: g.gap * q.k } } }
    const k1 = Math.min(1, 38 / H), first = sub(cs[0]), l1 = wider(layout(first.face, bit), first.g.wide), a0 = toLine(p, first.g.x, first.g.y).u, A = some ? this.region(k1, Math.max(0, a0), Math.min(p.L, a0 + advance(l1, first.g)), part[0] ? H * 0.08 : H * 0.24, part[1] < text.length ? H * 0.08 : H * 0.24) : this.region(k1), L1 = some ? advance(l1, first.g) : p.L
    soft = this.edge(A.R) * 1.3; const open = (c: Cand) => { const t = into({ ...c, g: { ...c.g, fat: c.g.fat ?? 0, halo: c.g.halo ?? 0.2, gamma: 1, sigma: Math.max(0.3, c.g.sigma) } }, A); t.g.sigma = Math.min(t.g.sigma, soft); return t }, step = few(bit), full = all(bit, L1)
    let a: Cand[] = []; for (const c of cs.slice(0, 7)) { if (a.length && late()) break; const t = open(sub(c)); a.push(refine(A.R, bit, t, step, 3, hunch(t, L1 * k1))); await tick?.('fit'); tell?.(0.4 * a.length / cs.length) }
    a.sort(by); const near = a.filter(c => cost(c) < cost(a[0]) * 1.8).slice(0, 4), b: Cand[] = []; for (const c of near) { if (b.length && late()) break; b.push(near.length > 1 || some ? refine(A.R, bit, c, full, 4, hunch(c, L1 * k1)) : c); await tick?.('fit'); tell?.(0.4 + 0.25 * b.length / near.length) }
    b.sort(by); let top = b; const k2 = Math.min(1, Math.max(54, Math.min(84, 84 * Math.sqrt(7 * H / p.L))) / H)
    const F = some || k2 > k1 * 1.05 ? this.region(k2) : A, orig = new Map(cs.map(c => [c.face.key, c])), done: Cand[] = [], rough1 = new Map((rest ?? []).map(c => [c.face.key, c]))
    // Which fonts look most alike, all judged the same way: laid on the same letters as well as they go, equally strong, thick and soft.
    const compare = async (rest: Cand[]) => {
      this.laid.clear(); const got = new Map<Face, Cand>(), fams = new Map<string, number>(), put = (c: Cand) => { const n = fams.get(c.face.label) ?? 0; if (got.has(c.face) || n >= 2) return; fams.set(c.face.label, n + 1); got.set(c.face, c) }
      for (const c of [...b, ...a]) put(c)
      for (const c of rest) if (got.size < 12 && !late()) { const n = got.size; put(c); if (got.size > n) { const t = open(sub(c)); got.set(c.face, refine(A.R, bit, t, step, 3, hunch(t, L1 * k1))) } }
      const full1 = new Set(b.map(c => c.face)), out: { face: Face; match: number; like: number }[] = [], keep = this.fade
      // The same design under another name belongs right next to it.
      for (const c of [...got.values()].slice(0, 6)) for (const f of this.book.twins(c.face)) if (!got.has(f)) { try { await this.book.ensure(f) } catch { continue } got.set(f, { ...c, face: f }); const o = orig.get(c.face.key) ?? rough1.get(c.face.key); if (o) rough1.set(f.key, { ...o, face: f }) }
      for (const c of got.values()) { if (out.length > 7 && late()) break; await tick?.('fit'); tell?.(0.5 + 0.25 * out.length / got.size); const t = full1.has(c.face) ? c : refine(A.R, bit, c, full, 3, hunch(c, L1 * k1)); this.like = -1; const z = this.weigh(t, A.R, bit), l = this.like < 0 ? -1 : this.like - 0.12 * Math.max(0, Math.abs(z.g.fat ?? 0) - 0.004) - 0.03 * Math.max(0, Math.abs(z.g.sx - 1) - 0.02) - 0.012 * (slanted(z, this.tip) - 1) - (tier(c.face) - 1) * 0.1; this.laid.set(c.face.key, { c: { ...t, g: { ...z.g } }, match: l < 0 ? 0 : verdict(l) }); out.push({ face: c.face, like: l, match: l < 0 ? 0 : verdict(l) }) }
      this.fade = keep; this.like = -1; return out.sort((p, q) => q.like - p.like)
    }
    const list = rest && !late() ? await compare(rest) : null; if (list) { this.list = list; const w = this.laid.get(list[0].face.key); if (w && list[0].like > 0) top = [{ ...w.c, g: { ...w.c.g } }] }
    // Now the whole line, at full detail. A close second gets a chance too.
    const stretch = (c: Cand): Cand => {
      let t = outof(c, A); if (some) { const w = orig.get(c.face.key) ?? rough1.get(c.face.key)!, o = t.g; let g: Geom = { ...o, x: w.g.x, y: w.g.y, angle: w.g.angle, bend: w.g.bend, taper: w.g.taper, size: o.size / (1 + (w.g.taper ?? 0) * unitX(wider(layout(c.face, text), w.g.wide), w.g, skip(c.face))), track: w.g.track, gap: w.g.gap, wide: w.g.wide, sx: o.sx, skew: o.skew }
        // Same word places as before, for letters that turned out a little larger or smaller.
        const l = wider(layout(c.face, text), w.g.wide), n = Math.max(1, l.units.length - 1), was = advance(l, w.g), is = advance(l, g); g = { ...g, track: g.track + (was - is) / n }; const q = along(g, unitX(l, g, skip(c.face))); g.x += o.x - q.x; g.y += o.y - q.y; t = { ...t, g } }
      if (F !== A) soft = this.edge(F.R) * 1.3; T.soft = soft * 100; t = into(t, F); t.g.sigma = Math.min(t.g.sigma, soft); return t
    }
    for (const c of top.filter((c, i) => !i || cost(c) < cost(top[0]) * 1.06).slice(0, 2)) {
      if (done.length && late()) break
      const t = stretch(c); const f = F === A && !some ? c : refine(F.R, text, t, few(text), 4, hunch(t, p.L * k2)); done.push(refine(F.R, text, f, all(text, p.L), done.length ? 4 : 5, hunch(f, p.L * k2))); await tick?.('fit'); tell?.(0.65 + 0.12 * done.length)
    }
    done.sort(by)
    done.sort(by)
    // Word processors leave fi and ti as they are, browsers join them. The picture knows, and without a sign of it they stay apart.
    { const c = done[0], l = layout(c.face, text); let apart = true; if (l.join.some(n => n > 1) && Math.abs(c.g.track) < c.g.size * 0.015) { const t = refine(F.R, text, { ...c, g: { ...c.g, apart: true } }, few(text), 1, hunch(c, p.L * k2)); apart = t.E <= c.E; if (apart) done[0] = t } if (apart) done[0] = { ...done[0], g: { ...done[0].g, apart } } }
    // Every word onto its own ink.
    for (let n = 0; n < 2 && !timeUp(); n++) { const t = this.nudge(done[0], F.R, text); if (!t) break; const r = refine(F.R, text, t, few(text), 3, hunch(t, p.L * k2)); if (r.E > done[0].E * 0.985) break; done[0] = r; T.nudge = n + 1 }
    // How dark, thick and sharp the ink is gets its own time. Left half done, even the right font comes out pale and soft.
    const at = halt.at; halt.at = Math.max(at, performance.now() + 1500)
    const win = this.weigh(refine({ ...F.R, draft: false }, text, done[0], all(text, p.L), 2, hunch(done[0], p.L * k2)), F.R, text); halt.at = at
    if (rest && !late()) await this.mix(win, F.R, text)
    const ev = win.ev!
    const raw = score(F.R, win.E), sure = this.like < 0 ? raw : verdict(this.like), fair = (m: number) => Math.min(sure, m * sure / Math.max(0.05, raw)); this.like = -1; this.raw = raw
    if (rest) this.settle = (c: Cand, match: number): FitResult => {
      const keep = this.fade, t = stretch(c), r = refine(F.R, text, t, all(text, p.L), 2, hunch(t, p.L * k2)), n = this.nudge(r, F.R, text), q = n ? refine(F.R, text, n, few(text), 2, hunch(n, p.L * k2)) : r, z = this.weigh(q.E < r.E * 0.985 ? q : r, F.R, text); this.fade = keep; this.like = -1
      return { style: { ...this.main.style, face: z.face, geom: outof(z, F).g }, match, textured: false, alternatives: [] }
    }
    if (list && win.face === list[0].face) return { style: { face: win.face, geom: outof(win, F).g, fill: ev.colors[0], fill2: null, outline: null, shadow: null, lcd: 0, native: false, paper: this.lit.ref }, match: list[0].match, textured: false, alternatives: list }
    const alts = [...done, ...b, ...a].filter((c, q, s) => s.findIndex(t => t.face.key === c.face.key) === q)
    return { style: { face: win.face, geom: outof(win, F).g, fill: ev.colors[0], fill2: null, outline: null, shadow: null, lcd: 0, native: false, paper: this.lit.ref }, match: sure, textured: false, alternatives: alts.map(c => ({ face: c.face, match: c.face === win.face ? sure : fair(score(done.includes(c) ? F.R : A.R, c.E)) })).slice(0, 12) }
  }

  /** Moves every word along the line to where its ink is. Folds, bends and uneven spacing add up on long lines. */
  private nudge(c: Cand, R: Region, text: string): Cand | null {
    const { w, h, I, roi } = R, g = c.g, ref = this.lit.ref, l = wider(layout(c.face, text), g.wide), v = (c.ev?.colors[0] ?? ref).map((q, i) => q - ref[i]), vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2]; if (vv < 100) return null
    const D = new Float32Array(w * h); for (const i of roi) D[i] = Math.max(0, Math.min(1.1, ((I[i * 3] - ref[0]) * v[0] + (I[i * 3 + 1] - ref[1]) * v[1] + (I[i * 3 + 2] - ref[2]) * v[2]) / vv))
    const a = lifted(soften(coverage(c.face, l, g, w, h, { draft: true }), 1, Math.max(0.6, g.sigma), 0), w * h), co = Math.cos(g.angle), si = Math.sin(g.angle), far = (i: number) => { const q = along(g, unitX(l, g, i)); return (q.x - g.x) * co + (q.y - g.y) * si }
    const from: number[] = [], ends: number[] = [], us = l.units; us.forEach((u, i) => { if (u === ' ') return; if (!i || us[i - 1] === ' ') from.push(i); if (i === us.length - 1 || us[i + 1] === ' ') ends.push(i) }); if (!from.length) return null
    const cut = from.map((f, k) => k ? (far(ends[k - 1] + 1) + far(f)) / 2 : -1e9), px: number[][] = from.map(() => []); for (let i = 0; i < a.length; i++) if (a[i] > 0.08) { const u = (i % w + 0.5 - g.x) * co + ((i / w | 0) + 0.5 - g.y) * si; let k = cut.length - 1; while (k > 0 && u < cut[k]) k--; px[k].push(i) }
    // All words at once: every one covers as much ink as it can, none runs into the next, and a gap only changes for a reason.
    const M = Math.min(g.size * 0.9, 90), st1 = Math.max(0.5, M / 45), N = Math.round(M / st1), n = 2 * N + 1, inside = (i: number) => (i % w + 0.5 - g.x) * co + ((i / w | 0) + 0.5 - g.y) * si
    const S = px.map(q => {
      const st = Math.max(1, q.length / 1200 | 0), v = new Float64Array(n); let own = 0; for (let z = 0; z < q.length; z += st) own += a[q[z]] ** 2
      const at = (d: number) => { let t = 0; for (let z = 0; z < q.length; z += st) { const i = q[z], X = i % w + d * co, Y = (i / w | 0) + d * si, x = Math.floor(X), y = Math.floor(Y), p = X - x, r = Y - y; if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) continue; const j = y * w + x; t += a[i] * ((D[j] * (1 - p) + D[j + 1] * p) * (1 - r) + (D[j + w] * (1 - p) + D[j + w + 1] * p) * r) } return t * st }
      let lo = 1e9, hi = -1e9; for (const i of q) if (a[i] > 0.3) { const u = inside(i); if (u < lo) lo = u; if (u > hi) hi = u } for (let d = 0; d < n; d++) v[d] = at((d - N) * st1); return { v, at, own: own * st, lo, hi }
    })
    if (S.some(q => !(q.hi > q.lo))) return null
    const K = g.size * 0.3, from1: Int32Array[] = []; let C = S[0].v.map((v, d) => v - S[0].own * 0.02 * ((d - N) * st1 / K) ** 2)
    for (let k = 1; k < S.length; k++) { const room = S[k].lo - S[k - 1].hi, need = Math.min(room, g.size * 0.07), T = new Float64Array(n).fill(-1e18), f = new Int32Array(n), own = Math.min(S[k].own, S[k - 1].own) * 0.05
      for (let d = 0; d < n; d++) for (let e = 0; e < n; e++) { const z = (d - e) * st1; if (room + z < need) break; const t = C[e] - own * (z / K) ** 2; if (t > T[d]) { T[d] = t; f[d] = e } } for (let d = 0; d < n; d++) T[d] += S[k].v[d]; from1.push(f); C = T }
    let d = 0; for (let e = 1; e < n; e++) if (C[e] > C[d]) d = e; const pick = [d]; for (let k = S.length - 1; k > 0; k--) pick.unshift(d = from1[k - 1][d])
    const move = pick.map((d, k) => { let b = (d - N) * st1, bs = S[k].at(b); for (const e of [st1 / 2, st1 / 4, st1 / 8]) for (const t of [b - e, b + e]) { const v = S[k].at(t); if (v > bs) { bs = v; b = t } } return b })
    if (Math.max(...move.map(Math.abs)) < Math.max(0.3, g.size * 0.012)) return null; const wide: number[] = []; from.forEach((f, k) => { if (!k) return; const s = l.spaces[f] - 1; while (wide.length <= s) wide.push(g.wide?.[wide.length] ?? 0); wide[s] += (move[k] - move[k - 1]) / g.size / g.sx });
    return { ...c, E: Infinity, ev: undefined, g: { ...g, x: g.x + move[0] * co, y: g.y + move[0] * si, ...(wide.length ? { wide } : {}) } }
  }
  /** The most blur there can be, from how steep the edges of the ink are. Any font aside. */
  private edge(R: Region): number {
    const { w, h, I, roi } = R, ref = this.lit.ref, D = new Float32Array(w * h), ok = new Uint8Array(w * h), top: number[] = []; for (const i of roi) { ok[i] = 1; D[i] = Math.hypot(I[i * 3] - ref[0], I[i * 3 + 1] - ref[1], I[i * 3 + 2] - ref[2]); if (D[i] > this.lit.tone * 0.3) top.push(D[i]) }
    if (top.length < 40) return 9; top.sort((a, b) => a - b); const P = top[top.length * 0.8 | 0], S = blur(D, w, h, 0.5), g: number[] = []; for (const i of roi) if (ok[i + 1] && ok[i - 1] && ok[i + w] && ok[i - w]) { const v = Math.hypot(S[i + 1] - S[i - 1], S[i + w] - S[i - w]) / 2 / P; if (v > 0.04) g.push(v) }
    if (g.length < 40) return 9; g.sort((a, b) => a - b); const G = g[g.length * 0.88 | 0]; return Math.sqrt(Math.max(0.06, (0.399 / G) ** 2 - 0.25 - 0.4))
  }
  /** Letters never line up perfectly when the font is only close, and then the best guess comes out pale and soft.
   *  How strong the ink is, how much of it there is and how steep its edges are don't depend on that, so the last word on darkness, thickness and blur is theirs. */
  private weigh(c: Cand, R: Region, text: string): Cand {
    const { w, h, I, roi } = R, ref = this.lit.ref, l = wider(layout(c.face, text), c.g.wide), v = c.ev!.colors[0].map((q, i) => q - ref[i]), vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2]; if (vv < 100) return c
    const draw = (g: Geom) => lifted(soften(coverage(c.face, l, g, w, h, { draft: true }), g.gamma, g.sigma, g.halo), w * h), a = draw(c.g), near = dilate(Uint8Array.from(a, q => Math.abs(q) > 0.02 ? 1 : 0), w, h, Math.max(2, Math.round(R.height * 0.07))), D = new Float32Array(w * h), ok = new Uint8Array(w * h)
    for (const i of roi) { ok[i] = 1; D[i] = ((I[i * 3] - ref[0]) * v[0] + (I[i * 3 + 1] - ref[1]) * v[1] + (I[i * 3 + 2] - ref[2]) * v[2]) / vv } const spots = roi.filter(i => near[i] && ok[i + 1] && ok[i - 1] && ok[i + w] && ok[i - w]); if (spots.length < 60) return c
    { const L = advance(l, c.g), co = Math.cos(c.g.angle), si = Math.sin(c.g.angle), u = (i: number) => ((i % w + 0.5 - c.g.x) * co + ((i / w | 0) + 0.5 - c.g.y) * si) / L; this.fade = vv > 400 ? this.glare(D, a, spots as Int32Array, u, L / R.height) : null; if (this.fade) for (const i of roi) D[i] /= along1(this.fade, u(i)) }
    // Grain makes edges look steeper than they are.
    const S = blur(D.slice(), w, h, 0.6); let gn = 0, k = 0; for (const i of roi) if (!near[i] && ok[i + 1] && ok[i - 1] && ok[i + w] && ok[i - w]) { gn += (S[i + 1] - S[i - 1]) ** 2 + (S[i + w] - S[i - w]) ** 2; k++ } gn = k > 30 ? gn / k / 4 : 0
    const N = 512, bins = new Float64Array(N), at = (p: number, top: number, n: number) => { let t = n * p, i = 0; while (i < N - 1 && (t -= bins[i]) > 0) i++; return (i + 0.5) / N * top }
    const gauge = (d: Float32Array, s: Float32Array, noise: number) => { // strength, amount and steepness of ink
      bins.fill(0); for (const i of spots) bins[Math.max(0, Math.min(N - 1, d[i] / 2 * N | 0))]++; const mx = at(0.99, 2, spots.length); let n = 0; bins.fill(0); for (const i of spots) if (d[i] > mx * 0.35) { n++; bins[Math.min(N - 1, d[i] / 2 * N | 0)]++ } const P = Math.max(1e-3, at(0.85, 2, n))
      let A = 0; for (const i of spots) { const z = d[i] / P; if (z > 0.18) A += Math.min(1, z) } n = 0; bins.fill(0); for (const i of spots) { const g = Math.sqrt(Math.max(0, (s[i + 1] - s[i - 1]) ** 2 + (s[i + w] - s[i - w]) ** 2) / 4 ) / P; if (g > 0.04) { n++; bins[Math.min(N - 1, g * N | 0)]++ } } const G = at(0.9, 1, n); return { P, A, G: Math.sqrt(Math.max(1e-6, G * G - noise / P / P)) }
    }
    const want = gauge(D, S, gn), g0 = c.g, set = (f: number, s: number): Geom => ({ ...g0, fat: Math.max(-0.03, Math.min(0.05, f)), sigma: Math.max(0.25, s), halo: Math.min(1.2, (g0.halo ?? 0) + Math.max(0, 0.25 - s) * 2) })
    // Ink can't be whiter than white or blacker than black, and is hardly stronger than the strongest that was seen. Thicker strokes make up for the rest.
    let room = 1.35; for (let i = 0; i < 3; i++) if (Math.abs(v[i]) > 12) room = Math.min(room, (v[i] > 0 ? 255 - ref[i] : ref[i]) / Math.abs(v[i])); room = Math.max(1, room)
    const see = (f: number, s: number) => { const d = draw(set(f, s)), o = gauge(d, blur(d.slice(), w, h, 0.6), 0), P = want.P / o.P; return { f, s, P, r: [Math.log(o.A / want.A), Math.log(o.G / want.G) * 0.5, Math.max(0, Math.log(P / room)) * 2] } }, size = (e: { r: number[] }) => e.r[0] ** 2 + e.r[1] ** 2 + e.r[2] ** 2
    const soft = this.edge(R) * 1.3 / 1.1; let e = see(g0.fat ?? 0, Math.min(g0.sigma, soft)); if (g0.sigma > soft * 1.15 || size(e) > 0.01) { const t = see(0, soft * 0.8); if (size(t) < size(e)) e = t }
    let damp = 1e-3; for (let i = 0; i < 7 && size(e) > 1e-4; i++) {
      const hs = Math.max(0.1, e.s * 0.12), x = see(e.f + 0.005, e.s).r, y = see(e.f, e.s + hs).r, a = x.map((q, k) => (q - e.r[k]) / 0.005), b = y.map((q, k) => (q - e.r[k]) / hs), dot = (p: number[], q: number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
      let good = false; for (let z = 0; z < 4 && !timeUp(); z++) { const A = dot(a, a) * (1 + damp) + 1, B = dot(b, b) * (1 + damp) + 1e-4, C = dot(a, b), u = -dot(a, e.r), v = -dot(b, e.r), t = A * B - C * C, m = Math.max(0.5, e.s * 0.5), n = see(Math.max(-0.03, Math.min(0.05, e.f + Math.max(-0.015, Math.min(0.015, (u * B - v * C) / t)))), Math.max(-0.1, e.s + Math.max(-m, Math.min(m, (v * A - u * C) / t)))); if (size(n) < size(e) * 0.999) { good = size(n) < size(e) * 0.97; e = n; damp *= 0.2; break } damp = Math.max(0.01, damp) * 8 } if (!good) break
    }
    const f = e.f, s = e.s; T.ga = e.r[0] * 1000; T.gs = e.r[1] * 2000; T.gp = e.P * 100
    // How much alike the two look when grain and the last bit of blur are left out.
    { const z = draw(set(f, s)), r = Math.max(0.5, R.height * 0.03), X = blur(D.slice(), w, h, r), Y = blur(z, w, h, r); let a = 0, b = 0, c = 0; for (const i of spots) { a += X[i] * Y[i]; b += X[i] * X[i]; c += Y[i] * Y[i] } this.like = a / Math.sqrt(b * c + 1e-9) }
    const A = Math.max(0.7, Math.min(Math.max(room, 1.35), e.P)); return { ...c, g: set(f, s), ev: { ...c.ev!, colors: [v.map((q, i) => Math.max(0, Math.min(255, ref[i] + q * A))) as RGB, ...c.ev!.colors.slice(1)] } }
  }

  /** The closest fonts, best first. */
  async ranked(): Promise<{ face: Face; match: number }[]> { return this.list ?? this.main.alternatives }
  async refit(face: Face): Promise<FitResult> {
    const hit = this.fits.get(face.key); if (hit) return hit
    const laid = this.laid.get(face.key); if (laid && this.settle) { const r = this.settle(laid.c, laid.match); r.alternatives = this.main.alternatives; this.fits.set(face.key, r); return r }
    await this.book.ensure(face); this.until = Infinity; const f = this.flat, run = { ...this.path, x: this.path.x * this.k, y: this.path.y * this.k, L: this.path.L * this.k, H: this.path.H * this.k, b: this.path.b / this.k, t: this.path.t / this.k }
    const got = await this.search({ only: face }); if (!got?.cands.length) return this.main
    const r = await this.land(got.cands.slice(0, 2).map(c => ({ ...c, g: zoom(onPic(run, { J: f.J, w: f.w, h: f.h, pad: this.pad, mid: this.mid, quad: f.quad }, c.g), 1 / this.k) })), got.part, null)
    r.style = { ...r.style, fill: this.main.style.fill }; this.fits.set(face.key, r); return r
  }

  private lay(r: Rect, I: Float32Array, lit: Lit): Ground { const busy = dilate(lit.ink, r.w, r.h, 2) as Uint8Array; return { r, I, lit, busy, G: grainOf(I, lit.P, busy, r.w, r.h) } }
  /** Light and paper for an area. Asked for again only when the words grow past it. */
  private around(r: Rect, page: Page): Ground {
    const fits = (g: Ground | null) => !!g && g.r.x <= r.x && g.r.y <= r.y && g.r.x + g.r.w >= r.x + r.w && g.r.y + g.r.h >= r.y + r.h; if (fits(this.ground)) return this.ground; if (fits(this.wide)) return this.wide!
    const H = this.path.H, a = this.rect, x = Math.min(r.x, a.x), y = Math.min(r.y, a.y), R = clampRect({ x: x - (r.x < a.x ? H * 4 : 0), y: y - H * 0.3, w: 0, h: 0 }, page), X = Math.max(r.x + r.w, a.x + a.w) + (r.x + r.w > a.x + a.w ? H * 5 : 0), Y = Math.max(r.y + r.h, a.y + a.h) + H * 0.3
    R.w = Math.min(page.w, Math.ceil(X)) - R.x; R.h = Math.min(page.h, Math.ceil(Y)) - R.y; const I = crop3(this.page, R), near = new Uint8Array(R.w * R.h); for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) if (Math.abs(toLine(this.path, x + 0.5 + R.x - a.x, y + 0.5 + R.y - a.y).v) < H * 0.62) near[y * R.w + x] = 1
    // The old words as they were, even if the page has changed since.
    for (let q = 0; q < a.h; q++) I.set(this.ground.I.subarray(q * a.w * 3, (q + 1) * a.w * 3), ((q + a.y - R.y) * R.w + a.x - R.x) * 3)
    // What was already known about the old area stays, so nothing changes there while typing.
    const g = this.lay(R, I, light(I, R.w, R.h, H, near, this.lit.dark)), o = this.ground; for (let q = 0; q < a.h; q++) { const i = q * a.w, j = (q + a.y - R.y) * R.w + a.x - R.x; g.lit.P.set(o.lit.P.subarray(i * 3, (i + a.w) * 3), j * 3); g.G.set(o.G.subarray(i * 3, (i + a.w) * 3), j * 3); g.busy.set(o.busy.subarray(i, i + a.w), j) }
    return this.wide = g
  }

  /** Old ink doesn't stop where the box was drawn: letters that are mostly inside it go as a whole. */
  private whole(own: Uint8Array): { mine: Uint8Array; keep: Uint8Array } {
    const { w, h } = this.rect, { ink } = this.lit, H = this.path.H, L = this.path.L, seen = new Uint8Array(w * h), out = new Uint8Array(w * h), keep = new Uint8Array(w * h), q: number[] = [], rule = runs(ink, w, h, H * 2.5, H * 1.6)
    for (let s = 0; s < own.length; s++) {
      if (!ink[s] || seen[s] || !own[s]) continue; q.length = 0; q.push(s); seen[s] = 1; let core = 0, odd = 0, lo = 1e9, hi = -1e9, rim = false
      for (let n = 0; n < q.length; n++) {
        const i = q[n], x = i % w, y = (i / w) | 0, t = toLine(this.path, x + 0.5, y + 0.5); if (!x || !y || x === w - 1 || y === h - 1) rim = true; if (t.v < lo) lo = t.v; if (t.v > hi) hi = t.v
        if (Math.abs(t.v) < H * 0.5 && t.u > -H * 0.12 && t.u < L + H * 0.12) { core++; if (this.alien[i]) odd++ }
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (ink[j] && !seen[j]) { seen[j] = 1; q.push(j) } }
      }
      // The lines of a table run on past the edge of the picture. Where a letter touches them, they stay.
      if (rim) for (const i of q) if (rule[i]) { own[i] = 0; keep[i] = 1 }
      if (core >= q.length * 0.5 && odd < core * 0.5 && hi - lo < H * 2.2) for (const i of q) if (!keep[i]) out[i] = 1
    }
    return { mine: out, keep }
  }

  /** Which pixels are old ink, where one letter ends and the next begins, and how grainy the ink is. */
  private separate() {
    const { w, h } = this.rect, s = this.main.style, g = s.geom, l = wider(layout(s.face, this.text), g.wide), { lit, I } = this.ground, a = this.ink(s, l, g, w, h, undefined, this.odd), H = this.path.H, near = dilate(Uint8Array.from(a, v => Math.abs(v) > 0.012 ? 1 : 0), w, h, Math.max(1, Math.round(H * 0.06))), own = new Uint8Array(w * h)
    const far = dilate(near, w, h, Math.round(H * 0.14) + 1)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (near[i]) own[i] = 1; else if (lit.ink[i]) { const t = toLine(this.path, x + 0.5, y + 0.5); if (Math.abs(t.v) < H * (far[i] ? 0.62 : 0.5) && t.u > -H * 0.12 && t.u < this.path.L + H * 0.12) own[i] = 1 } }
    const { mine, keep } = this.whole(own); for (let i = 0; i < own.length; i++) if (mine[i]) own[i] = 1
    this.own = dilate(own, w, h, Math.max(2, Math.round(H * 0.015))) as Uint8Array; for (let i = 0; i < own.length; i++) if (keep[i]) this.own[i] = 0; for (const u of this.rules) for (let i = 0; i < own.length; i++) if (u.mask[i]) this.own[i] = 1
    if (this.over?.edge) { // past the edge only the letters go, and what they hid is made up from what is around them
      const e = this.over.edge, out = new Uint8Array(w * h), wide = dilate(near, w, h, 2); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, X = x + this.rect.x, Y = y + this.rect.y; if (X >= e.x && Y >= e.y && X < e.x + e.w && Y < e.y + e.h) continue; this.own[i] = out[i] = wide[i]; mine[i] = 1 }
      const pg = this.over.page, B = this.behind = crop3(pg, this.rect), g = Math.round(H), f = this.over.frame!, ex = e.x + e.w, ey = e.y + e.h, rx = this.rect.x, ry = this.rect.y
      // The frame goes on straight through where the letters were.
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, X = x + rx, Y = y + ry; if (out[i] !== 1) continue; const up = Y >= e.y - f[1] && Y < ey + f[3] && ((X < e.x && X >= e.x - f[0]) || (X >= ex && X < ex + f[2])), side = X >= e.x - f[0] && X < ex + f[2] && ((Y < e.y && Y >= e.y - f[1]) || (Y >= ey && Y < ey + f[3])); if (!up && !side) continue
        const s = up ? w : 1, n = up ? y : x, end = up ? h : w; let a = 1, b = 1; while (n - a >= 0 && out[i - a * s]) a++; while (n + b < end && out[i + b * s]) b++; const A = n - a >= 0, C = n + b < end; if (!A && !C) continue
        for (let c = 0; c < 3; c++) { const p = B[(i - a * s) * 3 + c], q = B[(i + b * s) * 3 + c]; B[i * 3 + c] = !A ? q : !C ? p : (p * b + q * a) / (a + b) } out[i] = 2
      }
      // The rest is made up, only from what is past the edge: a piece of the sign has no place out there.
      for (const z of [clampRect({ x: rx - g, y: ry - g, w: e.x - rx + g, h: h + 2 * g }, pg), clampRect({ x: ex, y: ry - g, w: rx + w + g - ex, h: h + 2 * g }, pg), clampRect({ x: rx, y: ry - g, w, h: e.y - ry + g }, pg), clampRect({ x: rx, y: ey, w, h: ry + h + g - ey }, pg)]) {
        if (z.w < 4 || z.h < 4) continue; const I = crop3(pg, z), m = new Uint8Array(z.w * z.h); let n = 0; for (let y = 0; y < z.h; y++) for (let x = 0; x < z.w; x++) { const X = x + z.x - rx, Y = y + z.y - ry; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const i = Y * w + X, j = y * z.w + x; if (out[i] === 1) { m[j] = 1; n++ } else if (out[i]) for (let c = 0; c < 3; c++) I[j * 3 + c] = B[i * 3 + c] } if (!n) continue
        const f = patchFill(I, m, z.w, z.h); for (let y = 0; y < z.h; y++) for (let x = 0; x < z.w; x++) if (m[y * z.w + x]) { const i = (y + z.y - ry) * w + x + z.x - rx; for (let c = 0; c < 3; c++) B[i * 3 + c] = f[(y * z.w + x) * 3 + c]; out[i] = 2 }
      }
    }
    const no = dilate(this.alien, w, h, 1); for (let i = 0; i < own.length; i++) if (no[i] && !mine[i] && !(near[i] && !this.alien[i])) this.own[i] = 0
    // Drawn again, the old words have to cover the old ink. If they don't, nobody should be told that this is a good match.
    { const v = s.fill.map((q, i) => q - lit.ref[i]), vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] + 1; let both = 0, all = 0, mine = 0; for (let i = 0; i < own.length; i++) if (this.own[i] && !this.alien[i]) { const d = ((lit.N[i * 3] - lit.ref[0]) * v[0] + (lit.N[i * 3 + 1] - lit.ref[1]) * v[1] + (lit.N[i * 3 + 2] - lit.ref[2]) * v[2]) / vv, D = d < 0.2 ? 0 : Math.min(1, d); all += D; mine += a[i]; both += Math.min(D, a[i]) }
      const part = both / Math.max(1, all, mine); T.cover = part * 100; if (part < 0.6) { this.main.match = Math.min(this.main.match, part * 0.7); const b = this.main.alternatives?.find(q => q.face === s.face); if (b) b.match = this.main.match } }
    // Grain inside the ink against grain on the paper, both after the slow changes are taken out.
    const gi: number[] = [], gp: number[] = []; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, hi = (j: number) => { const v = a[j]; return I[j * 3 + 1] - lit.P[j * 3 + 1] * (1 - v + v * s.fill[1] / lit.ref[1]) }, d = hi(i) - (hi(i - 1) + hi(i + 1) + hi(i - w) + hi(i + w)) / 4; if (a[i] > 0.85 && a[i - 1] > 0.8 && a[i + 1] > 0.8) gi.push(Math.abs(d)); else if (!this.ground.busy[i] && (gp.length < 20000)) gp.push(Math.abs(d)) }
    // The middle one counts, because edges that don't quite fit would pass for grain.
    this.kn = gi.length > 30 && gp.length > 30 ? Math.max(0.12, Math.min(2.5, mid(gi) / Math.max(0.15, mid(gp)))) : 0.6; T.kn = this.kn * 100
    const n = l.units.length, amt = (p: number) => { let t = 0; for (let v = l.t / l.em * g.size; v <= l.b / l.em * g.size; v++) { const o = along(g, p - v * this.lean()), x = Math.floor(o.x - v * Math.sin(o.a)), y = Math.floor(o.y + v * Math.cos(o.a)); if (x >= 0 && y >= 0 && x < w && y < h) t += Math.abs(lit.N[(y * w + x) * 3 + 1] - lit.ref[1]) } return t }
    this.cuts = [-1e9]; for (let i = 1; i < n; i++) { const u = place(l, g, i, this.odd), r = g.size * 0.12; let b = u, bv = 1e18; for (let d = -r; d <= r; d += 0.5) { const v = amt(u + d) + Math.abs(d); if (v < bv) { bv = v; b = u + d } } this.cuts.push(b) } this.cuts.push(1e9)
  }
/** Glare washes the ink out in one place and not in another. How strong it is along the line, 1 on average. `u` runs from 0 to 1. */
  private glare(D: Float32Array, a: Float32Array, spots: Int32Array, u: (i: number) => number, long: number): number[] | null {
    const n = Math.min(60, Math.ceil(long * 2)) + 1, seen: number[][] = Array.from({ length: n }, () => []), made: number[][] = Array.from({ length: n }, () => []); if (long < 2) return null; let top = 0; for (const i of spots) top = Math.max(top, a[i])
    // The darkest part of the ink in each stretch, seen against drawn. That way it does not matter if a letter sits a little off.
    const wide = 2 * (n - 1) / (long * 2); for (const i of spots) { const s = D[i] >= 0.25, m = a[i] >= top * 0.35; if (!s && !m) continue; const t = u(i) * (n - 1); for (let k = Math.max(0, Math.ceil(t - wide)); k <= Math.min(n - 1, t + wide); k++) { if (s) seen[k].push(D[i]); if (m) made[k].push(a[i]) } }
    const high = (q: number[]) => { q.sort((x, y) => x - y); return q[Math.floor(q.length * 0.8)] }, r = seen.map((q, k) => q.length > 40 && made[k].length > 40 ? high(q) / high(made[k]) : NaN); for (let k = 1; k < n; k++) if (isNaN(r[k])) r[k] = r[k - 1]; for (let k = n - 2; k >= 0; k--) if (isNaN(r[k])) r[k] = r[k + 1]
    if (r.some(isNaN)) return null; const m = r.map((_, k) => (r[Math.max(0, k - 1)] + 2 * r[k] + r[Math.min(n - 1, k + 1)]) / 4), lo = Math.min(...m), hi = Math.max(...m); T.lo = lo * 100; T.hi = hi * 100; if (lo > hi * 0.86) return null
    let sa = 0, sd = 0; for (const i of spots) if (a[i] > 0.05) { sa += a[i]; sd += a[i] * along1(m, u(i)) } const all = sd / (sa || 1) || 1; return m.map(q => Math.max(0.5, Math.min(1.3, q / all)))
  }
  private dim(u: number) { return this.fade ? along1(this.fade, u / this.path.L) : 1 }
  /** One bold or slanted word in a line of plain ones: finds the words that don't look like the rest, and tries the other cuts of the font on them. */
  private async mix(c: Cand, R: Region, text: string) {
    this.odd = null; const { w, h, I, roi } = R, g = c.g, ref = this.lit.ref, l = wider(layout(c.face, text), g.wide), ws = wordsOf(l); if (ws.length < 2 || c.face.map || COMPLEX.test(text)) return
    const v = c.ev!.colors[0].map((q, i) => q - ref[i]), vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2]; if (vv < 100) return
    const co = Math.cos(g.angle), si = Math.sin(g.angle), far = (i: number) => { const q = along(g, unitX(l, g, i)); return (q.x - g.x) * co + (q.y - g.y) * si }, us = (i: number) => ((i % w + 0.5 - g.x) * co + ((i / w | 0) + 0.5 - g.y) * si), L = advance(l, g)
    const D = new Float32Array(w * h); for (const i of roi) D[i] = ((I[i * 3] - ref[0]) * v[0] + (I[i * 3 + 1] - ref[1]) * v[1] + (I[i * 3 + 2] - ref[2]) * v[2]) / vv / (this.fade ? along1(this.fade, us(i) / L) : 1)
    const cut = ws.map((q, k) => k ? (far(ws[k - 1].i + ws[k - 1].n) + far(q.i)) / 2 : -1e9), px: number[][] = ws.map(() => []); for (const i of roi) { const u = us(i); let k = cut.length - 1; while (k > 0 && u < cut[k]) k--; px[k].push(i) }
    const r = Math.max(0.6, R.height * 0.035), X = blur(D.slice(), w, h, r), see = (d: Float32Array, q: number[]) => { let a = 0, b = 0, e = 0, m = 0, n = 0; const Y = blur(d, w, h, r); for (const i of q) { a += X[i] * Y[i]; b += X[i] * X[i]; e += Y[i] * Y[i]; m += X[i]; n += Y[i] } return { like: a / Math.sqrt(b * e + 1e-9), more: Math.log(Math.max(1e-3, m) / Math.max(1e-3, n)) } }
    const draw = (f: Face, m: Layout, q: Geom) => lifted(soften(coverage(f, m, q, w, h, { draft: true }), q.gamma, q.sigma, q.halo), w * h), whole = draw(c.face, l, g), all = ws.map((_, k) => see(whole.slice(), px[k])), big = ws.map((_, k) => k).filter(k => ws[k].n > 1), md = (f: (e: { like: number; more: number }) => number) => mid(big.flatMap(k => Array.from({ length: ws[k].n }, () => f(all[k])))); if (big.length < 2) return
    const ml = md(e => e.like); if (ml < 0.88) return; const mm = md(e => e.more), odd = big.filter(k => all[k].like < Math.min(ml, 0.985) - 0.02 || Math.abs(all[k].more - mm) > 0.13).sort((a, b) => ws[b].n - ws[a].n); T.odd = odd.length; if (!odd.length) return
    const W = c.face.weight, it = c.face.italic, fam = [...this.book.family(c.face), ...this.book.twins(c.face).flatMap(f => this.book.family(f))], near = (wt: number, it: boolean) => fam.filter(f => f.italic === it).sort((a, b) => Math.abs(a.weight - wt) - Math.abs(b.weight - wt))[0]
    // Heavier words get the heavier cuts, lighter ones the lighter.
    const more = mid(odd.map(k => all[k].more)) > mm, tries = [...new Set([...(more ? [W + 200, W + 300, Math.max(700, W + 100)] : [W - 200, W - 300, Math.min(400, W - 100)]).map(v => near(v, it)), near(W, !it), near(more ? 700 : 400, !it)])].filter(f => !!f && f !== c.face && (f.italic !== it || (more ? f.weight > W : f.weight < W))).slice(0, 4); tries.unshift(c.face) // or the same cut, only thicker or thinner
    const heavy = (f: Face, k: number) => f === c.face || f.italic !== it || (all[k].more - mm) * (more ? 1 : -1) > 0.06
    const lay = (f: Face, k: number) => { // this word alone, in that cut
      const q = ws[k], x = unitX(l, g, q.i), m0 = layout(c.face, q.text), m = layout(f, q.text), wide = (z: Layout) => z.width * g.size * g.sx / z.em, s = along(g, x + (wide(m0) - wide(m)) / 2), g0: Geom = { ...g, x: s.x, y: s.y, angle: s.a, wide: undefined, gap: 0, taper: 0, size: g.size * s.k, fat: f === c.face ? g.fat : 0 }
      const fit = (fat: boolean) => refine({ ...R, roi: Int32Array.from(px[k]), draft: true }, q.text, { ...c, face: f, g: g0, E: Infinity, ev: undefined }, ['x', 'y', 'sx', ...(q.n > 2 ? ['track' as P] : []), ...(fat ? ['fat' as P] : [])], 4, { sx: [g.sx, 0.03], track: [g.track, g.size * 0.02], fat: [g0.fat ?? 0, 0.01], y: [g0.y, g.size * 0.015] })
      // A word only gets thicker or thinner than the rest if there is more or less ink in it.
      let t = fit(true); if (f === c.face) { const d = (t.g.fat ?? 0) - (g0.fat ?? 0); if (Math.abs(d) > 0.003 && d * (all[k].more - mm) < Math.abs(d) * 0.03) t = fit(false) }
      const e = see(draw(f, m, t.g), px[k])
      return { like: e.like - 0.15 * Math.max(0, Math.abs(t.g.fat ?? 0) - 0.008), g: t.g, x }
    }
    const sum = new Map<Face, number>(); for (const k of odd.slice(0, 4)) for (const f of tries) { if (timeUp()) return; if (!heavy(f, k)) continue; try { await this.book.ensure(f) } catch { continue } sum.set(f, (sum.get(f) ?? 0) + Math.max(-0.01, lay(f, k).like - all[k].like) + (f === c.face ? 0.003 : 0)) }
    const best = [...sum].sort((a, b) => b[1] - a[1])[0]; if (!best || best[1] < 0.012) return; const f: Face = best[0], found = new Map<number, Odd>()
    for (const k of odd) { if (timeUp()) break; const F = heavy(f, k) ? f : c.face, t = lay(F, k); if (t.like < all[k].like + 0.008 || t.like < ml - 0.03 || Math.abs(t.g.sx / g.sx - 1) > 0.12) continue; const q = along(g, t.x), a = q.a, dx = t.g.x - q.x, dy = t.g.y - q.y; found.set(ws[k].k, { face: F, du: (dx * Math.cos(a) + dy * Math.sin(a)) / g.size, dv: (dy * Math.cos(a) - dx * Math.sin(a)) / g.size, sx: t.g.sx, skew: t.g.skew, track: t.g.track / t.g.size, fat: t.g.fat ?? 0 }) }
    if (found.size) this.odd = found; T.odd = -found.size
  }
  private lean() { const s = this.main.style; return s.geom.skew + (s.face.italic ? 0.2 : 0) }
  private ink(s: Style, l: Layout, g: Geom, w: number, h: number, only?: (i: number) => boolean, odd?: Map<number, Odd> | null): Float32Array {
    if (odd?.size) {
      const out = this.ink(s, l, g, w, h, i => (!only || only(i)) && !odd.has(l.spaces[i]))
      for (const q of wordsOf(l)) { const o = odd.get(q.k); if (!o || (only && !Array.from({ length: q.n }, (_, i) => q.i + i).some(only))) continue; const m = this.ink({ ...s, face: o.face }, layout(o.face, q.text), oddGeom(o, g, unitX(l, g, q.i)), w, h, only && (i => only(q.i + i))); for (let i = 0; i < m.length; i++) if (Math.abs(m[i]) > Math.abs(out[i])) out[i] = m[i] }
      return out
    }
    return lifted(soften(coverage(s.face, l, g, w, h, { only }), g.gamma, g.sigma, g.halo), w * h)
  }

  restyled(o: Overrides) { return !!(o.faceKey || o.fill || (o.sizeMul && o.sizeMul !== 1) || o.trackAdd || o.blurAdd || o.redraw) }

  private heirs(text: string, odd: Map<number, Odd>) { const from = heir(this.text, text), o = new Map<number, Odd>(); for (const w of wordsOf(layout(this.main.style.face, text))) { const q = odd.get(from(w.k)); if (q) o.set(w.k, q) } return o }
  /** Words in another cut are wider or narrower than the plain ones they are laid out with, so the gaps after them give way. */
  private gaps(text: string, s: Style, odd0: Map<number, Odd>, odd1: Map<number, Odd>): number[] {
    const g = s.geom, more = (t: string, odd: Map<number, Odd>) => new Map(wordsOf(layout(s.face, t)).filter(w => odd.has(w.k)).map(w => { const o = odd.get(w.k)!; return [w.k, (advance(layout(o.face, w.text), { ...g, sx: o.sx, track: o.track * g.size, gap: 0 }) - advance(layout(s.face, w.text), { ...g, gap: 0 })) / g.size / g.sx] as const })), was = more(this.text, odd0), is = more(text, odd1), from = heir(this.text, text), base = carry(g.wide, this.text, text) ?? []
    const old = this.text.split(' '); return text.split(' ').slice(0, -1).map((w, k) => (base[k] ?? 0) + (is.get(k) ?? 0) - (is.has(k) && old[from(k)] !== undefined ? was.get(from(k)) ?? 0 : 0))
  }

  async render(text: string, o: Overrides = {}, on: { page?: Page; add?: boolean } = {}): Promise<Drawn> {
    const page = on.page ?? this.over?.page ?? this.page, res = (o.faceKey && this.fits.get(o.faceKey)) || this.main, base = res.style, odd0 = res === this.main ? this.odd : null, odd1 = odd0 && this.heirs(text, odd0), l0 = wider(layout(base.face, this.text), base.geom.wide), l1 = wider(layout(base.face, text), odd0 ? this.gaps(text, base, odd0, odd1!) : carry(base.geom.wide, this.text, text)); let restyled = this.restyled(o)
    const s: Style = { ...base, geom: { ...base.geom } }, g = s.geom; if (o.fill) s.fill = o.fill.map((v, c) => v) as RGB
    if (o.sizeMul && o.sizeMul !== 1) { g.size *= o.sizeMul; g.track *= o.sizeMul; g.gap *= o.sizeMul } if (o.trackAdd) g.track += o.trackAdd * g.size; if (o.blurAdd) g.sigma = Math.max(0, g.sigma + o.blurAdd)
    const a0 = advance(l0, base.geom); let a1 = advance(l1, g); if (o.fitWidth && a1 > a0 && a1 > 0) { const k = a0 / a1; g.sx *= k; g.track *= k; g.gap *= k; a1 = advance(l1, g); restyled = true }
    // Words slide along the line they are on, not along the edge of the picture.
    const al: Align = o.align ?? 'left', shift = (al === 'left' ? 0 : al === 'right' ? a0 - a1 : (a0 - a1) / 2) + (on.add ? o.dx ?? 0 : 0), dx = on.add ? 0 : o.dx ?? 0, dy = o.dy ?? 0
    const st = along(base.geom, shift); g.x = st.x + dx; g.y = st.y + dy; g.angle = st.a; if (shift) { g.size *= st.k; g.track *= st.k }
    const n0 = l0.units.length, n1 = l1.units.length, alike = (i: number, j: number) => l0.units[i] === l1.units[j] && l0.join[i] === l1.join[j], kept0 = new Set<number>(), kept1 = new Set<number>()
    if (!restyled && !dx && !dy && !on.add) {
      const x0 = (i: number) => place(l0, base.geom, i, odd0), x1 = (i: number) => place(l1, g, i, odd1) + shift
      for (let i = 0; i < Math.min(n0, n1) && alike(i, i) && Math.abs(x0(i) - x1(i)) < 0.12; i++) { kept0.add(i); kept1.add(i) }
      for (let i = 1; i <= Math.min(n0, n1); i++) { const p = n0 - i, q = n1 - i; if (kept0.has(p) || kept1.has(q) || !alike(p, q) || Math.abs(x0(p) - x1(q)) >= 0.12) break; kept0.add(p); kept1.add(q) }
    }
    // The area that can change.
    const a = this.rect, m = g.sigma * 4 + g.size * 0.3 + 4, pts: { x: number; y: number }[] = []; if (n1) for (let i = 0; i <= 8; i++) { const q = along(g, a1 * i / 8 + (i === 0 ? -m : i === 8 ? m : 0)); for (const v of [-g.size * 1.35 - m, g.size * 0.8 + m]) pts.push({ x: a.x + q.x - v * Math.sin(q.a), y: a.y + q.y + v * Math.cos(q.a) }) }
    const grid = this.page.jpegQ > 0 ? 16 : 1, X0 = Math.min(a.x, ...pts.map(p => p.x)), Y0 = Math.min(a.y, ...pts.map(p => p.y)), X1 = Math.max(a.x + a.w, ...pts.map(p => p.x)), Y1 = Math.max(a.y + a.h, ...pts.map(p => p.y)), r = clampRect({ x: Math.floor(X0 / grid) * grid, y: Math.floor(Y0 / grid) * grid, w: 0, h: 0 }, page); r.w = Math.min(page.w, Math.ceil(X1 / grid) * grid) - r.x; r.h = Math.min(page.h, Math.ceil(Y1 / grid) * grid) - r.y
    const inner = clampRect({ x: X0, y: Y0, w: X1 - X0, h: Y1 - Y0 }, page), T = this.around(inner, page), before = crop3(page, r), out = before.slice(), W = r.w, ox = a.x - r.x, oy = a.y - r.y, hole = new Uint8Array(r.w * r.h), ref = this.lit.ref
    const spot = (x: number, y: number) => { const X = x + r.x - T.r.x, Y = y + r.y - T.r.y; return X < 0 || Y < 0 || X >= T.r.w || Y >= T.r.h ? -1 : Y * T.r.w + X }
    // Words that run over the edge of a sign keep the light of the sign, whatever is behind them there.
    const bd = this.over?.edge ?? this.board, lamp = (x: number, y: number) => { if (this.over?.out?.(x + r.x, y + r.y)) return spot(x, y); if (!bd) return -1; const X = x + r.x, Y = y + r.y, u = Math.max(bd.x, Math.min(bd.x + bd.w - 1, X)), v = Math.max(bd.y, Math.min(bd.y + bd.h - 1, Y)); return u === X && v === Y ? -1 : spot(Math.floor(u) - r.x, Math.floor(v) - r.y) }
    const bg = this.main.style.geom, bc = Math.cos(bg.angle), bs = Math.sin(bg.angle), lean = this.lean(), owner = (x: number, y: number) => { const dx = x + 0.5 - bg.x, dy = y + 0.5 - bg.y, u = dx * bc + dy * bs, v = -dx * bs + dy * bc - (bg.bend ?? 0) * u * u, p = u / (1 + (bg.taper ?? 0) * u / 2) + v * lean; let i = 0; while (i < n0 - 1 && p >= this.cuts[i + 1]) i++; return i }
    // A letter that stays keeps its pixels, but nothing of its old neighbours.
    const gone = kept0.size && kept0.size < n0 ? this.ink(this.main.style, wider(layout(this.main.style.face, this.text), bg.wide), bg, a.w, a.h, i => !kept0.has(i), this.odd) : null
    if (!on.add) for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
      const i = y * a.w + x; if (!this.own[i]) continue
      if (kept0.size && kept0.has(owner(x, y)) && !(gone && Math.abs(gone[i]) > 0.012) && !this.rules.some(u => u.mask[i])) continue
      const X = x + ox, Y = y + oy, j = Y * W + X, t = spot(X, Y); if (t < 0 || this.over?.out?.(X + r.x, Y + r.y)) continue; hole[j] = 1; if (this.behind && lamp(X, Y) >= 0) { for (let c = 0; c < 3; c++) out[j * 3 + c] = this.behind[i * 3 + c]; continue } for (let c = 0; c < 3; c++) out[j * 3 + c] = T.lit.P[t * 3 + c] + T.G[t * 3 + c]
    }
    const s2: Style = { ...s, geom: { ...g, x: g.x + ox, y: g.y + oy } }
    const moved = !this.over?.edge && text === this.text && !restyled && al === 'left' && res === this.main && (on.add || ((!!dx || !!dy) && Number.isInteger(dx) && Number.isInteger(dy)))
    if (moved) { // only moved: the real ink comes along, and takes on the light of its new place
      const mx = Math.round(on.add ? st.x - base.geom.x : dx), my = Math.round(on.add ? st.y - base.geom.y : dy), D = this.ground, iv = base.fill.map((q, c) => q - ref[c]), ii = iv[0] * iv[0] + iv[1] * iv[1] + iv[2] * iv[2] + 1
      for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) { const i = y * a.w + x, X = x + ox + mx, Y = y + oy + my; if (!this.own[i] || X < 0 || Y < 0 || X >= W || Y >= r.h) continue; const t = spot(X, Y), j = (Y * W + X) * 3; if (t < 0) continue
        const b = lamp(X, Y); if (b >= 0 || T.busy[t]) { let d = 0; for (let c = 0; c < 3; c++) d += (D.lit.N[i * 3 + c] - ref[c]) * iv[c]; d = Math.max(0, Math.min(1, (d / ii - 0.08) / 0.84)); if (d) stain(out, j / 3, d, T.lit.P, b >= 0 ? b : t, s.fill, ref, -1); continue } // off the paper only the ink comes along, not the paper around it
        for (let c = 0; c < 3; c++) out[j + c] = D.I[i * 3 + c] * T.lit.P[t * 3 + c] / Math.max(4, D.lit.P[i * 3 + c]) }
    } else if (n1) {
      const lay = (only: (i: number) => boolean, at: (i: number) => boolean) => { const v = this.ink(s2, l1, s2.geom, W, r.h, only, odd1); for (let y = 0; y < r.h; y++) for (let x = 0; x < W; x++) { const j = y * W + x, q = v[j]; if (Math.abs(q) < 0.002 || !at(j)) continue; const t = spot(x, y); if (t < 0) continue; const b = lamp(x, y); if (b >= 0) { stain(out, j, q, T.lit.P, b, s.fill, ref, -1); continue } stain(out, j, this.fade ? q * this.dim(toLine(this.path, x + 0.5 - ox, y + 0.5 - oy).u) : q, T.lit.P, t, s.fill, ref, hole[j] || !T.busy[t] ? this.kn : -1) } }
      if (kept1.size < n1) lay(i => !kept1.has(i), i => !kept1.size || !hole[i])
      if (kept1.size) lay(() => true, i => !!hole[i])
    }
    if (n1 && !moved && !on.add) for (const { u } of this.rules) this.line(out, W, r.h, u, ox, oy, shift, a1 - a0, dx, dy, o.fill, spot, T, n1 ? this.ink(s2, l1, { ...s2.geom, sigma: 0.3, halo: 0 }, W, r.h, undefined, odd1) : null, g.size)
    if (page.jpegQ > 0) await jpegLook(out, before, r.w, r.h, page.jpegQ)
    const carets: number[] = []; for (let i = 0; i < n1; i++) carets.push(place(l1, g, i, odd1)); carets.push(a1)
    const z = o.sizeMul ?? 1, top = -Math.max(-l0.t, l1.em * 0.72) * base.geom.size / l0.em * z, bot = Math.max(l0.b, l1.em * 0.2) * base.geom.size / l0.em * z, Q = (u: number, v: number) => { const q = along(g, u); return { x: a.x + q.x - v * Math.sin(q.a), y: a.y + q.y + v * Math.cos(q.a) } }
    return { ...pack(before, out, r, page), box: [Q(0, top), Q(a1, top), Q(a1, bot), Q(0, bot)], carets, grow: shift - (on.add ? o.dx ?? 0 : 0) + a1 - a0 }
  }

  /** Draws an underline again on the curve of the page, as long as the new words. */
  private line(out: Float32Array, W: number, Z: number, u: Rule, ox: number, oy: number, shift: number, more: number, dx: number, dy: number, fill: RGB | undefined, spot: (x: number, y: number) => number, T: Ground, ink: Float32Array | null, size: number) {
    if (!u.rows.length) return; const p = this.path, k = this.k, y0 = u.rows[0].y, x0 = -u.before / k + shift, x1 = p.L + u.after / k + shift + more, col = fill ?? u.color, ref = this.lit.ref
    const top = (y0 - this.mid) / k, bot = (u.rows[u.rows.length - 1].y + 1 - this.mid) / k, row = (v: number) => { const y = v * k + this.mid - y0 - 0.5, i = Math.floor(y), f = y - i, at = (j: number) => u.rows[j]?.a ?? 0; return at(i) * (1 - f) + at(i + 1) * f }
    for (let y = 0; y < Z; y++) for (let x = 0; x < W; x++) {
      const t = toLine(p, x + 0.5 - ox - dx, y + 0.5 - oy - dy); if (t.v < top - 1 / k || t.v > bot + 1 / k || t.u < x0 - 1 || t.u > x1 + 1) continue
      let a = row(t.v) * Math.max(0, Math.min(1, t.u - x0 + 0.5, x1 - t.u + 0.5)); if (a < 0.004) continue
      if (u.skip && ink) { const g = Math.max(1, Math.round(size * 0.07)); let v = 0; for (let d = -g; d <= g; d++) for (let e = -g; e <= g; e++) { const X = x + d, Y = y + e; if (X >= 0 && Y >= 0 && X < W && Y < Z) v = Math.max(v, ink[Y * W + X]) } if (v > 0.25) a = 0 }
      const q = spot(x, y); if (a && q >= 0) stain(out, y * W + x, a, T.lit.P, q, col, ref, this.kn)
    }
  }
}

/** One pixel of ink on paper under the light that falls there. The grain stays, only weaker where the ink is. */
export function stain(out: Float32Array, j: number, a: number, P: Float32Array, t: number, fill: ArrayLike<number>, ref: ArrayLike<number>, kn: number) {
  const m = Math.max(0.35, Math.min(1.7, (P[t * 3] + P[t * 3 + 1] + P[t * 3 + 2]) / (ref[0] + ref[1] + ref[2]))) // light is about the same for all three colours; anything else is another surface
  const sure = Math.max(0, Math.min(1, (ref[0] + ref[1] + ref[2] - 90) / 240)) // on nearly black paper the colour of the light can't be told
  for (let c = 0; c < 3; c++) { const p = P[t * 3 + c], b = out[j * 3 + c], f = fill[c] * Math.max(m * (1 - 0.22 * sure), Math.min(m * (1 + 0.28 * sure), p / ref[c])); out[j * 3 + c] = kn < 0 ? b * (1 - a) + a * f : p + (f - p) * a + (b - p) * (1 - a + a * kn) }
}
