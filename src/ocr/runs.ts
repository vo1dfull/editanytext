import type { Pt, Quad, RGB } from '../engine/types'
import { inkOf, labels, looks, rooms, turns } from './looks'

/** `to` puts a place in the strip (0..1 both ways) back in the picture. */
export interface Line { to: (u: number, v: number) => Pt; chars: { c: string; at: number }[]; conf: number; strip: ImageData
  /** How far the line strays from straight between two places on it, in strip heights. Only lines on curled pages have this. */
  sag?: (a: number, b: number) => number }
export interface Run { quad: Quad; text: string; conf: number; color: RGB }

/** The colour of the paper along a line, when the light on it is uneven, as in a photo: one value per column for the upper and lower half. Null when the light is even. */
function light(d: Uint8ClampedArray, W: number, H: number, jump = 16): Float32Array[] | null {
  const B = 32, n = Math.floor(W / B); if (n < 3) return null
  const step = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), rows = [0, 1].map(half => {
    const Y0 = half * (H >> 1), Y1 = Y0 + (H >> 1), at: number[][] = []
    for (let k = 0; k < n; k++) { // the most common brightness of each stretch
      const h = new Float32Array(66); for (let y = Y0; y < Y1; y++) for (let x = k * B; x < (k + 1) * B; x++) { const i = (y * W + x) * 4; h[(d[i] + d[i + 1] * 2 + d[i + 2]) >> 4]++ }
      let b = 1; for (let i = 1; i < 64; i++) if (h[i - 1] + h[i] + h[i + 1] > h[b - 1] + h[b] + h[b + 1]) b = i
      const s = [0, 0, 0, 0]; for (let y = Y0; y < Y1; y++) for (let x = k * B; x < (k + 1) * B; x++) { const i = (y * W + x) * 4; if (Math.abs(((d[i] + d[i + 1] * 2 + d[i + 2]) >> 4) - b) < 2) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; s[3]++ } } at.push([s[0] / s[3], s[1] / s[3], s[2] / s[3]])
    }
    return at.map((_, k) => [0, 1, 2].map(c => { const v = at.slice(Math.max(0, k - 2), k + 3).map(a => a[c]).sort((p, q) => p - q); return v[v.length >> 1] }))
  })
  // Light changes slowly. A jump is a different surface, and that is left alone.
  let far = 0; for (let k = 0; k < n; k++) { const e = step(rows[0][k], rows[1][k]); if (e > jump * 1.5) return null; far = Math.max(far, e) } for (const m of rows) for (let k = 0; k < n; k++) { if (k && step(m[k], m[k - 1]) > jump) return null; far = Math.max(far, step(m[k], rows[0][0])) } if (far < 7) return null
  return rows.map(m => { const o = new Float32Array(W * 3); for (let x = 0; x < W; x++) { const f = Math.max(0, Math.min(n - 1, (x + 0.5) / B - 0.5)), k = Math.min(n - 2, f | 0), t = f - k; for (let c = 0; c < 3; c++) o[x * 3 + c] = m[k][c] * (1 - t) + m[k + 1][c] * t } return o })
}

/** How different two colours are, brightness aside. */
const tint = (a: RGB, b: RGB) => { const d = [0, 1, 2].map(k => a[k] - b[k]), m = (d[0] + d[1] + d[2]) / 3; return Math.hypot(d[0] - m, d[1] - m, d[2] - m) }
/** Prices, times and dates in typewriter letters have wide gaps around their dots, but no spaces. */
const tied = (t: { c: string }[], a: number, b: number) => /[.,:'’\/]/.test(t[b].c) || (/[.,:'’\/]/.test(t[a].c) && /\d/.test(t[b].c) && a > 0 && /\d/.test(t[a - 1].c))

/** Calms the grain of a dark photo. */
function calm(d: Uint8ClampedArray, W: number, H: number) {
  const t = new Uint16Array(W * H * 4), o = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, a = x ? i - 4 : i, b = x < W - 1 ? i + 4 : i; for (let c = 0; c < 3; c++) t[i + c] = d[a + c] + d[i + c] + d[b + c] }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, a = y ? i - W * 4 : i, b = y < H - 1 ? i + W * 4 : i; for (let c = 0; c < 3; c++) o[i + c] = (t[a + c] + t[i + c] + t[b + c]) / 9; o[i + 3] = 255 }
  return o
}

/** Cuts a line into runs that share one look: split at wide gaps and where the colour changes. */
export function splitRuns(l: Line): Run[] {
  const { strip } = l, W = strip.width, H = strip.height; let d = strip.data
  // Background = most common colour in the strip.
  const hist = new Uint32Array(4096), shade = new Uint16Array(W * H); for (let i = 0; i < W * H; i++) hist[shade[i] = (d[i * 4] >> 4) << 8 | (d[i * 4 + 1] >> 4) << 4 | d[i * 4 + 2] >> 4]++
  let bn = 0; for (const n of hist) if (n > bn) bn = n; const bk = shade.find(k => hist[k] === bn)!
  const s = [0, 0, 0, 0]; for (let i = 0; i < W * H; i++) { if (shade[i] === bk) { s[0] += d[i * 4]; s[1] += d[i * 4 + 1]; s[2] += d[i * 4 + 2]; s[3]++ } }
  const bg = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; let same = 0
  // Grain spreads one paper over many shades. If most of the strip is near one colour, that is the paper all the same.
  const rough = bn / (W * H) <= 0.3; if (rough) d = calm(d, W, H)
  const lit = light(d, W, H, rough ? 44 : 16), grainy = !lit && rough; if (grainy) for (let k = 0; k < 2; k++) { const t = [0, 0, 0, 0]; for (let i = 0; i < W * H; i++) if (Math.hypot(d[i * 4] - bg[0], d[i * 4 + 1] - bg[1], d[i * 4 + 2] - bg[2]) < 28) { t[0] += d[i * 4]; t[1] += d[i * 4 + 1]; t[2] += d[i * 4 + 2]; t[3]++ } for (let c = 0; c < 3; c++) bg[c] = t[c] / t[3] }
  const D = new Float32Array(W * H); let mx = 0
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    let [r, g, b] = bg; if (lit) { const f = (y + 0.5) / H * 2 - 0.5, p = lit[0], q = lit[1], j = x * 3; r = p[j] + (q[j] - p[j]) * f; g = p[j + 1] + (q[j + 1] - p[j + 1]) * f; b = p[j + 2] + (q[j + 2] - p[j + 2]) * f }
    r -= d[i * 4]; g -= d[i * 4 + 1]; b -= d[i * 4 + 2]; D[i] = Math.sqrt(r * r + g * g + b * b); if (D[i] > mx) mx = D[i]; if (D[i] < (rough ? 24 : 14)) same++
  }
  const flat = rough ? same / (W * H) >= 0.5 : (lit ? same : bn) / (W * H) > 0.3
  // Grain in a dark photo is not ink: ask for more contrast, and for more than a lone speck in a column or row.
  const tally = new Uint32Array(64); for (let i = 0; i < W * H; i += 3) tally[Math.min(63, D[i] | 0)]++
  let grain = 0; for (let n = 0; grain < 63 && (n += tally[grain]) < W * H / 6;) grain++
  const noisy = flat && grain >= 4, speck = noisy ? 1 : 0, thr = Math.max(18, mx * 0.22, noisy ? Math.min(mx * 0.45, grain * 3.6) : 0), col = new Float32Array(W)
  for (let x = 0; x < W; x++) { let n = 0; for (let y = 2; y < H - 2; y++) if (D[y * W + x] > thr) n++; col[x] = n > speck ? n : 0 }
  const text = l.chars, at = text.map(c => c.at * W)
  /** Widest empty stretch between two letters. */
  const gap = (a: number, b: number) => { let best = 0, mid = (a + b) / 2, run = 0; for (let x = Math.max(0, Math.floor(a)); x <= Math.min(W - 1, Math.ceil(b)); x++) { if (col[x] <= 0) { run++; if (run > best) { best = run; mid = x - run / 2 + 0.5 } } else run = 0 } return { size: best, mid } }

  type Word = { c: string; x0: number; x1: number; a: number; b: number; color: RGB | null; gapBefore: number }
  const words: Word[] = []; let cur = '', start = 0, before = 0, first = 0, prev = -1
  const close = (end: number) => { if (cur) words.push({ c: cur, x0: start, x1: end, a: first, b: prev, color: null, gapBefore: before }); cur = '' }
  // Typical space between neighbouring letters, to notice spaces the reader skipped.
  const inner: number[] = []; for (let i = 1; i < text.length; i++) if (text[i].c !== ' ' && text[i - 1].c !== ' ') inner.push(gap(at[i - 1], at[i]).size)
  inner.sort((a, b) => a - b); const mid = inner[inner.length >> 1] ?? 0, wide = Math.max(H * 0.3, mid * 2 + H * 0.17)
  for (let i = 0; i < text.length; i++) {
    if (text[i].c === ' ') continue
    if (prev >= 0) { const g = gap(at[prev], at[i]); if (i - prev > 1 || (flat && g.size > wide * (tied(text, prev, i) ? 1.6 : 1))) { close(g.mid); start = g.mid; before = g.size } }
    if (!cur) first = i; cur += text[i].c; prev = i
  }
  close(W)
  if (words.length > 1 && /^[•●▪■◦○‣·*–-]$/.test(words[0].c)) words.shift() // a bullet is not part of the sentence
  if (!words.length) return []
  if (flat) for (const w of words) {
    let sw = 0; const c = [0, 0, 0]; let m = 0
    for (let y = 2; y < H - 2; y++) for (let x = Math.max(0, w.x0 | 0); x < Math.min(W, w.x1); x++) m = Math.max(m, D[y * W + x])
    for (let y = 2; y < H - 2; y++) for (let x = Math.max(0, w.x0 | 0); x < Math.min(W, w.x1); x++) { const i = y * W + x; if (D[i] > m * 0.8 && D[i] > thr) { sw++; for (let k = 0; k < 3; k++) c[k] += d[i * 4 + k] } }
    if (sw) w.color = [c[0] / sw, c[1] / sw, c[2] / sw]
  }
  // An arrow, a dot or an icon standing apart at either end was not read as a letter, so it is not part of the text.
  if (flat && at.length) {
    const f = words[0], z = words[words.length - 1], apart = Math.max(H * 0.2, mid * 1.5 + 3)
    // The reader may place a letter a little past its ink, so step onto it first.
    const onto = (x: number, d: number) => { let i = Math.max(0, Math.min(W - 1, Math.round(x))); for (let k = 0; k < H && i > 0 && i < W - 1 && !col[i]; k++) i += d; return i }
    for (let x = onto(at[text.findIndex(c => c.c !== ' ')], 1), run = 0; x >= Math.max(0, f.x0); x--) { if (col[x]) run = 0; else if (++run > apart) { f.x0 = x + run / 2; break } }
    let e = text.length - 1; while (e > 0 && text[e].c === ' ') e--
    for (let x = onto(at[e], -1), run = 0; x < W; x++) { if (col[x]) run = 0; else if (++run > apart) { z.x1 = x - run / 2; break } }
  }
  // How wide a gap has to be to separate two things. A typewriter's space is as wide as a letter, and a line full of equal gaps is one sentence.
  const steps: number[] = []; for (let i = 1; i < text.length; i++) if (text[i].c !== ' ' && text[i - 1].c !== ' ') steps.push(at[i] - at[i - 1])
  steps.sort((a, b) => a - b); const spaces = words.slice(1).map(w => w.gapBefore).sort((a, b) => a - b), apart = Math.max(H * 0.75, Math.min(H * 1.5, ((steps[steps.length >> 1] ?? 0) + mid) * 1.3), spaces.length > 2 ? Math.min(H * 1.7, ((steps[steps.length >> 1] ?? 0) + mid) * 1.9, spaces[spaces.length - 1 >> 1] * 2) : 0)
  // Where the letters change their size or weight, or one label ends and the next begins. A poor reading can't be trusted with that.
  const turn = new Set<number>(), K = words.length > 1 && l.conf >= 0.8 ? inkOf(d, W, H, at) : null, room = K && rooms(K, W, H, words, at), wideAt = (i: number) => (flat ? words[i].gapBefore : room ? room[i].wide : 0) > apart
  if (K && room) { const ks = looks(K, W, H, words, text, at), cuts = turns(ks, room, H); for (const i of cuts) turn.add(i); [0, ...cuts].forEach((s, k) => { for (const i of labels(ks, room, words, steps[steps.length >> 1] ?? 0, wideAt, s, cuts[k])) turn.add(i) }); }
  const runs: Word[][] = [[words[0]]]
  for (let i = 1; i < words.length; i++) {
    const a = words[i - 1], b = words[i], far = wideAt(i)
    // In a photo the light alone can make the same ink look brighter further on, so there it is the tint that counts.
    const hue = a.color && b.color && (Math.hypot(...[0, 1, 2].map(k => a.color![k] - b.color![k])) > (lit || rough ? 110 : 70) || ((lit || rough) && tint(a.color, b.color) > 45))
    if (far || hue || turn.has(i)) runs.push([b]); else runs[runs.length - 1].push(b)
  }
  const map = l.to, seenAt = at.filter((_, i) => text[i].c !== ' '), ends = seenAt.length ? [seenAt[0], seenAt[seenAt.length - 1]] : null
  // A box has four straight sides, so on a curled page a long line is handed over in a few pieces, each as good as straight.
  if (l.sag) for (let i = 0; i < runs.length; i++) {
    const ws = runs[i], a = ws[0].x0, b = ws[ws.length - 1].x1, ok = (p: Word[]) => p.length < 2 || l.sag!(p[0].x0 / W, p[p.length - 1].x1 / W) < 0.2
    for (let n = 1; n <= ws.length; n++) {
      const ps: Word[][] = Array.from({ length: n }, () => []); for (const w of ws) ps[Math.min(n - 1, Math.floor(((w.x0 + w.x1) / 2 - a) / (b - a) * n))].push(w)
      const got = ps.filter(p => p.length); if (n < ws.length && !got.every(ok)) continue
      runs.splice(i, 1, ...got); i += got.length - 1; break
    }
  }
  return runs.map((ws): Run => {
    let x0 = ws[0].x0, x1 = ws[ws.length - 1].x1, y0 = 0, y1 = H
    // On a busy picture ink can't be told apart, so go by where the letters are.
    if (!flat && ends) { const r = Math.max(H * 0.52, (steps[steps.length >> 1] ?? 0) * 0.8); if (ws === runs[0]) x0 = Math.max(x0, ends[0] - r); if (ws === runs[runs.length - 1]) x1 = Math.min(x1, ends[1] + r) }
    // Next to a cut, begin and end where the letters do.
    if (!flat && K) { const ink = (x: number) => { let n = 0; for (let y = 6; y < H - 6; y++) if (K[y * W + x] > 40) n++; return n > 1 }, r = H * 0.7; if (ws !== runs[0]) { let x = Math.round(x0); while (x < x0 + r && x < W - 1 && !ink(x)) x++; x0 = x - 1 } if (ws !== runs[runs.length - 1]) { let x = Math.round(x1); while (x > x1 - r && x > 0 && !ink(x)) x--; x1 = x + 2 } }
    if (flat) { // shrink to the ink
      let a = Math.max(0, Math.floor(x0)), b = Math.min(W - 1, Math.ceil(x1)); while (a < b && !col[a]) a++; while (b > a && !col[b]) b--
      const row = (y: number) => { let n = 0; for (let x = a; x <= b; x++) if (D[y * W + x] > thr) n++; return n > speck * 2 ? n : 0 }
      let t = 0, e = H - 1; while (t < H / 2 && !row(t)) t++; while (e > H / 2 && !row(e)) e--
      // Bits of the lines above and below can reach into the strip. They touch its edge and there is (nearly) nothing between them and this line.
      const rows = Array.from({ length: H }, (_, y) => row(y)), most = Math.max(...rows.slice(H * 0.3 | 0, H * 0.7 | 0)), thin = most * 0.14
      if (t < 2) { let y = Math.round(H * 0.42), lo = -1; for (; y > 0; y--) if (rows[y] <= thin) { lo = y; break } if (lo > 0) { let m = lo; while (m > 0 && rows[m - 1] <= rows[m]) m--; if (rows.slice(0, m).some(v => v > thin) || rows[0]) t = m + 1 } }
      if (e > H - 3) { let y = Math.round(H * 0.66), lo = -1; for (; y < H - 1; y++) if (rows[y] <= thin) { lo = y; break } if (lo > 0) { let m = lo; while (m < H - 1 && rows[m + 1] <= rows[m]) m++; if (rows.slice(m + 1).some(v => v > thin) || rows[H - 1]) e = m - 1 } }
      x0 = a - 1; x1 = b + 2; if (e - t > H * 0.25) { y0 = Math.max(0, t - 1.5); y1 = Math.min(H, e + 2.5) }
    }
    return { quad: [map(x0 / W, y0 / H), map(x1 / W, y0 / H), map(x1 / W, y1 / H), map(x0 / W, y1 / H)], text: ws.map(w => w.c).join(' '), conf: l.conf, color: ws[0].color ?? [0, 0, 0] }
  }).filter(r => /[\p{L}\p{N}\p{Sc}]/u.test(r.text)) // lone dashes and dots are icons or noise
}
