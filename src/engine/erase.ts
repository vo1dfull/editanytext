import type { Patch, Quad } from './types'
import { dilate, harmonicFill, patchFill } from './inpaint'
import { light } from './photo'
import { type Page, type Rect, clampRect, crop3, pack } from './session'

/** Takes things out of a picture. Words on plain paper are lifted off letter by letter. Everything else is painted in by a small neural net (LaMa), which only ever sees a square of 512 px. */

export const NET = 512
/** A square for the net to paint in: colours 0 to 1, one plane after the other, and 1 where something has to go. */
export interface Ask { ask: number; image: Float32Array; mask: Float32Array }
interface Job { page: Page; r: Rect; before: Float32Array; I: Float32Array; hole: Uint8Array; todo: Rect[]; words: Quad[]; cut?: Uint8Array; sq?: Rect; m?: Uint8Array; hid?: Float32Array; f?: Float32Array }

const jobs = new Map<number, Job>(); let count = 0
let seed = 9; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }, gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.7

export function erase(page: Page, mask: Uint8Array, mr: Rect, words: Quad[] = []): Patch | Ask {
  let ax = mr.w, ay = mr.h, bx = 0, by = 0; for (let i = 0; i < mask.length; i++) if (mask[i]) { const x = i % mr.w, y = (i / mr.w) | 0; if (x < ax) ax = x; if (x > bx) bx = x; if (y < ay) ay = y; if (y > by) by = y }
  const S = Math.max(4, Math.min(bx - ax, by - ay) + 1), pad = Math.max(24, Math.round(Math.min(S * 1.1, 260))), r = clampRect({ x: mr.x - pad, y: mr.y - pad, w: mr.w + 2 * pad, h: mr.h + 2 * pad }, page), I = crop3(page, r), m = new Uint8Array(r.w * r.h)
  for (let y = 0; y < mr.h; y++) for (let x = 0; x < mr.w; x++) if (mask[y * mr.w + x]) { const X = x + mr.x - r.x, Y = y + mr.y - r.y; if (X >= 0 && Y >= 0 && X < r.w && Y < r.h) m[Y * r.w + X] = 1 }
  const safe = kept(words, m, r), on = onPaper(I, m, r.w, r.h, S, safe); const hole = on?.hole ?? grown(I, m, r.w, r.h, S, safe)
  const own = on?.pairs.length ? I.slice() : I
  if (on) for (const [i, q, up, from, off] of on.pairs) { const { z, W } = on, x = i % W, y = (i / W) | 0, X = from % W, Y = (from / W) | 0, go = Math.round(off * z); for (let d = -(up + 1) * z; d < (up + 2) * z; d++) for (let e = 0; e < z; e++) { const [a, b, A, B] = q === 1 ? [X * z + d + go, y * z + e, X * z + d, Y * z + e] : [x * z + e, Y * z + d + go, X * z + e, Y * z + d]; if (a < 0 || b < 0 || a >= r.w || b >= r.h || A < 0 || B < 0 || A >= r.w || B >= r.h) continue; const g = b * r.w + a, s = B * r.w + A; hole[g] = 0; for (let c = 0; c < 3; c++) I[g * 3 + c] = own[s * 3 + c] } }
  if (on ? on.plain : even(I, hole, r.w, r.h)) {
    // Ink that stays must not run into the paper next to it.
    let u = hole; if (on) { u = hole.slice(); for (let i = 0; i < u.length; i++) if (on.not[i]) u[i] = 1 }
    const f = harmonicFill(I, u, r.w, r.h), o = I.slice(); for (let i = 0; i < hole.length; i++) if (hole[i]) for (let c = 0; c < 3; c++) o[i * 3 + c] = f[i * 3 + c]
    speckle(o, I, hole, r.w, r.h); return pack(own, o, r, page)
  }
  const id = ++count; jobs.set(id, { page, r, before: own, I: I.slice(), hole, words, cut: on?.cut, todo: pieces(hole, r.w, r.h) }); return next(id)
}
/** What the net painted. Without it (null) the old way has to do: texture copied from around the hole. */
export function painted(id: number, out: Float32Array | null): Patch | Ask {
  const j = jobs.get(id); if (!j) throw new Error('Nothing to paint'); const { r } = j
  if (!out) { jobs.delete(id); return pack(j.before, copied(j.I, j.hole, r.w, r.h, j.words.map(q => q.map(p => ({ x: p.x - r.x, y: p.y - r.y })) as Quad)), r, j.page) }
  settle(j, out); return next(id)
}
export const forget = (id: number) => { jobs.delete(id) }

/** Letters on paper: which ink goes, all the way to its edges, and is the paper so even that it can simply be drawn on? */
function onPaper(I: Float32Array, m: Uint8Array, w: number, h: number, S: number, safe: Uint8Array | null) {
  // Big areas are looked at small.
  const z = Math.max(1, Math.ceil(Math.sqrt(w * h / 420000))), { s, k, W, H } = lower(I, m, w, h, z), n = W * H
  const T = Math.max(10, S / z), l = light(s, W, H, Math.min(T, 160), k), ink = l.ink, soft = dilate(ink, W, H, Math.max(1, Math.round(T * 0.02))) as Uint8Array
  // Paper has to show between the letters, under the brush as well as around it, and it has to look like paper.
  let out = 0, outInk = 0, inn = 0, innInk = 0, e = 0, c = 0; const ring = dilate(k, W, H, Math.round(T * 0.45))
  for (let i = 0; i < n; i++) if (ring[i]) { if (k[i]) { inn++; innInk += soft[i] } else { out++; outInk += soft[i] } if (!soft[i]) { c++; for (let q = 0; q < 3; q++) e += (l.N[i * 3 + q] - l.ref[q]) ** 2 } }
  const noise = Math.sqrt(e / Math.max(1, c) / 3); if (!inn || innInk / inn > 0.62 || (out && outInk / out > 0.45) || noise > 9) return null
  // One piece of ink at a time. Letters the brush covers mostly go as a whole, letters it only brushed against stay.
  // Ruled lines and frames under the words are pulled apart from them first, so the words can go and the line stays.
  let bx0 = W, by0 = H, bx1 = 0, by1 = 0; for (let i = 0; i < n; i++) if (k[i]) { const x = i % W, y = (i / W) | 0; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y }
  const { rule, crossed } = lines(ink, W, H, T, [bx0, bx1, by0, by1])
  let ruled = false; for (let i = 0; i < n; i++) if (rule[i]) { ink[i] = 0; if (k[i]) ruled = true }
  // Ink of the words that stay ends where their box begins, even when a long tail from the line above runs into them.
  const other = new Uint8Array(n); if (safe) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!k[i] && safe[Math.min(h - 1, y * z) * w + Math.min(w - 1, x * z)]) other[i] = 1 }
  const on = new Uint8Array(n), seen = new Uint8Array(n), st: number[] = [], rest = new Uint8Array(n); let through = false
  for (let i0 = 0; i0 < n; i0++) {
    if (!ink[i0] || seen[i0] || !k[i0]) continue; const px: number[] = []; let ins = 0, x0 = W, y0 = H, x1 = 0, y1 = 0; st.push(i0); seen[i0] = 1
    while (st.length) { const i = st.pop()!, x = i % W, y = (i / W) | 0; px.push(i); ins += k[i]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const j = Y * W + X; if (ink[j] && !seen[j] && !other[j]) { seen[j] = 1; st.push(j) } } }
    const far = Math.max(bx0 - x0, x1 - bx1, by0 - y0, y1 - by1), part = ins / px.length
    if (px.length < T * T * 0.004) { for (const i of px) on[i] = 1 } else if (far < T * 0.4) { if (part > 0.28) for (const i of px) on[i] = 1 }
    else { for (const i of px) if (k[i]) on[i] = 1; else rest[i] = 1; through = true } // a line or a frame that goes on past the brush
  }
  // Nothing but a line under the brush? Then the line is what has to go.
  if (ruled) { let c = 0; for (let i = 0; i < n; i++) c += on[i]; if (c < T * T * 0.02) for (let i = 0; i < n; i++) if (rule[i] && k[i]) on[i] = 1 }
  // Around the letters there is always a little blur, and JPEG leaves crumbs. Faint ones count when they are close to the letters.
  const near = dilate(on, W, H, Math.max(2, Math.round(T * 0.07))), stay = new Uint8Array(n); for (let i = 0; i < n; i++) if ((ink[i] || rule[i]) && !on[i]) stay[i] = 1
  const keep = dilate(stay, W, H, 1), halo = dilate(on, W, H, Math.max(z > 1 ? 1 : 2, Math.round(T * 0.03))); for (let i = 0; i < n; i++) { const d = Math.abs(l.N[i * 3] - l.ref[0]) + Math.abs(l.N[i * 3 + 1] - l.ref[1]) + Math.abs(l.N[i * 3 + 2] - l.ref[2]); if ((halo[i] || (near[i] && d > Math.max(4, noise * 2.5))) && !keep[i] || (keep[i] && on[i])) on[i] = 1 }
  const g = dilate(on, W, H, 1) as Uint8Array; for (let i = 0; i < n; i++) if (stay[i]) g[i] = 0
  let hole = g; if (z > 1) { hole = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) hole[y * w + x] = g[((y / z) | 0) * W + ((x / z) | 0)] }
  // Where a word crossed a line, the line is mended with a clean bit of itself.
  const mend: number[] = []; for (const [i, q, up] of crossed) { let near = false; for (let d = -up - 2; d <= up + 2 && !near; d++) { const v = i + d * q; if (v >= 0 && v < n && on[v]) near = true } if (near) mend.push(i) }
  const fix = new Set(mend), pairs = crossed.filter(c => fix.has(c[0]))
  let not = dilate(stay, W, H, 2) as Uint8Array; if (z > 1) { const a = not; not = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) not[y * w + x] = a[((y / z) | 0) * W + ((x / z) | 0)] }
  let cut = rest; if (z > 1) { cut = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cut[y * w + x] = rest[((y / z) | 0) * W + ((x / z) | 0)] }
  return { hole, not, cut, z, W, pairs, plain: !through && noise < 6.5 }
}

/** Straight lines through the ink, nearly level or nearly upright. `crossed` lists where something thicker sits on one of them: place, step across, half its thickness, and the nearest clean place on the same line. */
function lines(ink: Uint8Array, W: number, H: number, T: number, [bx0, bx1, by0, by1]: number[]) {
  const n = W * H, rule = new Uint8Array(n), crossed: [number, number, number, number, number][] = [], thin = Math.max(3, T * 0.13), least = T * 1.15
  for (const [A, B, da, db, lo, hi] of [[W, H, 1, W, bx0, bx1], [H, W, W, 1, by0, by1]]) {
    const th = new Uint16Array(n); for (let a = 0; a < A; a++) for (let b = 0; b < B;) { if (!ink[b * db + a * da]) { b++; continue } let c = 0; while (b + c < B && ink[(b + c) * db + a * da]) c++; for (let q = b; q < b + c; q++) th[q * db + a * da] = c; b += c }
    const found: { s: number; b: number; from: number; to: number; len: number }[] = []
    for (let s = -0.14; s <= 0.1401; s += 0.01) for (let b = Math.floor(Math.min(0, -s * A)); b < B + Math.max(0, -s * A); b++) {
      let from = -1, last = -9, slim = 0; const end = () => { const len = last - from + 1; if (from >= 0 && len >= least && slim > len * 0.4 && (from < lo - T * 0.15 || last > hi + T * 0.15 || len > T * 3)) found.push({ s, b, from, to: last, len: len + slim * 0.5 }) }
      for (let a = 0; a < A; a++) { const y = Math.round(b + s * a); if (y < 0 || y >= B) continue; const i = y * db + a * da; if (!ink[i]) continue; if (a - last > 4) { end(); from = a; slim = 0 } last = a; if (th[i] <= thin) slim++ }
      end()
    }
    found.sort((p, q) => q.len - p.len); const took: typeof found = []
    for (const f of found) { if (took.length > 7) break; if (took.some(o => [f.from, (f.from + f.to) / 2, f.to].some(a => a >= o.from - 4 && a <= o.to + 4 && Math.abs(o.b + o.s * a - f.b - f.s * a) < thin + 2))) continue; took.push(f)
      const at = (a: number) => Math.round(f.b + f.s * a), t: number[] = []; for (let a = f.from; a <= f.to; a++) { const i = at(a) * db + a * da; if (th[i] && th[i] <= thin) t.push(th[i]) } t.sort((p, q) => p - q)
      const half = Math.ceil(t[t.length >> 1] / 2), max = t[t.length >> 1] * 1.4 + 1.5, clean: number[] = [], bad: number[] = []
      // The middle of the line at each step: it bends a little in a photo.
      const mid = (a: number) => { const y = at(a), i = y * db + a * da; if (!th[i] || th[i] > max) return -1; let u = y; while (u > 0 && ink[(u - 1) * db + a * da]) u--; return u + (th[i] - 1) / 2 }
      const m = new Map<number, number>(); for (let a = f.from; a <= f.to; a++) { const v = mid(a); if (v >= 0) { m.set(a, v); clean.push(a) } else bad.push(a) } if (!clean.length) continue
      const near = (a: number) => clean.reduce((p, q) => Math.abs(q - a) < Math.abs(p - a) ? q : p), put = (a: number, y: number) => { for (let d = -half; d <= half; d++) { const Y = Math.round(y + d); if (Y >= 0 && Y < B && ink[Y * db + a * da]) rule[Y * db + a * da] = 1 } }
      for (const a of clean) put(a, m.get(a)!)
      const flat = (a: number) => { let s = 0, c = 0; for (let d = 0; c < 50 && d <= A; d++) for (const q of d ? [a - d, a + d] : [a]) { const y = m.get(q); if (y !== undefined) { s += y - f.s * q; c++ } } return s / Math.max(1, c) + f.s * a }
      for (const a of bad) { const c = near(a), y = flat(a); put(a, y); const Y = Math.max(0, Math.min(B - 1, Math.round(y))); crossed.push([Y * db + a * da, db, half, Math.round(m.get(c)!) * db + c * da, y - flat(c)]) }
    }
  }
  return { rule, crossed }
}
/** A picture `z` times smaller, and which of its pixels are mostly under the mask. */
function lower(I: Float32Array, m: Uint8Array, w: number, h: number, z: number) {
  const W = Math.ceil(w / z), H = Math.ceil(h / z), s = new Float32Array(W * H * 3), k = new Uint8Array(W * H); if (z === 1) { s.set(I); k.set(m); return { s, k, W, H } }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const j = y * W + x; let c = 0, on = 0; for (let b = y * z; b < Math.min(h, y * z + z); b++) for (let a = x * z; a < Math.min(w, x * z + z); a++) { const i = b * w + a; c++; on += m[i]; for (let q = 0; q < 3; q++) s[j * 3 + q] += I[i * 3 + q] } for (let q = 0; q < 3; q++) s[j * 3 + q] /= c; k[j] = on * 2 > c ? 1 : 0 }
  return { s, k, W, H }
}
/** Nobody brushes right up to the edge. What sticks out from under the brush and ends close by goes too: the rim of a sheet, a shadow. */
function grown(I: Float32Array, m: Uint8Array, w: number, h: number, S: number, words: Uint8Array | null): Uint8Array {
  const z = Math.max(1, Math.ceil(Math.sqrt(w * h / 160000))), { s, k, W, H } = lower(I, m, w, h, z), n = W * H, R = Math.max(3, Math.round(Math.min(S * 0.3, 110) / z)), wide = dilate(k, W, H, R) as Uint8Array, bare = harmonicFill(s, wide, W, H)
  const off = (i: number) => Math.abs(s[i * 3] - bare[i * 3]) + Math.abs(s[i * 3 + 1] - bare[i * 3 + 1]) + Math.abs(s[i * 3 + 2] - bare[i * 3 + 2]), odd = new Uint8Array(n); for (let i = 0; i < n; i++) if (wide[i] && !k[i] && off(i) > 14) odd[i] = 1
  const inner = dilate(k, W, H, R - 2), by = dilate(k, W, H, 1), g = k.slice(), seen = new Uint8Array(n), st: number[] = []
  for (let i0 = 0; i0 < n; i0++) { if (!odd[i0] || seen[i0] || !by[i0]) continue; const px: number[] = []; let ends = true; st.push(i0); seen[i0] = 1
    while (st.length) { const i = st.pop()!, x = i % W, y = (i / W) | 0; px.push(i); if (!inner[i]) ends = false; for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < n && odd[j] && !seen[j]) { seen[j] = 1; st.push(j) } }
    if (ends) for (const i of px) g[i] = 1 }
  const f = dilate(g, W, H, 1), o = dilate(m, w, h, 2).slice(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = ((y / z) | 0) * W + ((x / z) | 0); if (f[j] && !k[j] && (g[j] || by[j] === 0) && !words?.[y * w + x]) o[y * w + x] = 1 } return o
}
/** Fills four-cornered shapes in a mask. */
function shade(o: Uint8Array, w: number, h: number, q: Quad, v = 1) {
  const y0 = Math.max(0, Math.floor(Math.min(...q.map(p => p.y)))), y1 = Math.min(h - 1, Math.ceil(Math.max(...q.map(p => p.y))))
  for (let y = y0; y <= y1; y++) { let a = 1e9, b = -1e9; for (let i = 0; i < 4; i++) { const p = q[i], n = q[(i + 1) % 4], c = y + 0.5; if ((p.y <= c) === (n.y <= c)) continue; const x = p.x + (c - p.y) / (n.y - p.y) * (n.x - p.x); if (x < a) a = x; if (x > b) b = x } for (let x = Math.max(0, Math.round(a)); x < Math.min(w, Math.round(b)); x++) o[y * w + x] = v }
}
/** Words the brush did not mean: they are left alone, however close they are. */
function kept(words: Quad[], m: Uint8Array, r: Rect): Uint8Array | null {
  let o: Uint8Array | null = null
  for (const q of words) { const l = q.map(p => ({ x: p.x - r.x, y: p.y - r.y })) as Quad; if (l.every(p => p.x < 0) || l.every(p => p.y < 0) || l.every(p => p.x > r.w) || l.every(p => p.y > r.h)) continue
    let n = 0, on = 0; for (let v = 0.15; v < 1; v += 0.175) for (let u = 0.02; u < 1; u += 0.03) { const x = Math.round(l[0].x + (l[1].x - l[0].x) * u + (l[3].x - l[0].x) * v), y = Math.round(l[0].y + (l[1].y - l[0].y) * u + (l[3].y - l[0].y) * v); n++; if (x >= 0 && y >= 0 && x < r.w && y < r.h) on += m[y * r.w + x] }
    if (on / n < 0.12) shade(o ??= new Uint8Array(r.w * r.h), r.w, r.h, l) }
  return o
}
/** The net likes to carry on with writing it sees nearby. So it does not get to see the letters around the hole, only the paper they stand on. */
function hush(soft: Float32Array, mask: Float32Array, sq: Rect, words: Quad[]) {
  const N = NET, k = N / sq.w, a = new Uint8Array(N * N), one = new Uint8Array(N * N), tiny = new Uint8Array(N * N); let any = false
  for (const q of words) { const up = { x: (q[0].x - q[3].x) * 0.12, y: (q[0].y - q[3].y) * 0.12 }, l = q.map((p, i) => ({ x: (p.x + up.x * (i < 2 ? 1 : -1) - sq.x) * k, y: (p.y + up.y * (i < 2 ? 1 : -1) - sq.y) * k })) as Quad; if (l.every(p => p.x < 0) || l.every(p => p.y < 0) || l.every(p => p.x > N) || l.every(p => p.y > N)) continue; any = true; shade(a, N, N, l); if (Math.hypot(l[0].x - l[3].x, l[0].y - l[3].y) < 26) shade(tiny, N, N, l) }
  if (!any) return; const tall = Math.max(0, ...words.map(q => Math.hypot(q[0].x - q[3].x, q[0].y - q[3].y)).filter(h => h * k < 90)) * k
  for (let i = 0; i < N * N; i++) one[i] = a[i] || mask[i] ? 1 : 0
  const bare = harmonicFill(soft, one, N, N), ink = new Uint8Array(N * N); for (let i = 0; i < N * N; i++) if (a[i] && !mask[i] && Math.abs(soft[i * 3] - bare[i * 3]) + Math.abs(soft[i * 3 + 1] - bare[i * 3 + 1]) + Math.abs(soft[i * 3 + 2] - bare[i * 3 + 2]) > 33) ink[i] = 1
  // A ruled line under the words is no writing. The net should see it and carry it on.
  const line = new Uint8Array(N * N); for (const [da, db] of [[1, N], [N, 1]]) for (let b = 0; b < N; b++) for (let s = 0; s < N;) { if (!ink[b * db + s * da]) { s++; continue } let c = 0; while (s + c < N && ink[b * db + (s + c) * da]) c++; if (c >= 14) for (let q = s; q < s + c; q++) { const i = b * db + q * da; let up = 1, dn = 1; while (up < 5 && b - up >= 0 && ink[i - up * db]) up++; while (dn < 5 && b + dn < N && ink[i + dn * db]) dn++; if (up + dn - 1 <= 4) line[i] = 1 } s += c }
  { const t = dilate(tiny, N, N, 2); for (let i = 0; i < N * N; i++) if (t[i]) mask[i] = 1 } // too small to find the edges of every letter
  const g = dilate(ink.map((v, i) => v && !line[i] ? 1 : 0), N, N, Math.max(3, Math.min(8, Math.round(tall * 0.12)))); for (let i = 0; i < N * N; i++) if (g[i] && !line[i]) mask[i] = 1
}
/** A plain wall or a clear sky around the hole: then it only has to be closed smoothly. */
function even(I: Float32Array, hole: Uint8Array, w: number, h: number) {
  const z = Math.max(1, Math.ceil(Math.sqrt(w * h / 160000))), { s, k, W, H } = lower(I, dilate(hole, w, h, z) as Uint8Array, w, h, z), ring = dilate(k, W, H, 5), bare = harmonicFill(s, ring as Uint8Array, W, H); let n = 0, odd = 0, hard = 0
  for (let i = 0; i < k.length; i++) if (ring[i] && !k[i]) { n++; const d = Math.abs(s[i * 3] - bare[i * 3]) + Math.abs(s[i * 3 + 1] - bare[i * 3 + 1]) + Math.abs(s[i * 3 + 2] - bare[i * 3 + 2]); if (d > 14) odd++; if (d > 70) hard++ }
  // Something sharp that runs into the hole, like a ruled line, has to come out on the other side.
  return n > 20 && odd / n < 0.08 && hard / n < 0.004
}

/** Fine grain, as much as there is around the hole. A sample is enough to measure it. */
function rough(I: Float32Array, m: Uint8Array, on: number, w: number, h: number) {
  const n = w * h, st = Math.max(1, Math.floor(n / 60000)) | 1, v: number[] = []
  for (let i = w + 1; i < n - w - 1; i += st) { if (m[i] !== on || m[i - 1] !== on || m[i + 1] !== on || m[i - w] !== on || m[i + w] !== on) continue; const p = i * 3 + 1; v.push(Math.abs(I[p] - (I[p - 3] + I[p + 3] + I[p - w * 3] + I[p + w * 3]) / 4)) }
  v.sort((a, b) => a - b); return (v[v.length >> 1] ?? 0) / 0.754
}
function speckle(o: Float32Array, I: Float32Array, hole: Uint8Array, w: number, h: number) {
  const a = Math.sqrt(Math.max(0, Math.min(9, rough(I, hole, 0, w, h)) ** 2 - rough(o, hole, 1, w, h) ** 2)); if (a < 0.7) return
  seed = 9; for (let i = 0; i < hole.length; i++) if (hole[i]) { const g = gauss() * a; for (let c = 0; c < 3; c++) o[i * 3 + c] += g * 0.85 + gauss() * a * 0.45 }
}

/** Long strokes are painted in one stretch after another, so the net sees each at a good size. */
function pieces(hole: Uint8Array, w: number, h: number): Rect[] {
  let x0 = w, y0 = h, x1 = -1, y1 = -1; for (let i = 0; i < hole.length; i++) if (hole[i]) { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (x1 < 0) return []; const W = x1 - x0 + 1, H = y1 - y0 + 1, long = Math.max(W, H), thin = Math.min(W, H), step = Math.max(300, thin * 1.6), n = long <= 900 || long < thin * 4.5 ? 1 : Math.min(8, Math.max(1, Math.round(long / step)))
  return Array.from({ length: n }, (_, i) => { const a = Math.round(long * i / n), b = Math.round(long * (i + 1) / n); return W >= H ? { x: x0 + a, y: y0, w: b - a, h: H } : { x: x0, y: y0 + a, w: W, h: b - a } })
}

function next(id: number): Patch | Ask {
  const j = jobs.get(id)!, { r, page } = j
  for (;;) {
    const t = j.todo.shift(); if (!t) { jobs.delete(id); return pack(j.before, j.I, r, page) }
    // The square around this stretch: twice as large, so there is enough to go by.
    const s = Math.max(Math.min(NET, Math.max(t.w, t.h) * 3), Math.round(Math.max(t.w, t.h) * 1.9)), S = Math.max(64, s), cx = r.x + t.x + t.w / 2, cy = r.y + t.y + t.h / 2
    const fit = (c: number, L: number) => S >= L ? Math.round((L - S) / 2) : Math.max(0, Math.min(L - S, Math.round(c - S / 2))), sq = { x: fit(cx, page.w), y: fit(cy, page.h), w: S, h: S }
    const f = new Float32Array(S * S * 3), m = new Uint8Array(S * S), cut = new Uint8Array(S * S), back = (v: number, L: number) => { v = v < 0 ? -v - 1 : v >= L ? 2 * L - 1 - v : v; return Math.max(0, Math.min(L - 1, v)) }; let any = 0
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { // past the edge of the page the picture is mirrored
      const X = back(x + sq.x, page.w), Y = back(y + sq.y, page.h), a = X - r.x, b = Y - r.y, k = (y * S + x) * 3
      if (a >= 0 && b >= 0 && a < r.w && b < r.h) { const i = b * r.w + a; for (let c = 0; c < 3; c++) f[k + c] = j.I[i * 3 + c]; if (j.hole[i]) { m[y * S + x] = 1; any++ } else if (j.cut?.[i]) cut[y * S + x] = 1 }
      else { const i = (Y * page.w + X) * 4; f[k] = page.data[i]; f[k + 1] = page.data[i + 1]; f[k + 2] = page.data[i + 2] }
    }
    if (!any) continue
    j.sq = sq; j.m = m; j.f = f; const N = NET, image = new Float32Array(N * N * 3), mask = new Float32Array(N * N), K = S / N, soft = shrink(f, S, N)
    for (let i = 0; i < N * N; i++) for (let c = 0; c < 3; c++) image[c * N * N + i] = soft[i * 3 + c] / 255
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let v = 0; for (let b = Math.floor(y * K); b < Math.max(Math.floor(y * K) + 1, Math.ceil((y + 1) * K)) && !v; b++) for (let a = Math.floor(x * K); a < Math.max(Math.floor(x * K) + 1, Math.ceil((x + 1) * K)); a++) if (m[Math.min(S - 1, b) * S + Math.min(S - 1, a)]) { v = 1; break } mask[y * N + x] = v }
    // What is left of a letter that was cut through is hidden as well, or the net completes it.
    if (j.cut) { const g = new Uint8Array(N * N); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (cut[y * S + x]) g[Math.min(N - 1, (y / K) | 0) * N + Math.min(N - 1, (x / K) | 0)] = 1; const b = dilate(g, N, N, 3); for (let i = 0; i < N * N; i++) if (b[i]) mask[i] = 1 }
    hush(soft, mask, sq, j.words); j.hid = mask.slice(); return { ask: id, image, mask }
  }
}

/** Any square to another size: averaged when it gets smaller, soft curves when it gets larger. */
function shrink(f: Float32Array, S: number, N: number): Float32Array {
  if (S === N) return f; const K = S / N, wide = Math.max(1, K), M = Math.ceil(4 * wide) + 1, at = new Int32Array(N * M), by = new Float32Array(N * M), o = new Float32Array(N * N * 3), t = new Float32Array(N * S * 3)
  const cub = (v: number) => { v = Math.abs(v); return v < 1 ? (1.5 * v - 2.5) * v * v + 1 : v < 2 ? ((-0.5 * v + 2.5) * v - 4) * v + 2 : 0 }
  for (let x = 0; x < N; x++) { const c = (x + 0.5) * K - 0.5, a0 = Math.ceil(c - 2 * wide); let s = 0; for (let q = 0; q < M; q++) { const v = cub((a0 + q - c) / wide); at[x * M + q] = Math.max(0, Math.min(S - 1, a0 + q)); by[x * M + q] = v; s += v } for (let q = 0; q < M; q++) by[x * M + q] /= s }
  for (let y = 0; y < S; y++) for (let x = 0; x < N; x++) { let a = 0, b = 0, c = 0; for (let q = x * M; q < x * M + M; q++) { const v = by[q], i = (y * S + at[q]) * 3; a += f[i] * v; b += f[i + 1] * v; c += f[i + 2] * v } const k = (y * N + x) * 3; t[k] = a; t[k + 1] = b; t[k + 2] = c }
  for (let y = 0; y < N; y++) for (let q = y * M; q < y * M + M; q++) { const v = by[q]; if (!v) continue; const i = at[q] * N * 3, k = y * N * 3; for (let x = 0; x < N * 3; x++) o[k + x] += t[i + x] * v }
  for (let i = 0; i < o.length; i++) o[i] = o[i] < 0 ? 0 : o[i] > 255 ? 255 : o[i]
  return o
}

/** Puts the painted square back at full size. */
function settle(j: Job, out: Float32Array) {
  const N = NET, { sq, m, f, r } = j as Required<Job>, S = sq.w, small = new Float32Array(N * N * 3); for (let i = 0; i < N * N; i++) for (let c = 0; c < 3; c++) small[i * 3 + c] = Math.max(0, Math.min(255, out[c * N * N + i]))
  tame(small, shrink(f, S, N), m, S)
  const big = shrink(small, N, S); if (S > N * 1.25) crisp(big, small, f, m, S, j.hid!)
  const done = f.slice(); for (let i = 0; i < S * S; i++) if (m[i]) for (let c = 0; c < 3; c++) done[i * 3 + c] = big[i * 3 + c]
  speckle(done, f, m, S, S)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { if (!m[y * S + x]) continue; const a = x + sq.x - r.x, b = y + sq.y - r.y; if (a < 0 || b < 0 || a >= r.w || b >= r.h) continue; const i = b * r.w + a; for (let c = 0; c < 3; c++) j.I[i * 3 + c] = done[(y * S + x) * 3 + c] }
  // What is painted now helps with the next stretch. The part of this square that belongs to a later stretch gets painted again from there.
  const cover = new Uint8Array(j.hole.length); for (const t of j.todo) for (let y = t.y; y < t.y + t.h; y++) for (let x = t.x; x < t.x + t.w; x++) cover[y * r.w + x] = 1
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const a = x + sq.x - r.x, b = y + sq.y - r.y; if (a < 0 || b < 0 || a >= r.w || b >= r.h) continue; const i = b * r.w + a; if (!cover[i]) j.hole[i] = 0 }
}

/** In the middle of a large hole the net sometimes drifts into a colour that is nowhere around. Colours stay within what the surroundings have, brightness is left alone. */
function tame(small: Float32Array, low: Float32Array, m: Uint8Array, S: number) {
  const N = NET, K = S / N, hole = new Uint8Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) hole[y * N + x] = m[Math.min(S - 1, ((y + 0.5) * K) | 0) * S + Math.min(S - 1, ((x + 0.5) * K) | 0)]
  const ring = dilate(hole, N, N, 40), u: number[] = [], v: number[] = [], Y = (a: Float32Array, k: number) => a[k] * 0.299 + a[k + 1] * 0.587 + a[k + 2] * 0.114
  for (let i = 0; i < N * N; i++) if (ring[i] && !hole[i]) { const k = i * 3, l = Y(low, k); u.push(low[k] - l); v.push(low[k + 2] - l) } if (u.length < 200) return
  u.sort((a, b) => a - b); v.sort((a, b) => a - b); const q = (a: number[], p: number) => a[Math.floor((a.length - 1) * p)], r0 = q(u, 0.01) - 1, r1 = q(u, 0.99) + 1, b0 = q(v, 0.01) - 1, b1 = q(v, 0.99) + 1
  for (let i = 0; i < N * N; i++) { const k = i * 3, l = Y(small, k), a = Math.max(r0, Math.min(r1, small[k] - l)), b = Math.max(b0, Math.min(b1, small[k + 2] - l)); small[k] = l + a; small[k + 2] = l + b; small[k + 1] = l - (0.299 * a + 0.114 * b) / 0.587 }
}

/** The net paints small, so a large hole comes back soft. Fine detail is taken from places in the picture that look the same. */
function crisp(big: Float32Array, small: Float32Array, f: Float32Array, m: Uint8Array, S: number, hid: Float32Array) {
  const N = NET, K = S / N, R = 3, low = shrink(f, S, N), hole = new Uint8Array(N * N); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (m[y * S + x]) hole[Math.min(N - 1, (y / K) | 0) * N + Math.min(N - 1, (x / K) | 0)] = 1
  const A = low.slice(); for (let i = 0; i < N * N; i++) if (hole[i]) for (let c = 0; c < 3; c++) A[i * 3 + c] = small[i * 3 + c]
  const near = dilate(hole.map((v, i) => v || hid[i] ? 1 : 0), N, N, R + 1), ok = new Uint8Array(N * N), src: number[] = [], tg: number[] = []; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; if (hole[i]) tg.push(i); else if (!near[i] && x >= R && y >= R && x < N - R && y < N - R) { ok[i] = 1; src.push(i) } }
  if (src.length < 500 || !tg.length) return
  const D = (t: number, s: number, best: number) => { const tx = t % N, ty = (t / N) | 0; let d = 0; for (let b = -R; b <= R; b += 1) { const y = Math.max(0, Math.min(N - 1, ty + b)); for (let a = -R; a <= R; a += 1) { const p = (y * N + Math.max(0, Math.min(N - 1, tx + a))) * 3, q = (s + b * N + a) * 3, u = A[p] - low[q], v = A[p + 1] - low[q + 1], w = A[p + 2] - low[q + 2]; d += u * u + v * v + w * w } if (d > best) return d } return d }
  const nn = new Int32Array(N * N).fill(-1), ds = new Float32Array(N * N); seed = 9; for (const i of tg) { nn[i] = src[(rnd() * src.length) | 0]; ds[i] = D(i, nn[i], 1e18) }
  for (let it = 0; it < 4; it++) { const fw = it % 2 === 0, dx = fw ? -1 : 1
    for (let q = 0; q < tg.length; q++) { const i = tg[fw ? q : tg.length - 1 - q]
      for (const o of [dx, dx * N]) { const a = i + o; if (a >= 0 && a < N * N && nn[a] >= 0) { const s = nn[a] - o; if (s >= 0 && s < N * N && ok[s] && s !== nn[i]) { const d = D(i, s, ds[i]); if (d < ds[i]) { ds[i] = d; nn[i] = s } } } }
      for (let z = N >> 1; z >= 2; z >>= 1) { const x = (nn[i] % N) + (((rnd() * 2 - 1) * z) | 0), y = ((nn[i] / N) | 0) + (((rnd() * 2 - 1) * z) | 0); if (x < R || y < R || x >= N - R || y >= N - R) continue; const s = y * N + x; if (!ok[s]) continue; const d = D(i, s, ds[i]); if (d < ds[i]) { ds[i] = d; nn[i] = s } } } }
  // Only what the small picture could not hold is copied, so colours and shapes stay as they were painted.
  const lost = shrink(low, N, S); for (let i = 0; i < lost.length; i++) lost[i] = f[i] - lost[i]
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x; if (!m[i]) continue; const lx = Math.min(N - 1, (x / K) | 0), ly = Math.min(N - 1, (y / K) | 0), t = ly * N + lx, s = nn[t]; if (s < 0) continue; const X = Math.round(x + (s % N - lx) * K), Y = Math.round(y + (((s / N) | 0) - ly) * K); if (X < 0 || Y < 0 || X >= S || Y >= S || m[Y * S + X]) continue
    const g = Math.exp(-ds[t] / 49 / 3 / 420); for (let c = 0; c < 3; c++) big[i * 3 + c] += lost[(Y * S + X) * 3 + c] * g }
}

/** Without the net: look-alike patches from around the hole, worked out small when it is large. Writing is never copied, and the colours are made to meet at the edge. */
function copied(I: Float32Array, hole: Uint8Array, w: number, h: number, words: Quad[]): Float32Array {
  const k = Math.min(1, Math.sqrt(220000 / (w * h))), W = Math.round(w * k), H = Math.round(h * k), a = new Float32Array(W * H * 3), b = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let n = 0; const j = y * W + x; for (let v = Math.floor(y * h / H); v < Math.max(Math.floor(y * h / H) + 1, Math.floor((y + 1) * h / H)); v++) for (let u = Math.floor(x * w / W); u < Math.max(Math.floor(x * w / W) + 1, Math.floor((x + 1) * w / W)); u++) { const i = v * w + u; if (hole[i]) { b[j] = 1; continue } n++; for (let c = 0; c < 3; c++) a[j * 3 + c] += I[i * 3 + c] } if (n) for (let c = 0; c < 3; c++) a[j * 3 + c] /= n }
  const box = new Uint8Array(W * H); for (const q of words) shade(box, W, H, q.map(p => ({ x: p.x * k, y: p.y * k })) as Quad)
  const both = dilate(box, W, H, 1).map((v, i) => v || b[i] ? 1 : 0), bare = harmonicFill(a, both as Uint8Array, W, H), off = (i: number) => Math.abs(a[i * 3] - bare[i * 3]) + Math.abs(a[i * 3 + 1] - bare[i * 3 + 1]) + Math.abs(a[i * 3 + 2] - bare[i * 3 + 2])
  const ink = new Uint8Array(W * H); for (let i = 0; i < ink.length; i++) if (box[i] && !b[i] && off(i) > 33) ink[i] = 1
  const g = dilate(ink, W, H, 2), gone = b.map((v, i) => v || g[i] ? 1 : 0) as Uint8Array, clean = harmonicFill(a, gone, W, H), f = patchFill(clean, b, W, H, false)
  // How far the patches are off at the rim, spread smoothly over the whole hole.
  const R = 4, inn = dilate(b.map(v => v ? 0 : 1) as Uint8Array, W, H, R), rim = new Float32Array(W * H * 3), open = new Uint8Array(W * H).fill(1)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!b[i]) { open[i] = 0; continue } if (!inn[i]) continue
    let n = 0, m = 0; const u = [0, 0, 0], v = [0, 0, 0]; for (let q = -R; q <= R; q++) for (let p = -R; p <= R; p++) { const X = x + p, Y = y + q; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const j = Y * W + X; if (b[j]) { m++; for (let c = 0; c < 3; c++) v[c] += f[j * 3 + c] } else { n++; for (let c = 0; c < 3; c++) u[c] += clean[j * 3 + c] } }
    if (n > 5 && m > 5) { open[i] = 0; for (let c = 0; c < 3; c++) rim[i * 3 + c] = Math.max(-90, Math.min(90, u[c] / n - v[c] / m)) } }
  for (let i = 0; i < W * H; i++) if (!b[i]) open[i] = 1
  const add = harmonicFill(rim, open, W, H); for (let i = 0; i < W * H; i++) if (b[i]) for (let c = 0; c < 3; c++) f[i * 3 + c] = Math.max(0, Math.min(255, f[i * 3 + c] + add[i * 3 + c]))
  const o = I.slice()
  for (let i = 0; i < hole.length; i++) if (hole[i]) { const fx = Math.min(W - 1.001, Math.max(0, (i % w + 0.5) * W / w - 0.5)), fy = Math.min(H - 1.001, Math.max(0, (((i / w) | 0) + 0.5) * H / h - 0.5)), x = fx | 0, y = fy | 0, u = fx - x, v = fy - y; for (let c = 0; c < 3; c++) o[i * 3 + c] = (f[(y * W + x) * 3 + c] * (1 - u) + f[(y * W + x + 1) * 3 + c] * u) * (1 - v) + (f[((y + 1) * W + x) * 3 + c] * (1 - u) + f[((y + 1) * W + x + 1) * 3 + c] * u) * v }
  speckle(o, I, hole, w, h); return o
}
