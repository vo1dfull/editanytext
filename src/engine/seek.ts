import type { Face, Geom, Quad, RGB } from './types'
import { core, floats, out } from './core'
import { type Layout, blur, coverage, inkOf, layout, loose, quick, soften, stamped, unitX } from './raster'
import { type Cand, type P, type Region, NOFX, aim, hold, refine, shrink, timeUp } from './fit'
import type { FontBook } from './fonts'

/** Finds the font of a straight, evenly lit line of a photo.
 *  Every font's letters are drawn once, small, and any words are put together from those, so looking through all fonts costs next to nothing. */
export interface Line { J: Float32Array; w: number; h: number; quad: Quad; ref: RGB; noise: number }
type Span = { a: number; b: number } // from and to, in px along the line
type Tick = (t: string) => Promise<void> | void
export interface Sought { cands: Cand[]; rest: Cand[]; lean: number; words: Span[] | null; part: [number, number] } // `part` is the stretch of letters that was compared

/** Ink that belongs to the lines above and below, or to something next to the words. Every blob goes with whoever has most of it. */
export function strangers(a: Float32Array, w: number, h: number, q: Quad): Uint8Array {
  const out = new Uint8Array(w * h), seen = new Uint8Array(w * h), H = q[3].y - q[0].y, e = H * 0.04, stack: number[] = [], top = q[0].y - e, bot = q[3].y + e, left = q[0].x - H * 0.06, right = q[1].x + H * 0.06
  for (let s = 0; s < w * h; s++) { if (seen[s] || a[s] < 0.3) continue; const blob: number[] = [s]; stack.push(s); seen[s] = 1; let all = 0, mine = 0
    while (stack.length) { const i = stack.pop()!, x = i % w, y = i / w | 0; all += a[i]; if (x + 0.5 >= left && x + 0.5 <= right && y + 0.5 >= top && y + 0.5 <= bot) mine += a[i]; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < w * h && !seen[j] && a[j] >= 0.3) { seen[j] = 1; stack.push(j); blob.push(j) } }
    if (mine < all * 0.5) for (const i of blob) out[i] = 1; else if (mine < all * 0.8) for (const i of blob) { const y = (i / w | 0) + 0.5, x = i % w + 0.5; if (y < top || y > bot || x < left || x > right) out[i] = 1 } }
  // The soft edge goes with its blob. What is far out is never ours.
  const o = out.slice(); for (let i = 0; i < w * h; i++) { const x = i % w, y = i / w | 0; if (y + 0.5 < q[0].y - H * 0.25 || y + 0.5 > q[3].y + H * 0.25) { o[i] = 1; continue } if (o[i] || a[i] >= 0.3 || !a[i]) continue; for (let r = 1; r < 3 && !o[i]; r++) if ((x >= r && out[i - r]) || (x < w - r && out[i + r]) || (i >= w * r && out[i - w * r]) || (i < w * (h - r) && out[i + w * r])) o[i] = 1 } return o
}
/** How much ink there is on every pixel, 0..1. */
export function inkMap(L: Line, all = false) {
  const { J, w, h, quad: q, ref } = L, n = w * h, D = new Float32Array(n), inside: number[] = []
  for (let i = 0; i < n; i++) D[i] = Math.hypot(J[i * 3] - ref[0], J[i * 3 + 1] - ref[1], J[i * 3 + 2] - ref[2])
  for (let y = Math.max(0, Math.floor(q[0].y)); y < Math.min(h, q[3].y); y++) for (let x = Math.max(0, Math.floor(q[0].x)); x < Math.min(w, q[1].x); x++) inside.push(y * w + x)
  const s = inside.map(i => D[i]).sort((a, b) => a - b), top = s[Math.floor(s.length * 0.96)] ?? 0; if (top < 6) return null
  const c = [0, 0, 0]; let k = 0; for (const i of inside) if (D[i] >= top * 0.85) { k++; for (let z = 0; z < 3; z++) c[z] += J[i * 3 + z] - ref[z] } if (!k) return null
  const v = c.map(z => z / k), vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2], a = new Float32Array(n), m = Math.max(2, L.noise * 1.2) / Math.sqrt(vv)
  for (let i = 0; i < n; i++) { const t = ((J[i * 3] - ref[0]) * v[0] + (J[i * 3 + 1] - ref[1]) * v[1] + (J[i * 3 + 2] - ref[2]) * v[2]) / vv; a[i] = t < m ? 0 : Math.min(1.15, t) } if (!all) strangers(a, w, h, q).forEach((s, i) => { if (s) a[i] = 0 }); return a
}

/** Where each word starts and ends. */
function wordSpans(a: Float32Array, L: Line, text: string, guides: Face[]): Span[] | null {
  const { w, h, quad: q } = L, H = q[3].y - q[0].y, y0 = Math.max(0, Math.floor(q[0].y - H * 0.05)), y1 = Math.min(h, Math.ceil(q[3].y + H * 0.05)), col = new Float32Array(w)
  for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) col[x] += Math.max(0, a[y * w + x] - 0.12)
  let x0 = 0, x1 = w - 1; const lo = Math.max(0, Math.floor(q[0].x - H * 0.25)), hi = Math.min(w - 1, Math.ceil(q[1].x + H * 0.25)), on = (x: number) => col[x] > 0.35
  for (x0 = lo; x0 < hi && !(on(x0) && on(x0 + 1)); x0++); for (x1 = hi; x1 > x0 && !(on(x1) && on(x1 - 1)); x1--); if (x1 - x0 < 3) return null
  const n = text.split(/ +/).length - 1; if (!n) return [{ a: x0, b: x1 + 1 }]
  const gaps: Span[] = []; for (let x = x0, s = -1; x <= x1; x++) { if (!on(x)) { if (s < 0) s = x } else if (s >= 0) { gaps.push({ a: s, b: x }); s = -1 } } if (gaps.length < n) return null
  // Hand every space one of the gaps, in order, so that each word gets about the room it needs. A fold or a lost letter looks like a gap too, but then the words don't fit.
  const m = gaps.length, words = text.split(/ +/); let best: Span[] | null = null, bc = 1e9
  for (const guide of guides) {
    const l = layout(guide, text), em = words.map(t => { const o = inkOf(guide, t); return Math.max(60, o.r - o.l) }), mids: number[] = []; { let z = 0; for (const t of words) { const n = Array.from(t).length; mids.push(z + n / 2); z += n + 1 } }
    let K = em.map(() => (x1 + 1 - x0) / (l.r - l.l)), pick: number[] = [], total = 1e9
    for (let pass = 0; pass < 2; pass++) {
      const fit = (i: number, a: number, b: number) => { const e = em[i] * K[i], d = (b - a - e) / (e * (pass ? 0.06 : 0.1) + H * 0.12); return Math.min(12, d * d) }, open = (j: number) => -Math.min(0.6, (gaps[j].b - gaps[j].a) / H) * 8
      let C = new Float64Array(m).fill(1e9); const from: Int32Array[] = []; for (let j = 0; j < m; j++) C[j] = fit(0, x0, gaps[j].a) + open(j)
      for (let i = 1; i < n; i++) { const N = new Float64Array(m).fill(1e9), f = new Int32Array(m).fill(-1); for (let j = i; j < m; j++) { const reach = em[i] * K[i] * 2.5 + H * 2; for (let t = j - 1; t >= i - 1; t--) { if (gaps[j].a - gaps[t].b > reach && f[j] >= 0) break; const v = C[t] + fit(i, gaps[t].b, gaps[j].a); if (v < N[j]) { N[j] = v; f[j] = t } } N[j] += open(j) } from.push(f); C = N }
      let j = -1; total = 1e9; for (let t = n - 1; t < m; t++) { const v = C[t] + fit(n, gaps[t].b, x1 + 1); if (v < total) { total = v; j = t } } if (j < 0) break
      pick = [j]; for (let i = n - 2; i >= 0; i--) pick.unshift(j = from[i][j]); if (pass || n < 3) break
      // Letters may get smaller along the way. See what the first try says about that.
      const r = em.map((e, i) => ((i < n ? gaps[pick[i]].a : x1 + 1) - (i ? gaps[pick[i - 1]].b : x0)) / e), md = r.slice().sort((a, b) => a - b)[r.length >> 1]; let sw = 0, sx = 0, sy = 0, xx = 0, xy = 0; r.forEach((v, i) => { if (Math.abs(Math.log(v / md)) > 0.35) return; const q = em[i], x = mids[i]; sw += q; sx += q * x; sy += q * v; xx += q * x * x; xy += q * x * v })
      const det = sw * xx - sx * sx, b = det > 1e-6 * sw * xx ? (sw * xy - sx * sy) / det : 0, a = (sy - b * sx) / (sw || 1); K = mids.map(x => Math.max(md * 0.7, Math.min(md * 1.4, a + b * x)))
    }
    if (total < bc && pick.length === n) { bc = total; best = pick.map(j => gaps[j]) }
  }
  if (!best) return null; const o: Span[] = []; let s = x0; for (const g of best) { o.push({ a: s, b: g.a }); s = g.b } o.push({ a: s, b: x1 + 1 }); return o
}

/** A stretch of whole words with enough different letters to tell fonts apart. */
function telling(words: string[]): [number, number] {
  let best: [number, number] = [0, words.length], bs = -1; const len = (i: number, j: number) => words.slice(i, j).join('').length; if (len(0, words.length) <= 16) return best
  if (words.some(w => !w)) return best
  for (let i = 0; i < words.length; i++) for (let j = i + 1; j <= words.length; j++) { const n = len(i, j); if (n < 9) continue; const s = new Set(words.slice(i, j).join('')).size - Math.max(0, n - 13) * 0.9; if (s > bs) { bs = s; best = [i, j] } if (n > 18) break } return best
}

/** Lays the whole line so that every word starts and ends where it does in the picture. Letters may get smaller along the way, as they do when the page leans back,
 *  and a gap that is clearly unlike the others keeps its own width. `at` is where along the line the size was measured. */
export function spaced(c: Cand, text: string, words: Span[], at: number): Cand {
  const l = layout(c.face, text), g: Geom = { ...c.g, wide: undefined }, k = g.size * g.sx / l.em, us = l.units, runs: { i: number; j: number; a: number; b: number; p: number; q: number }[] = [], ink = (s: string) => inkOf(c.face, s), place = (i: number) => l.pos[i] * k + g.track * i + g.gap * l.spaces[i]; let i = 0
  while (i < us.length && runs.length < words.length) { let j = i; while (j < us.length && us[j] !== ' ') j++; if (j > i) { const w = words[runs.length], p = place(i) + ink(us[i]).l * k, q = place(j - 1) + ink(us[j - 1]).r * k; runs.push({ i, j: j - 1, p, q, a: w.a - p, b: w.b - q }) } i = j + 1 } if (runs.length !== words.length || us.length < 2) return c
  const L = runs[runs.length - 1].q, S = g.size, prior = [1e-6, 0.36 / 0.03 ** 2, 0.36 / (0.05 / L) ** 2, 0.36 / (0.012 * S) ** 2, runs.length > 1 ? 0.36 / (0.05 * S) ** 2 : 1e9], odd = new Set<number>()
  const solve = () => { // start, size, how fast it shrinks, room between letters, room between words, then one for every odd gap. Blur widens every word by the same bit at both ends, so it cancels out.
    const odds = [...odd], n = 5 + odds.length, A = Array.from({ length: n }, (_, p) => Array.from({ length: n }, (_, q) => p === q ? prior[p] ?? 1e-6 : 0)), b = new Array(n).fill(0), row = (v: number[], y: number, w: number) => { for (let p = 0; p < n; p++) { b[p] += w * v[p] * y; for (let q = 0; q < n; q++) A[p][q] += w * v[p] * v[q] } }
    runs.forEach((r, w) => { for (const [y, p, u] of [[r.a, r.p, r.i], [r.b, r.q, r.j]]) row([1, p, p * p / 2, u, l.spaces[r.i], ...odds.map(o => w > o ? 1 : 0)], y, 1) }); row([0, 1, at, 0, 0, ...odds.map(() => 0)], 0, 0.36 / 0.008 ** 2)
    for (let p = 0; p < n; p++) for (let q = 0; q < n; q++) if (q !== p) { const f = A[q][p] / A[p][p]; for (let z = 0; z < n; z++) A[q][z] -= f * A[p][z]; b[q] -= f * b[p] }
    return b.map((q, p) => q / A[p][p])
  }
  let v = solve(); const lim = S * 0.2
  for (let t = 0; t < 4 && runs.length > 2 && odd.size < runs.length - 2; t++) { // how far each gap is from what the others say
    let best = -1, bd = lim; for (let w = 0; w + 1 < runs.length; w++) if (!odd.has(w)) { odd.add(w); const u = solve(), d = Math.abs(u[u.length - 1]); odd.delete(w); if (d > bd) { bd = d; best = w } } if (best < 0) break; odd.add(best); v = solve()
  }
  if (v.some(q => !isFinite(q)) || Math.abs(v[3]) > S || Math.abs(v[1]) > 0.3) return c
  const wide: number[] = []; [...odd].forEach((w, n) => { const s = l.spaces[runs[w + 1].i] - 1; while (wide.length <= s) wide.push(0); wide[s] = v[5 + n] / S / g.sx })
  return { ...c, g: { ...g, x: v[0], size: S * (1 + v[1]), taper: v[2] / (1 + v[1]) ** 2, track: g.track + v[3], gap: g.gap + v[4], ...(wide.length ? { wide } : {}) } }
}

/** An italic font stood upright by hand, or the other way round, is only worth it when nothing else fits. */
export const slanted = (c: Cand, lean = 0) => 1 + Math.max(0, (c.face.italic ? (lean - c.g.skew) * 2 : Math.abs(c.g.skew - lean)) - 0.06)
/** How well the letters fit when each may slide a little. 1 is perfect. */
function swayed(k: number, face: Face, l: Layout, g: Geom, tn: number, rx: number, ry: number): number {
  const s = g.size * g.sx / 1000, e: number[] = []; let last = -1e9
  l.units.forEach((u, i) => { if (u === ' ') return; const m = inkOf(face, u), x = g.x + unitX(l, g, i), a = x + m.l * s, b = x + m.r * s, q = e.length; const from = q ? Math.max((last + a) / 2, e[q - 2] + 1) : a - 4; if (q) e[q - 1] = from; e.push(from, b + 4); last = b })
  if (!e.length || e.length > 260) return 0; floats(1, Float32Array.from(e, Math.round)); core.sway(k, e.length / 2, rx, ry, 0.03); const o = out(2); return o[0] / Math.sqrt(o[1] * tn + 1e-6)
}

export const USUAL = ['Arial', 'Calibri', 'Times New Roman', 'Roboto', 'Open Sans', 'Montserrat', 'Segoe UI', 'Cambria', 'Georgia', 'Verdana', 'Lato', 'Poppins', 'Inter', 'Oswald', 'Roboto Condensed', 'Arimo', 'Carlito', 'Tinos', 'Courier New', 'Comic Sans MS', 'Source Sans 3', 'Noto Sans', 'Impact', 'Bebas Neue', 'Garamond', 'EB Garamond', 'Trebuchet MS', 'Tahoma']
export async function seek(L: Line, text: string, book: FontBook, o: { only?: Face; prefer?: Face[]; until?: number; tick?: Tick; tell?: (p: number, s: string) => void } = {}): Promise<Sought | null> {
  const a = inkMap(L); if (!a) return null
  const faces = o.only ? [o.only] : book.bases(false), guide = o.only ?? faces.find(f => f.key === 'lib:arimo:400') ?? faces[0], whole = wordSpans(a, L, text, o.only ? [guide] : [guide, faces.find(f => f.key === 'lib:tinos:400') ?? guide]), names = text.split(' '), like = new Map<string, number>()
  // Slow machines get the best of what was tried so far.
  const late = () => timeUp() || performance.now() > (o.until ?? Infinity); let last = performance.now(); const pause = async (p: number, s: string) => { if (performance.now() - last > 18) { o.tell?.(p, s); await o.tick?.(s); last = performance.now() } }
  // Look at a telling part of the line first.
  const [wi, wj] = whole ? telling(names) : [0, names.length], part = names.slice(wi, wj).join(' '), H = L.quad[3].y - L.quad[0].y, z = Math.min(1, 25 / H), xa = whole ? whole[wi].a : Math.max(0, L.quad[0].x), xb = whole ? whole[wj - 1].b : L.quad[1].x
  const X0 = Math.max(0, Math.floor(xa - H * 0.3)), X1 = Math.min(L.w, Math.ceil(xb + H * 0.3)), Y0 = Math.max(0, Math.floor(L.quad[0].y - H * 0.3)), Y1 = Math.min(L.h, Math.ceil(L.quad[3].y + H * 0.3)), cw = X1 - X0, ch = Y1 - Y0; if (cw < 4 || ch < 4) return null
  const cut = new Float32Array(cw * ch); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const X = x + X0; cut[y * cw + x] = X < xa - 1.5 || X > xb + 1.5 ? 0 : a[(y + Y0) * L.w + X] }
  const w = Math.max(6, Math.round(cw * z)), h = Math.max(6, Math.round(ch * z)), m = z < 1 ? shrink(cut, cw, ch, w, h, 1) : cut, kx = w / cw, ky = h / ch, roi = Int32Array.from({ length: w * h }, (_, i) => i), zero = new Float32Array(w * h)
  const Q: Region = { w, h, I: zero, B: zero, roi, angle: 0, height: H * z, textured: false, noise: 0, mono: true, draft: true }, M: Region = { ...Q, I: Float32Array.from(m, v => v * 140) }, soft = 0.9, t = blur(m.slice(), w, h, soft * 0.6)
  let tn = 0, mn = 0; for (const v of t) tn += v * v; for (const v of m) mn += v * v; let bx0 = w, bx1 = 0, by0 = h, by1 = 0
  { const r = new Float32Array(h), c = new Float32Array(w); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = m[y * w + x]; r[y] = Math.max(r[y], v); c[x] = Math.max(c[x], v) } for (let y = 0; y < h; y++) if (r[y] > 0.42) { by0 = Math.min(by0, y); by1 = Math.max(by1, y + 1) } for (let x = 0; x < w; x++) if (c[x] > 0.42) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x + 1) } }
  if (bx1 - bx0 < 2 || by1 - by0 < 2) return null
  let my = 0, mt = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { mt += m[y * w + x]; my += m[y * w + x] * (y + 0.5) } my /= mt || 1
  const bw = bx1 - bx0, bh = by1 - by0, n = Array.from(part).length, tier = (f: Face) => f.tier === 2 ? 0.012 : f.tier === 1 ? 0.004 : 0
  // Uprights that lean, because the camera looked at the page from the side. A strong lean to the right is an italic instead.
  let lean = 0; { const at = (k: number) => { const c = new Float32Array(w + 2); for (let y = by0; y < by1; y++) for (let x = 0; x < w; x++) { const v = m[y * w + x]; if (v < 0.05) continue; const f = x + (k ? k * (y - (by0 + by1) / 2) : 0.211), i = Math.floor(f), r = f - i; if (i >= 0 && i < w) { c[i] += v * (1 - r); c[i + 1] += v * r } } let e = 0; for (let x = 2; x < w; x++) e += (c[x] - c[x - 2]) ** 2; return e }
    let e0 = at(0), best = e0; for (let k = -0.3; k <= 0.361; k += 0.02) { const e = at(Math.abs(k) < 0.01 ? 0 : k); if (e > best) { best = e; lean = k } } if (best < e0 * 1.05 || lean > 0.13 || Math.abs(lean) < 0.03) lean = 0 }
  type Hit = { c: Cand; s: number; slim?: boolean } // `slim` when all letters are narrower or wider than drawn, as seen from the side
  // Where the letters start and end once the lean is taken out, measured at the bottom of the box.
  const boxes = new Map<number, [number, number]>([[0, [bx0, bx1]]]), box = (k: number) => { let b = boxes.get(k); if (b) return b; const c = new Float32Array(w), pad = Math.ceil(Math.abs(k) * bh) + 2, C = new Float32Array(w + pad * 2 + 2); for (let y = by0; y < by1; y++) { for (let x = 0; x < w; x++) c[x] = m[y * w + x]; const o = k * (y + 0.5 - by1), i = Math.floor(o), r = o - i; for (let x = -1; x < w; x++) { const v = (x < 0 ? 0 : c[x]) * (1 - r) + (x + 1 < w ? c[x + 1] : 0) * r, q = x + i + 1 + pad; if (q >= 0 && q < C.length && v > C[q]) C[q] = v } } let p = C.length, q = 0; C.forEach((v, i) => { if (v > 0.42) { p = Math.min(p, i); q = i + 1 } }); b = q - p < 2 ? [bx0, bx1] : [p - pad, q - pad]; boxes.set(k, b); return b }
  const look = (f: Face, skew = lean, odd = false): Hit | null => {
    const [bx0, bx1] = box(skew), bw = bx1 - bx0
    const l = loose(f, part), fw = l.r - l.l, fh = l.b - l.t; if (!(fw > 0 && fh > 0)) return null; let best: Hit | null = null
    const byH = bh / fh * 1000, byW = bw / fw * 1000, r = byW / byH; if (r > 2.6 || r < 0.45) return null
    // The same width can come from wider letters or from more room between them. Try both when they differ.
    // A crease or a speck can fool the height, so the width alone gets a say too.
    for (const how of Math.abs(Math.log(r)) < 0.05 || n < 3 ? [0] : odd ? [2] : [0, 1]) {
      const size = how === 2 ? byW : byH, sx = how ? 1 : r, track = how === 1 ? (bw - fw * size / 1000) / (n - 1) : 0, g: Geom = { x: bx0 - l.l * size * sx / 1000, y: how === 2 ? my - (l.t + l.b) / 2 * size / 1000 : by0 - l.t * size / 1000, angle: 0, size, sx, skew, track, gap: 0, sigma: 0.6, gamma: 1, fat: 0 }; if (skew) g.x += skew * (by1 - g.y)
      if (size > H * z * 2.2 || size < 5) continue; hold(Q); const k = stamped(f, l, g, w, h); if (k === null) continue; aim(t, Q); const s = swayed(soften(k, 1, soft), f, l, g, tn, 3, how === 2 ? 4 : 1) - 0.1 * Math.abs(Math.log(r)) * (how ? 0.35 : 1) - tier(f)
      if (!best || s > best.s) { const o = out(2 + 2 * l.units.length), c = l.units.filter(u => u !== ' ').length, d: number[] = []; for (let i = 0; i < c; i++) d.push(o[3 + i * 2]); g.y += d.sort((a, b) => a - b)[c >> 1] ?? 0; best = { c: { face: f, g, fx: NOFX, E: Infinity }, s, slim: !how && Math.abs(r - 1) > 0.05 } }
    } return best
  }
  const shots = new Map<Face, Hit>(), see = async (fs: Iterable<Face>, p0: number, p1: number, total: number) => { let i = 0; for (const f of fs) { i++; if (shots.has(f)) continue; if (late() && shots.size > 12) break; const s = look(f); if (s) shots.set(f, s); await pause(p0 + (p1 - p0) * Math.min(1, i / total), 'look') } }
  const ranked = () => [...shots.values()].sort((p, q) => q.s - p.s)
  if (o.only) await see(faces, 0, 0.5, 1)
  else {
    const by = new Map<string, Face[]>(); for (const f of faces) { const k = f.family + (f.italic ? '/i' : ''); by.set(k, [...(by.get(k) ?? []), f]) }
    // What most of the world is printed in comes first, in case there is no time for the rest.
    const usual = (fs: Face[]) => { const i = USUAL.indexOf(fs[0].label); return i < 0 ? 99 : i }
    const lead = new Set<Face>((o.prefer ?? []).filter(f => !f.map)); for (const fs of [...by.values()].sort((p, q) => usual(p) - usual(q))) for (const v of [400, 700]) lead.add(fs.reduce((p, q) => Math.abs(q.weight - v) < Math.abs(p.weight - v) ? q : p)); await see(lead, 0, 0.42, lead.size)
    const fam = new Set<string>(); for (const s of ranked()) { fam.add(s.c.face.family); if (fam.size >= 16) break } await see(faces.filter(f => fam.has(f.family)), 0.42, 0.5, 80)
  }
  // Nothing fits really well, so maybe the height is not to be trusted.
  if (!o.only && ranked()[0]?.s < 0.965) { let i = 0; for (const [f, s] of [...shots]) { if (late()) break; const t = look(f, lean, true); if (t && t.s > s.s) shots.set(f, t); await pause(0.5, 'look'); i++ } }
  let top = ranked(); if (!top.length) return null
  // Fonts without a slanted cut can be slanted by hand.
  if ((o.only && !o.only.italic) || (top[0].s < 0.86 && !late())) { const sk = top.filter(t => !t.c.face.italic).slice(0, 14).map(t => look(t.c.face, 0.2)).filter(t => !!t) as Hit[]; top = top.concat(sk).sort((p, q) => q.s - p.s) }
  // Then line the likely ones up properly.
  const start = ({ c, slim }: Hit): Cand => { const g = { ...c.g }; if (!slim && Math.abs(g.sx - 1) < 0.35 && n > 1) { const l = loose(c.face, part), tot = (l.r - l.l) * g.size / 1000; g.track += tot * (g.sx - 1) / (n - 1); g.x += l.l * g.size * (g.sx - 1) / 1000; g.sx = 1 } return { ...c, g } }
  const ps: P[] = n > 1 ? ['x', 'y', 'size', 'track', 'sx', 'sigma', 'fat', 'skew'] : ['x', 'y', 'size', 'sx', 'sigma', 'fat', 'skew'], give = { sx: [1, 0.12] as [number, number], skew: [lean, 0.06] as [number, number], fat: [0, 0.014] as [number, number], sigma: [0.9, 0.9] as [number, number] }, rate = (c: Cand) => { const l = quick.on ? loose(c.face, part) : layout(c.face, part), g = c.g; hold(M); aim(m, Q); const s = Math.max(0, swayed(soften(coverage(c.face, l, g, w, h, { draft: true }), 1, g.sigma, g.halo), c.face, l, g, mn, 2, 1)); const e = 1.012 - s * s; like.set(c.face.key, Math.min(e, like.get(c.face.key) ?? 9)); c.like = e; return c }, cost = (c: Cand) => c.E * (c.like ?? 1) * slanted(c, lean) * (1 + 3 * tier(c.face)) * (1 + 5 * Math.max(0, Math.abs(c.g.fat ?? 0) - 0.008)), sort = (cs: Cand[]) => cs.sort((p, q) => cost(p) - cost(q))
  const rough = ps.filter(p => p !== 'fat'), go = async (cs: Cand[], it: number, p0: number, p1: number, fast = false) => { const r: Cand[] = []; for (const c of cs) { if (late() && r.length) break; quick.on = fast; try { r.push(rate(refine(M, part, c, fast ? rough : ps, it, give))) } finally { quick.on = false } await pause(p0 + (p1 - p0) * r.length / cs.length, 'fonts') } return sort(r) }
  let r = await go(top.filter((t, i) => i < 7 || t.s > top[0].s - 0.032).slice(0, o.only ? 3 : 28).map(start), 2, 0.5, 0.72, !o.only)
  if (!o.only && !late()) { const fam = new Set(r.slice(0, 7).map(c => c.face.family)), sib = [...fam].flatMap(f => book.family(r.find(c => c.face.family === f)!.face)).filter(f => !shots.has(f)); if (sib.length) { await Promise.all(sib.map(f => book.ensure(f).catch(() => {}))); const s = sib.map(f => late() ? null : look(f)).filter(t => !!t) as Hit[]; r = sort(r.concat(await go(s.sort((p, q) => q.s - p.s).slice(0, 10).map(start), 2, 0.72, 0.76, true))) } }
  const wider1 = r.slice()
  { const first = new Set(top.slice(0, 5).map(t => t.c.face)), lim = cost(r[0]) * 2; r = r.filter((c, i) => i < 5 || cost(c) < lim || first.has(c.face)) }
  r = await go(r.slice(0, o.only ? 2 : 14), 4, 0.76, 0.95)
  const back = (c: Cand): Cand => ({ ...c, g: { ...c.g, x: c.g.x / kx + X0, y: c.g.y / ky + Y0, size: c.g.size / ky, track: c.g.track / kx, gap: c.g.gap / kx, sigma: c.g.sigma / ky } }), seen = new Set<string>()
  let cands = r.filter((c, i) => i < 2 || cost(c) < cost(r[0]) * 2).filter(c => !seen.has(c.face.key) && seen.add(c.face.key)).slice(0, 8).map(back)
  const mid = whole ? (xa + xb) / 2 - whole[0].a : 0
  if (part !== text && whole) cands = cands.map(c => spaced(c, text, whole, mid)); else if (whole && whole.length > 1) cands = cands.map(c => { const s = spaced(c, text, whole, mid); return s.g.wide || Math.abs(s.g.track - c.g.track) < c.g.size * 0.08 ? s : c })
  const from = wi ? names.slice(0, wi).join(' ').length + 1 : 0; const got = new Set(cands.map(c => c.face)), fams = new Map<string, number>(); for (const c of cands) fams.set(c.face.label, (fams.get(c.face.label) ?? 0) + 1)
  // Others worth showing: the next best, but not ten weights of one family.
  const rest: Cand[] = []; for (const c of [...r, ...wider1]) { const n = fams.get(c.face.label) ?? 0; if (got.has(c.face) || n >= 2 || rest.length >= 12) continue; got.add(c.face); fams.set(c.face.label, n + 1); const b = back(c); rest.push(part !== text && whole ? spaced(b, text, whole, mid) : b) }
  return { cands, rest, lean, words: whole, part: [from, from + part.length] }
}
