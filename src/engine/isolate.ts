import type { Quad, RGB } from './types'
import { dilate, harmonicFill } from './inpaint'

/** A line drawn with the text: under it or through it. It gets longer or shorter with the words. */
export interface Rule { rows: { y: number; a: number }[]; color: RGB; before: number; after: number; skip: boolean; mask: Uint8Array }
export interface Alone {
  J: Float32Array // the picture with only this text left on it
  back: Float32Array | null // what is behind it, null when that is too busy to tell
  alien: Uint8Array // pixels of things next to the text, never to be touched
  rules: Rule[]
  calm: boolean // the paper really is plain, not just mostly
}

const lum = (I: Float32Array, M: Float32Array, i: number) => Math.max(Math.abs(I[i * 3] - M[i * 3]), Math.abs(I[i * 3 + 1] - M[i * 3 + 1]), Math.abs(I[i * 3 + 2] - M[i * 3 + 2]))

/** Tells the text apart from everything around it: icons, borders, neighbouring lines, underlines. */
export function isolate(I: Float32Array, w: number, h: number, q: Quad): Alone {
  const n = w * h, none: Alone = { J: I, back: null, alien: new Uint8Array(n), rules: [], calm: false }
  const ux = (q[1].x - q[0].x + q[2].x - q[3].x) / 2, uy = (q[1].y - q[0].y + q[2].y - q[3].y) / 2, L = Math.hypot(ux, uy), H = Math.hypot((q[3].x - q[0].x + q[2].x - q[1].x) / 2, (q[3].y - q[0].y + q[2].y - q[1].y) / 2)
  const an = Math.atan2(uy, ux), co = Math.cos(an), si = Math.sin(an), cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4, cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4, level = Math.abs(an) < 0.028
  // How deep inside the box a pixel sits. Below zero is outside.
  const U = (i: number) => { const x = i % w + 0.5 - cx, y = (i / w | 0) + 0.5 - cy; return L / 2 - Math.abs(x * co + y * si) }, V = (i: number) => { const x = i % w + 0.5 - cx, y = (i / w | 0) + 0.5 - cy; return H / 2 - Math.abs(-x * si + y * co) }
  const zone = new Uint8Array(n), pu = Math.max(2, H * 0.16), pv = Math.max(2, H * 0.14) // 2 inside, 1 close by
  const inner: number[] = [], band: number[] = []
  for (let i = 0; i < n; i++) { const u = U(i), v = V(i); if (u >= 0 && v >= 0) { zone[i] = 2; inner.push(i) } else if (u >= -pu && v >= -pv) { zone[i] = 1; band.push(i) } }
  if (inner.length < 20) return none

  // A few ways the background could look. The one that explains the most pixels wins.
  const all = inner.concat(band), models: Float32Array[] = []
  const planeOf = (px: number[], start: (i: number, c: number) => number, thr: number[]) => {
    let P = [0, 1, 2].map(() => [0, 0, 0]), at = start
    for (const t of thr) {
      const m = [0, 0, 0, 0, 0], v = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; let k = 0
      for (const i of px) { if (Math.max(Math.abs(I[i * 3] - at(i, 0)), Math.abs(I[i * 3 + 1] - at(i, 1)), Math.abs(I[i * 3 + 2] - at(i, 2))) >= t) continue; const x = i % w - cx, y = (i / w | 0) - cy; k++; m[0] += x; m[1] += y; m[2] += x * x; m[3] += x * y; m[4] += y * y; for (let c = 0; c < 3; c++) { const z = I[i * 3 + c]; v[c][0] += z; v[c][1] += z * x; v[c][2] += z * y } }
      if (k < 12) return null
      P = v.map(b => solve3(k, m, b)); const Q = P; at = (i, c) => Q[c][0] + Q[c][1] * (i % w - cx) + Q[c][2] * ((i / w | 0) - cy)
    }
    const M = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) M[i * 3 + c] = at(i, c); return M
  }
  const mode = (px: number[]) => { const hist = new Map<number, number>(); let b = 0, bn = 0; for (const i of px) { const k = ((I[i * 3] + 6) / 12 | 0) << 12 | ((I[i * 3 + 1] + 6) / 12 | 0) << 6 | ((I[i * 3 + 2] + 6) / 12 | 0), v = (hist.get(k) ?? 0) + (zone[i] === 2 ? 0.6 : 2); hist.set(k, v); if (v > bn) { bn = v; b = k } } return [(b >> 12) * 12, (b >> 6 & 63) * 12, (b & 63) * 12] }
  const md = mode(all), a = planeOf(all, (_, c) => md[c], [18, 18, 12, 12, 12, 12]); if (a) models.push(a)
  const support = (M: Float32Array, px: number[], t: number) => { let k = 0; for (const i of px) if (lum(I, M, i) < t) k++; return k / Math.max(1, px.length) }
  if (!a || support(a, inner, 9) < 0.55) {
    // Slanted gradients: start from the rim of the box instead of from one colour.
    const g = planeOf(band, () => 128, [999, 60, 30, 15, 12]); if (g) models.push(g)
    if (level) { // buttons: every row has its own colour, read just left and right of the words
      const x0 = Math.max(0, Math.floor(cx - L / 2)), x1 = Math.min(w - 1, Math.ceil(cx + L / 2)), m = Math.max(2, Math.round(pu)), M = new Float32Array(n * 3)
      const med = (v: number[]) => v.sort((p, r) => p - r)[v.length >> 1]
      for (let y = 0; y < h; y++) for (let c = 0; c < 3; c++) {
        const l: number[] = [], r: number[] = []; for (let k = 0; k < m; k++) { l.push(I[(y * w + Math.max(0, x0 - k)) * 3 + c]); r.push(I[(y * w + Math.min(w - 1, x1 + k)) * 3 + c]) }
        const p = med(l), s = med(r); for (let x = 0; x < w; x++) M[(y * w + x) * 3 + c] = p + (s - p) * Math.max(0, Math.min(1, (x - x0) / Math.max(1, x1 - x0)))
      }
      models.push(M)
    }
  }
  let M: Float32Array | null = null, best = 0; for (const m of models) { const s = support(m, inner, 9) + 0.3 * support(m, band, 9); if (s > best * 1.08) { best = s; M = m } }
  if (!M) return none
  const inQ = support(M, inner, 12), inB = support(M, band, 9), flat = (inB >= 0.72 && inQ >= 0.12) || (inB >= 0.3 && inQ >= 0.42) || inQ >= 0.6
  if (!flat) return none
  const calm = inQ + inB > 1.25 || inB > 0.85

  let mx = 0; const D = new Float32Array(n); for (let i = 0; i < n; i++) { D[i] = lum(I, M, i); if (zone[i] === 2 && D[i] > mx) mx = D[i] }
  const thr = Math.max(9, mx * 0.09), ink = new Uint8Array(n); for (let i = 0; i < n; i++) if (D[i] > thr) ink[i] = 1

  // A frame goes all the way around the words and has nothing in the middle.
  const rules: Rule[] = [], alien = new Uint8Array(n), strip = new Uint8Array(n)
  {
    const seen = new Uint8Array(n), st: number[] = [], piece: number[] = []
    for (let s = 0; s < n; s++) {
      if (!ink[s] || seen[s]) continue
      st.push(s); seen[s] = 1; piece.length = 0; let a = 1e9, b = -1e9, c = 1e9, d = -1e9
      while (st.length) { const i = st.pop()!, x = i % w, y = i / w | 0, p = (x + 0.5 - cx) * co + (y + 0.5 - cy) * si, r = -(x + 0.5 - cx) * si + (y + 0.5 - cy) * co; piece.push(i); if (p < a) a = p; if (p > b) b = p; if (r < c) c = r; if (r > d) d = r; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (ink[j] && !seen[j]) { seen[j] = 1; st.push(j) } } }
      if (a > -L * 0.42 || b < L * 0.42 || c > -H * 0.36 || d < H * 0.36) continue
      let mid = 0; for (const i of piece) { const x = i % w + 0.5 - cx, y = (i / w | 0) + 0.5 - cy, p = x * co + y * si, r = -x * si + y * co; if (p > a + H * 0.2 && p < b - H * 0.2 && r > c + (d - c) * 0.22 && r < d - (d - c) * 0.22) mid++ }
      if (mid < piece.length * 0.02) for (const i of piece) { alien[i] = 1; ink[i] = 0; strip[i] = 2 }
    }
  }

  // Long thin stretches of ink are lines, not letters.
  if (level) {
    const x0 = Math.max(0, Math.round(cx - L / 2)), x1 = Math.min(w, Math.round(cx + L / 2)), y0 = Math.max(0, Math.round(cy - H * 0.85)), y1 = Math.min(h - 1, Math.round(cy + H * 0.95)), long = Math.max(4, H * 0.42)
    const cover = (y: number) => { let s = 0, run = 0; for (let x = x0; x <= x1; x++) { if (x < x1 && ink[y * w + x]) run++; else { if (run >= long) s += run; run = 0 } } return s / Math.max(1, x1 - x0) }
    const cs: number[] = []; for (let y = y0; y <= y1; y++) cs.push(cover(y))
    for (let k = 0; k < cs.length; k++) {
      if (cs[k] < 0.55) continue
      let e = k; while (e + 1 < cs.length && cs[e + 1] >= 0.45) e++
      const top = y0 + k, bot = y0 + e, thick = e - k + 1; k = e
      if (thick > Math.max(3, H * 0.22)) continue
      // Follow it to both ends. Small breaks are where letters hang through.
      const mid = (y: number) => { let s = 0; for (let x = x0; x < x1; x++) s += D[y * w + x]; return s }; let main = top; for (let y = top; y <= bot; y++) if (mid(y) > mid(main)) main = y
      let l = x0, r = x1 - 1; for (let x = Math.round(cx), gap = 0; x >= 0; x--) { if (ink[main * w + x]) { l = x; gap = 0 } else if (++gap > H * 0.7) break } for (let x = Math.round(cx), gap = 0; x < w; x++) { if (ink[main * w + x]) { r = x; gap = 0 } else if (++gap > H * 0.7) break }
      // Letters can line up too, but only a real line keeps one colour and never lets go. Below the words it may break where letters hang down.
      const seg: number[] = []; let longest = 0; for (let x = l, run = 0; x <= r; x++) { if (ink[main * w + x]) { seg.push(D[main * w + x]); longest = Math.max(longest, ++run) } else run = 0 }
      const mid2 = seg.slice().sort((p, s) => p - s)[seg.length >> 1], even = seg.filter(v => Math.abs(v - mid2) < Math.max(10, mid2 * 0.12)).length / seg.length, low = main > cy + H * 0.2
      if (even < 0.86 || (low ? longest < H * 0.8 : longest < (x1 - x0) * 0.9)) continue
      // The flat feet of heavy letters line up as well. A real line carries on through the gaps between the letters, feet stop there.
      if (low) {
        const y2 = Math.max(0, Math.round(cy - H * 0.5)); let gaps = 0, filled = 0, stood = 0
        for (let x = Math.max(l, x0); x <= Math.min(r, x1 - 1); x++) { let v = 0; for (let y = y2; y < top - 1; y++) v = Math.max(v, D[y * w + x]); if (v < mid2 * 0.5) { gaps++; if (D[main * w + x] > mid2 * 0.75) filled++ } if (top > 1 && D[(top - 2) * w + x] > mid2 * 0.5) stood++ }
        if (gaps >= 2 ? filled < gaps * 0.6 : stood > (r - l + 1) * 0.35) continue
      }
      const own = l > x0 - H * 0.45 && r < x1 + H * 0.45 && l > 0 && r < w - 1
      // Where a letter runs through the line, leave its pixels alone.
      const cross = (x: number) => top > 0 && bot < h - 1 && !!ink[(top - 1) * w + x] && !!ink[(bot + 1) * w + x], mask = new Uint8Array(n), val: number[][] = [[], [], []]
      for (let x = l; x <= r; x++) { if (cross(x)) continue; for (let y = top; y <= bot; y++) if (ink[y * w + x]) mask[y * w + x] = 1; const j = main * w + x; if (ink[j] && !ink[(top - 1) * w + x]) for (let c = 0; c < 3; c++) val[c].push(I[j * 3 + c]) }
      if (val[0].length < 3) continue
      const med = (v: number[]) => v.sort((p, s) => p - s)[v.length >> 1], color = val.map(med) as RGB
      if (own) {
        const rows: Rule['rows'] = []; for (let y = top; y <= bot; y++) { const s: number[] = []; for (let x = l + 1; x < r; x++) { const j = (y * w + x) * 3; if (cross(x) || (top > 0 && ink[(top - 1) * w + x]) || !ink[main * w + x]) continue; let a = 0, b = 0; for (let c = 0; c < 3; c++) { const d = color[c] - M[j + c]; a += (I[j + c] - M[j + c]) * d; b += d * d } s.push(a / (b || 1)) } if (s.length) rows.push({ y, a: Math.max(0, Math.min(1, med(s))) }) }
        let whole = 0, broken = 0; for (let x = l + 2; x < r - 2; x++) if (cross(x) && !cross(x - 1)) { if (ink[main * w + x - 1] && ink[main * w + x - 2]) whole++; else broken++ }
        rules.push({ rows, color, before: x0 - l, after: r + 1 - x1, skip: main > cy + H * 0.15 && whole <= broken, mask })
      } else for (let i = 0; i < n; i++) if (mask[i]) alien[i] = 1
      for (let i = 0; i < n; i++) if (mask[i]) { strip[i] = 1; ink[i] = 0 }
    }
  }

  // A faint shadow can tie a letter to something outside the box. The strong ink alone tells them apart.
  const apart = (piece: number[]): Set<number> | null => {
    const lim = Math.max(thr * 1.6, mx * 0.4), core = new Set<number>(); let any = 0; for (const i of piece) if (D[i] > lim) { core.add(i); if (zone[i] === 2) any++ } if (any < H * 0.3) return null
    const kept = new Set<number>(), go: number[] = [], part: number[] = []
    for (const s of [...core]) { if (!core.has(s)) continue; go.push(s); core.delete(s); part.length = 0; let ins = 0, sum = 0; while (go.length) { const i = go.pop()!, x = i % w, y = i / w | 0; part.push(i); sum += D[i]; if (zone[i] === 2) ins += D[i]; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy, j = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && core.has(j)) { core.delete(j); go.push(j) } } } if (ins > sum * 0.8 && part.length > 3) for (const i of part) kept.add(i) }
    if (!kept.size) return null; const mine = new Set(piece); let rim = [...kept]; for (let r = 0; r < 2; r++) { const next: number[] = []; for (const i of rim) for (const j of [i % w ? i - 1 : -1, i % w < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && mine.has(j) && !kept.has(j) && D[j] <= lim) { kept.add(j); next.push(j) } rim = next } return kept
  }

  // Everything still standing is sorted piece by piece. A piece that is mostly outside the box is not ours.
  const seen = new Uint8Array(n), st: number[] = [], piece: number[] = []
  for (let s = 0; s < n; s++) {
    if (!ink[s] || seen[s]) continue
    st.push(s); seen[s] = 1; piece.length = 0; let ins = 0, sum = 0
    while (st.length) { const i = st.pop()!, x = i % w, y = i / w | 0; piece.push(i); sum += D[i]; if (zone[i] === 2) ins += D[i]; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (ink[j] && !seen[j]) { seen[j] = 1; st.push(j) } } }
    const ours = ins > sum * 0.5; if (ours && !piece.some(i => V(i) < -H * 0.42 || U(i) < -H * 0.42)) continue // tails may hang out of the box, as long as they end there
    const joined = ours && piece.some(i => !zone[i] && D[i] > mx * 0.5) // a letter touching the next line
    const kept = !ours ? apart(piece) : null // a letter in the shadow of something that is not ours
    for (const i of piece) if (kept?.has(i)) continue; else if (!ours || (joined && (V(i) < -1 || U(i) < -1)) || (!zone[i] && (D[i] > mx * 0.5 || U(i) < -H * 0.45 || V(i) < -H * 0.45))) alien[i] = 1 // glows and shadows may stick out a bit
  }
  // If that would throw away letters, because scenery runs into them, the paper is not plain enough for this.
  let strong = 0, lost = 0; for (let i = 0; i < n; i++) if (zone[i] === 2 && !strip[i] && D[i] > mx * 0.6) { const y = -((i % w) + 0.5 - cx) * si + ((i / w | 0) + 0.5 - cy) * co; if (Math.abs(y) < H * 0.3) { strong++; if (alien[i]) lost++ } }
  if (lost > strong * 0.08 && lost > 6) return none
  const own = new Uint8Array(n); for (let i = 0; i < n; i++) if (ink[i] && !alien[i]) own[i] = 1
  // Soft edges belong to whatever they are the edge of.
  const wide = dilate(alien, w, h, 1); for (let i = 0; i < n; i++) if (wide[i] && !own[i] && !strip[i]) alien[i] = 1
  const hole = dilate(ink, w, h, 1); for (let i = 0; i < n; i++) if (alien[i] || strip[i]) hole[i] = 1
  // Borders and icons are painted over with what is behind the words, not with whatever lies past them.
  const base = I.slice(); for (let i = 0; i < n; i++) if (alien[i]) { base[i * 3] = M[i * 3]; base[i * 3 + 1] = M[i * 3 + 1]; base[i * 3 + 2] = M[i * 3 + 2]; if (!zone[i]) hole[i] = 0 }
  const back = harmonicFill(base, hole, w, h), J = I.slice()
  for (let i = 0; i < n; i++) if (alien[i] || strip[i]) for (let c = 0; c < 3; c++) J[i * 3 + c] = back[i * 3 + c]
  return { J, back, alien, rules, calm }
}

function solve3(n: number, m: number[], b: number[]) {
  const A = [[n, m[0], m[1], b[0]], [m[0], m[2] + 1e-3, m[3], b[1]], [m[1], m[3], m[4] + 1e-3, b[2]]]
  for (let i = 0; i < 3; i++) { let p = i; for (let j = i + 1; j < 3; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j; [A[i], A[p]] = [A[p], A[i]]; const d = A[i][i] || 1e-9; for (let j = 0; j < 3; j++) if (j !== i) { const f = A[j][i] / d; for (let k = i; k < 4; k++) A[j][k] -= f * A[i][k] } }
  return A.map((r, i) => r[3] / (r[i] || 1e-9))
}
