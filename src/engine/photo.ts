import type { Geom, Quad, RGB } from './types'
import { dilate, harmonicFill } from './inpaint'
import { blur } from './raster'

/** What a camera does to a page: uneven light, paper that is never one colour, lines that lean and curve. */

/** Screens repeat exact colours over and over, and their letters are cut to the pixel and dead level. A camera does neither.
 *  Looks only around this one line, so a photo inside a screenshot, or words laid over a photo, are told apart too. */
export function isPhoto(p: { w: number; h: number; data: Uint8ClampedArray; jpegQ: number }, q: Quad): boolean {
  const H = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y), xs = q.map(a => a.x), ys = q.map(a => a.y), box = (m: number) => [Math.max(1, Math.floor(Math.min(...xs) - m)), Math.max(1, Math.floor(Math.min(...ys) - m)), Math.min(p.w - 2, Math.ceil(Math.max(...xs) + m)), Math.min(p.h - 2, Math.ceil(Math.max(...ys) + m))], d = p.data; let same = 0
  const Y = (i: number) => d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11
  // How much of a part is perfectly flat, the way screens are, and how much of that is plain white: a window or a lamp too bright for the camera.
  const within = (x: number, y: number) => q.every((a, i) => { const b = q[(i + 1) % 4]; return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0 })
  const flat = (m: number) => { const [x0, y0, x1, y1] = box(m), W = x1 - x0, n = W * (y1 - y0), st = Math.max(1, Math.floor(n / 4000)); if (W < 12 || n < 200) return null; let k = 0, all = 0, white = 0
    for (let i = 0; i < n; i += st) { const x = x0 + i % W, y = y0 + (i / W | 0); if (x + 9 > p.w || !m && !(within(x, y) && within(x + 8, y))) continue; const o = (y * p.w + x) * 4; k++; let e = true; for (let t = 4; t < 36 && e; t += 4) e = d[o + t] === d[o] && d[o + t + 1] === d[o + 1] && d[o + t + 2] === d[o + 2]; if (e) { all++; if (d[o] > 253 && d[o + 1] > 253 && d[o + 2] > 253) white++ } } k = Math.max(1, k); return { all: all / k, white: white / k } }
  { const f = flat(H * 2.2); if (!f) return false; same = f.all; if (same > 0.12) { const own = p.jpegQ > 0 && same - f.white < 0.03 ? flat(0) : null; if (!own || own.all > 0.003) return false; same = f.all - f.white } }
  const [x0, y0, x1, y1] = box(0), v: number[] = [], s: number[] = []; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * p.w + x) * 4, a = Y(o); v.push(a); s.push(Math.max(Math.abs(Y(o + 4) - a), Math.abs(Y(o + p.w * 4) - a))) }
  if (v.length < 60) return false; v.sort((a, b) => a - b); s.sort((a, b) => a - b); const crisp = s[Math.floor(s.length * 0.99)] / Math.max(8, v[Math.floor(v.length * 0.98)] - v[Math.floor(v.length * 0.02)]), an = Math.abs(Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x))
  // Phones sharpen a lot. Then size, lean and the kind of file have to tell: large screen letters are perfectly crisp, screens are level, and photos come as JPEG.
  return crisp < (an < 0.012 ? 0.7 : 0.95) || (H >= 32 && crisp < 0.95) || (p.jpegQ > 0 && (same < 0.05 && crisp < 0.93 || same < 0.003 && crisp < 0.955))
}

/** Bright paper with dark words, or the other way round? */
function darkInk(Y: Float32Array, on: Uint8Array) {
  const v: number[] = [], out: number[] = []; for (let i = 0; i < Y.length; i++) (on[i] ? v : out).push(Y[i]); v.sort((a, b) => a - b)
  const q = (p: number) => v[Math.min(v.length - 1, Math.floor(v.length * p))]; let mid = q(0.5)
  // Thick letters can fill more than half of their line. Around it, paper always wins.
  if (out.length > v.length * 0.5) { out.sort((a, b) => a - b); mid = Math.max(q(0.03), Math.min(q(0.97), out[out.length >> 1])) } return mid - q(0.03) >= q(0.97) - mid
}

export interface Lit { P: Float32Array; N: Float32Array; ref: RGB; noise: number; dark: boolean; ink: Uint8Array; tone: number }
/** Works out what the bare paper looks like everywhere, and what the picture would be if the light were even. */
export function light(I: Float32Array, w: number, h: number, H: number, near: Uint8Array, known?: boolean, rough = false): Lit {
  const n = w * h, Y = new Float32Array(n); for (let i = 0; i < n; i++) Y[i] = I[i * 3] * 0.3 + I[i * 3 + 1] * 0.59 + I[i * 3 + 2] * 0.11
  const dark = known ?? darkInk(Y, near), S = blur(Y.slice(), w, h, Math.max(0.6, H * 0.02))
  // Paper is the common tone among the brightest (or darkest) part of every neighbourhood.
  const c = Math.max(4, Math.round(H * 0.35)), gw = Math.max(1, Math.ceil(w / c)), gh = Math.max(1, Math.ceil(h / c)), G = new Float32Array(gw * gh), R = 2
  const cells: number[][] = Array.from({ length: gw * gh }, () => []), st = c > 14 ? 2 : 1
  for (let y = 0; y < h; y += st) for (let x = 0; x < w; x += st) cells[(y / c | 0) * gw + (x / c | 0)].push(S[y * w + x])
  for (const q of cells) q.sort((a, b) => a - b)
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const v: number[] = []; for (let j = -R; j <= R; j++) for (let i = -1; i <= 1; i++) { const X = x + i, Y2 = y + j; if (X < 0 || Y2 < 0 || X >= gw || Y2 >= gh) continue; const q = cells[Y2 * gw + X]; if (q.length) for (const p of dark ? [0.6, 0.75, 0.9] : [0.4, 0.25, 0.1]) v.push(q[Math.floor((q.length - 1) * p)]) }
    v.sort((a, b) => a - b); G[y * gw + x] = v[Math.floor((v.length - 1) * (dark ? 0.7 : 0.3))] ?? 128
  }
  const at = (x: number, y: number) => { const fx = Math.max(0, Math.min(gw - 1.001, x / c - 0.5)), fy = Math.max(0, Math.min(gh - 1.001, y / c - 0.5)), a = fx | 0, b = fy | 0, u = fx - a, v = fy - b, a1 = Math.min(gw - 1, a + 1), b1 = Math.min(gh - 1, b + 1); return (G[b * gw + a] * (1 - u) + G[b * gw + a1] * u) * (1 - v) + (G[b1 * gw + a] * (1 - u) + G[b1 * gw + a1] * u) * v }
  const D = new Float32Array(n); let far = 0; { const v: number[] = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; D[i] = (at(x, y) - S[i]) * (dark ? 1 : -1); if (near[i]) v.push(D[i]) } v.sort((a, b) => a - b); far = v[Math.floor(v.length * 0.97)] ?? 0 }
  let ink = new Uint8Array(n); for (let i = 0; i < n; i++) if (D[i] > far * (rough ? 0.35 : 0.14) || D[i] < -far * (rough ? 0.6 : 0.35)) ink[i] = 1
  const r = Math.max(1, Math.round(H * 0.05)), z = Math.max(1, Math.min(8, Math.floor(H * 0.09))); let P: Float32Array = new Float32Array(0)
  for (let go = 0; go < 2; go++) {
    P = paper(I, dilate(ink, w, h, r) as Uint8Array, w, h, z, Math.max(1.5, H * 0.13))
    if (go) break
    // Look again against the better paper, now that faint edges can be told from light.
    ink = new Uint8Array(n); const T = blur(Y.slice(), w, h, rough ? Math.max(0.7, H * 0.02) : 0.7); for (let i = 0; i < n; i++) { const p = P[i * 3] * 0.3 + P[i * 3 + 1] * 0.59 + P[i * 3 + 2] * 0.11; if (Math.abs(p - T[i]) > Math.max(3, far * (rough ? 0.3 : 0.08))) ink[i] = 1 }
    ink = tidy(ink, w, h)
  }
  const ref: number[] = [0, 0, 0]; let k = 0; for (let i = 0; i < n; i++) if (near[i]) { k++; for (let q = 0; q < 3; q++) ref[q] += P[i * 3 + q] } for (let q = 0; q < 3; q++) ref[q] = Math.max(4, ref[q] / Math.max(1, k))
  const N = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) N[i] = Math.min(400, I[i] / Math.max(4, P[i]) * ref[i % 3])
  const clear = dilate(ink, w, h, r + 1); let e = 0, m = 0; for (let i = 0; i < n; i++) if (!clear[i]) { m++; for (let q = 0; q < 3; q++) e += (N[i * 3 + q] - ref[q]) ** 2 }
  return { P, N, ref: ref as RGB, noise: m > 20 ? Math.sqrt(e / m / 3) : 2, dark, ink, tone: far }
}
/** Bare paper everywhere: filled in under the ink, and smooth. Worked out small, since nothing sharp is left in it. */
function paper(I: Float32Array, hole: Uint8Array, w: number, h: number, z: number, sigma: number): Float32Array {
  if (z < 2) return smooth(harmonicFill(I, hole, w, h), w, h, sigma)
  const W = Math.ceil(w / z), H = Math.ceil(h / z), S = new Float32Array(W * H * 3), k = new Float32Array(W * H), no = new Uint8Array(W * H)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (hole[i]) continue; const j = (y / z | 0) * W + (x / z | 0); k[j]++; for (let c = 0; c < 3; c++) S[j * 3 + c] += I[i * 3 + c] }
  for (let j = 0; j < W * H; j++) if (k[j] >= Math.max(1, z * z * 0.2)) for (let c = 0; c < 3; c++) S[j * 3 + c] /= k[j]; else no[j] = 1
  const F = smooth(harmonicFill(S, no, W, H), W, H, Math.max(0.5, Math.sqrt(Math.max(0, sigma * sigma - z * z / 6)) / z)), o = new Float32Array(w * h * 3), X = new Int32Array(w), U = new Float32Array(w)
  for (let x = 0; x < w; x++) { const f = Math.max(0, Math.min(W - 1.0001, (x + 0.5) / z - 0.5)); X[x] = f | 0; U[x] = f - X[x] }
  for (let y = 0; y < h; y++) { const f = Math.max(0, Math.min(H - 1.0001, (y + 0.5) / z - 0.5)), b = f | 0, v = f - b, b1 = Math.min(H - 1, b + 1); for (let x = 0; x < w; x++) { const a = X[x], a1 = Math.min(W - 1, a + 1), u = U[x], p = (b * W + a) * 3, q = (b * W + a1) * 3, r = (b1 * W + a) * 3, t = (b1 * W + a1) * 3, i = (y * w + x) * 3; for (let c = 0; c < 3; c++) o[i + c] = (F[p + c] * (1 - u) + F[q + c] * u) * (1 - v) + (F[r + c] * (1 - u) + F[t + c] * u) * v } }
  return o
}
/** Drops specks. */
function tidy(m: Uint8Array, w: number, h: number) { const o = m.slice(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!m[i]) continue; let k = 0; for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let q = Math.max(0, x - 1); q <= Math.min(w - 1, x + 1); q++) k += m[j * w + q]; if (k < 4) o[i] = 0 } return o }
/** Blurs all three channels. Edges repeat. */
export function smooth(a: Float32Array, w: number, h: number, sigma: number) {
  const o = new Float32Array(a.length), t = new Float32Array(w * h)
  for (let c = 0; c < 3; c++) { for (let i = 0; i < t.length; i++) t[i] = a[i * 3 + c]; blur(t, w, h, sigma); for (let i = 0; i < t.length; i++) o[i * 3 + c] = t[i] } return o
}

/** The path of a line of text: a gentle curve through the middle of the letters. */
export interface Path { x: number; y: number; a: number; L: number; H: number; b: number; m: number; t: number } // `t` is how fast everything grows along the way, `H` and the start are where it is 1
export const pathOf = (q: Quad): Path => {
  const ux = (q[1].x - q[0].x + q[2].x - q[3].x) / 2, uy = (q[1].y - q[0].y + q[2].y - q[3].y) / 2, vx = (q[3].x - q[0].x + q[2].x - q[1].x) / 2, vy = (q[3].y - q[0].y + q[2].y - q[1].y) / 2, a = Math.atan2(uy, ux)
  // Leaning ends make a box look taller than it is.
  return { x: (q[0].x + q[3].x) / 2, y: (q[0].y + q[3].y) / 2, a, L: Math.hypot(ux, uy), H: Math.abs(-vx * Math.sin(a) + vy * Math.cos(a)), b: 0, m: 0, t: 0 }
}
/** From the straightened line to the picture. u runs along the line, v away from it. */
export const toPic = (p: Path, u: number, v: number) => { const U = u * (1 + p.t * u / 2), o = v * (1 + p.t * u) + p.b * U * U + p.m * U, co = Math.cos(p.a), si = Math.sin(p.a); return { x: p.x + U * co - o * si, y: p.y + U * si + o * co } }
/** And back. */
export const toLine = (p: Path, x: number, y: number) => { const co = Math.cos(p.a), si = Math.sin(p.a), dx = x - p.x, dy = y - p.y, U = dx * co + dy * si, o = -dx * si + dy * co - p.b * U * U - p.m * U; if (!p.t) return { u: U, v: o }; const u = 2 * U / (1 + Math.sqrt(Math.max(0.04, 1 + 2 * p.t * U))); return { u, v: o / Math.max(0.2, 1 + p.t * u) } }

/** Reads a channel picture between pixels, with a little sharpening so nothing goes soft. */
function pick(a: Float32Array, w: number, h: number, ch: number, x: number, y: number, out: Float32Array, at: number) {
  x -= 0.5; y -= 0.5; const X = Math.floor(x), Y = Math.floor(y), u = x - X, v = y - Y
  const k = (t: number) => [((-0.5 * t + 1) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + 0.5) * t, (0.5 * t - 0.5) * t * t], p = k(u), q = k(v)
  for (let c = 0; c < ch; c++) { let s = 0; for (let j = 0; j < 4; j++) { const yy = Math.max(0, Math.min(h - 1, Y + j - 1)) * w; for (let i = 0; i < 4; i++) s += a[(yy + Math.max(0, Math.min(w - 1, X + i - 1))) * ch + c] * p[i] * q[j] } out[at + c] = s }
}
export interface Flat { J: Float32Array; w: number; h: number; pad: number; mid: number; quad: Quad }
/** Cuts the line out and lays it straight. */
export function straight(N: Float32Array, w: number, h: number, p: Path, pad: number): Flat {
  const W = Math.ceil(p.L + 2 * pad), H = Math.ceil(p.H + 2 * pad), mid = H / 2, J = new Float32Array(W * H * 3)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = toPic(p, x + 0.5 - pad, y + 0.5 - mid); pick(N, w, h, 3, q.x, q.y, J, (y * W + x) * 3) }
  const t = mid - p.H / 2, b = mid + p.H / 2; return { J, w: W, h: H, pad, mid, quad: [{ x: pad, y: t }, { x: pad + p.L, y: t }, { x: pad + p.L, y: b }, { x: pad, y: b }] }
}

/** Follows the words to see how the line really runs: which way it leans, and how it curves. */
export function follow(A: Float32Array, w: number, h: number, p0: Path): Path {
  let p = { ...p0 }; const R = Math.round(p.H * 0.62), bins = 4, rows = 2 * R * bins, st = Math.max(1, Math.floor(p.L / 700))
  const cols: { u: number; v: Float32Array }[] = [], n = Math.floor(p.L / st)
  // One thin slice of ink per step along the line.
  const slice = (q: Path) => { cols.length = 0; for (let i = 0; i <= n; i++) { const v = new Float32Array(rows), u = i * st; let any = 0; for (let k = 0; k < rows; k++) { const s = toPic(q, u, (k + 0.5) / bins - R), x = s.x - 0.5, y = s.y - 0.5, X = Math.floor(x), Y = Math.floor(y); if (X < 0 || Y < 0 || X >= w - 1 || Y >= h - 1) continue; const a = x - X, b = y - Y, j = Y * w + X; v[k] = (A[j] * (1 - a) + A[j + 1] * a) * (1 - b) + (A[j + w] * (1 - a) + A[j + w + 1] * a) * b; any += v[k] } if (any > 0.5) cols.push({ u, v }) } }
  const sharp = (f: (u: number) => number, st = 1) => { const s = new Float32Array(rows + 1); for (let q = 0; q < cols.length; q += st) { const c = cols[q]; const o = f(c.u) * bins, k0 = Math.floor(o), t = o - k0; for (let k = 0; k < rows; k++) if (c.v[k]) { const j = k - k0; if (j > 0 && j < rows) { s[j] += c.v[k] * (1 - t); s[j - 1] += c.v[k] * t } } } let e = 0; for (let k = 2; k < rows; k++) { const d = s[k] - s[k - 2]; e += d * d } return e }
  slice(p); if (cols.length < 8) return p
  // The rows of a straight line are crispest when it is read at the right slope.
  const top = Math.min(0.12, p.H * 0.45 / p.L * 2 + 0.012); let bm = 0, be = sharp(() => 0) * 1.02
  const mid = p.L / 2; for (let k = -32; k <= 32; k++) { const m = k / 32 * top, e = sharp(u => m * (u - mid)); if (e > be) { be = e; bm = m } }
  for (const d of [top / 64, top / 128]) for (const s of [-1, 1]) { const m = bm + d * s, e = sharp(u => m * (u - mid)); if (e > be) { be = e; bm = m } }
  // A line that curls a lot looks like one with another slope, so both have to be tried together first.
  let far = 0; if (p.L > p.H * 4) { const lim = Math.min(p.H * 0.6, p.L * 0.05) / mid / mid, q = Math.max(1, Math.floor(cols.length / 160)); let e0 = sharp(u => bm * (u - mid), q) * 1.12, m0 = bm; for (let k = -10; k <= 10; k++) if (k) for (let j = -10; j <= 10; j++) { const b = k / 10 * lim, m = j / 10 * top, e = sharp(u => m * (u - mid) + b * ((u - mid) ** 2 - mid * mid / 3), q); if (e > e0) { e0 = e; m0 = m; far = b } }
    if (far) { bm = m0; let e1 = 0; const c0 = far; for (let k = -3; k <= 3; k++) for (let j = -3; j <= 3; j++) { const b = c0 + k / 30 * lim, m = m0 + j / 30 * top, e = sharp(u => m * (u - mid) + b * ((u - mid) ** 2 - mid * mid / 3)); if (e > e1) { e1 = e; bm = m; far = b } } } }
  let bb = far; if (!far && p.L > p.H * 5) { const lim = Math.min(p.H * 0.5, p.L * 0.03) / mid / mid; be *= 1.02; for (let k = -12; k <= 12; k++) { const b = k / 12 * lim; for (const dm of [-top / 32, 0, top / 32]) { const e = sharp(u => (bm + dm) * (u - mid) + b * ((u - mid) ** 2 - mid * mid / 3)); if (e > be) { be = e; bb = b; } } } }
  if (bb) { let e0 = 0; const m0 = bm; for (const dm of [-top / 32, -top / 64, 0, top / 64, top / 32]) { const e = sharp(u => (m0 + dm) * (u - mid) + bb * ((u - mid) ** 2 - mid * mid / 3)); if (e > e0) { e0 = e; bm = m0 + dm } } }
  // Do the letters get smaller along the way? Then the rows are only crisp when that is undone.
  let bt = 0; if (p.L > p.H * 3.2 && cols.length > 20) {
    const at = (m: number, b: number, t: number) => { const s = new Float32Array(rows + 1), c0 = R * bins; for (const c of cols) { const d = c.u - mid, o = (m * d + (b ? b * (d * d - mid * mid / 3) : 0)) * bins, z = 1 / (1 + t * d); for (let k = 0; k < rows; k++) if (c.v[k]) { const f = (k - c0 - o) * z + c0, j = Math.floor(f), w = f - j; if (j > 0 && j < rows) { s[j] += c.v[k] * (1 - w) * z; s[j + 1] += c.v[k] * w * z } } } let e = 0; for (let k = 2; k < rows; k++) e += (s[k] - s[k - 2]) ** 2; return e }
    const e0 = at(bm, bb, 0), lim = Math.min(0.4, p.L / p.H * 0.05) / p.L; let e1 = e0; const m0 = bm
    for (let k = -10; k <= 10; k++) for (let q = -4; q <= 4; q++) { const t = k / 10 * lim, m = m0 + q * top / 24, e = at(m, bb, t); if (e > e1) { e1 = e; bt = t; bm = m } }
    if (e1 < e0 * 1.06) { bt = 0; bm = m0 } else { for (const dt of [lim / 20, lim / 40]) for (const s of [-1, 1]) { const e = at(bm, bb, bt + dt * s); if (e > e1) { e1 = e; bt += dt * s } } }
  }
  // Written around the start of the line: v = b u^2 + m u + c
  const c = -bm * mid + bb * (mid * mid - mid * mid / 3); p = { ...p, x: p.x - c * Math.sin(p.a), y: p.y + c * Math.cos(p.a), b: bb, m: bm - 2 * bb * mid }
  if (bt) { // measured against the middle, kept against the start
    const k = 1 - bt * mid, t = bt / k; p = { ...p, H: p.H * k, t, L: 2 * p.L / (1 + Math.sqrt(1 + 2 * t * p.L)) } }
  return p
}
/** Letters found on the straightened line, placed back on the picture. */
export function onPic(p: Path, f: Flat, g: Geom): Geom { const u = g.x - f.pad, v = g.y - f.mid, q = toPic(p, u, v), U = u * (1 + p.t * u / 2), k = 1 + p.t * u; return { ...g, x: q.x, y: q.y, size: g.size * k, track: g.track * k, gap: g.gap * k, sigma: g.sigma * k, angle: p.a + Math.atan(p.m + 2 * p.b * U + p.t * v / k) + g.angle, bend: p.b, taper: ((g.taper ?? 0) + p.t) / k / k } }

let seed = 5; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
/** The grain of the paper for every pixel. Where something was printed it is borrowed from bare paper nearby. */
export function grainOf(I: Float32Array, P: Float32Array, busy: Uint8Array, w: number, h: number): Float32Array {
  const R = new Float32Array(w * h * 3), C = 8; seed = 5; for (let i = 0; i < w * h; i++) if (!busy[i]) for (let c = 0; c < 3; c++) R[i * 3 + c] = I[i * 3 + c] - P[i * 3 + c]
  // A speck or a bit of somebody else's ink is not grain, and must not be copied around.
  const some: number[] = []; for (let i = 0, d = Math.max(1, (w * h) >> 13); i < w * h; i += d) if (!busy[i]) some.push(Math.abs(R[i * 3 + 1])); some.sort((a, b) => a - b); const top = Math.max(1.5, (some[some.length >> 1] ?? 0) * 4.5), keep = (v: number) => v > top ? top : v < -top ? -top : v
  // How many busy pixels lie above and to the left, so any block can be checked at once.
  const T = new Int32Array((w + 1) * (h + 1)); for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += busy[y * w + x]; T[(y + 1) * (w + 1) + x + 1] = T[y * (w + 1) + x + 1] + s } }
  const count = (x0: number, y0: number, x1: number, y1: number) => T[y1 * (w + 1) + x1] - T[y0 * (w + 1) + x1] - T[y1 * (w + 1) + x0] + T[y0 * (w + 1) + x0]
  for (let y0 = 0; y0 < h; y0 += C) for (let x0 = 0; x0 < w; x0 += C) {
    const x1 = Math.min(w, x0 + C), y1 = Math.min(h, y0 + C); if (!count(x0, y0, x1, y1)) continue
    let best = 1e9, bx = 0, by = 0; for (let t = 0; t < 60 && best > 0; t++) { const r = 10 + t * 3, dx = Math.round((rnd() * 2 - 1) * r * 1.5), dy = Math.round((rnd() * 2 - 1) * r); if (x0 + dx < 0 || y0 + dy < 0 || x1 + dx > w || y1 + dy > h) continue; const n = count(x0 + dx, y0 + dy, x1 + dx, y1 + dy) + t * 0.01; if (n < best) { best = n; bx = dx; by = dy; if (n < 1) break } }
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * w + x; if (!busy[i]) continue; const j = (y + by) * w + x + bx; if (best < 1e9 && !busy[j]) for (let c = 0; c < 3; c++) R[i * 3 + c] = keep(I[j * 3 + c] - P[j * 3 + c]) }
  }
  return R
}
