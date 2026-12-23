/** What can be told about the letters of a word: how tall those of each kind are, and how thick its strokes are. */
export interface Look { x: number[]; c: number[]; a: number[]; d: number[]; o: number[]; stroke: number; n: number }
interface Word { x0: number; x1: number; a: number; b: number }

/** Anything paler than this is paper. */
const thr = 24
/** Which height a letter reaches: x like an x, c a capital, a one with a stem going up, d a figure, o a figure that is small in old books. The rest don't say. */
const kind = (c: string): 'x' | 'c' | 'a' | 'd' | 'o' | '' => /^[acemnorsuvwxz]$/.test(c) ? 'x' : /^[ABCDEFGHIKLMNOPRSTUVWXYZ]$/.test(c) ? 'c' : /^[bdhkl]$/.test(c) ? 'a' : /^[3-9]$/.test(c) ? 'd' : /^[012]$/.test(c) ? 'o' : ''

/** Highest value within `R` places along every row (or column, `down`), the same work for any reach. */
function most(src: Uint8Array, W: number, H: number, R: number, down: boolean): Uint8Array {
  const K = R * 2 + 1, o = new Uint8Array(W * H)
  if (!down) {
    const T = W + R * 2, l = new Uint8Array(T), A = new Uint8Array(T), B = new Uint8Array(T)
    for (let y = 0; y < H; y++) {
      const z = y * W; l.fill(src[z], 0, R); l.set(src.subarray(z, z + W), R); l.fill(src[z + W - 1], R + W)
      for (let s = 0; s < T; s += K) { const e = Math.min(T, s + K); let m = 0; for (let i = s; i < e; i++) { if (l[i] > m) m = l[i]; A[i] = m } m = 0; for (let i = e - 1; i >= s; i--) { if (l[i] > m) m = l[i]; B[i] = m } }
      for (let x = 0; x < W; x++) { const u = B[x], v = A[x + K - 1]; o[z + x] = u > v ? u : v }
    }
    return o
  }
  const T = H + R * 2, A = new Uint8Array(T * W), B = new Uint8Array(T * W), at = (i: number) => Math.max(0, Math.min(H - 1, i - R)) * W
  for (let s = 0; s < T; s += K) {
    const e = Math.min(T, s + K)
    for (let i = s; i < e; i++) { const p = at(i), q = i * W; if (i === s) A.set(src.subarray(p, p + W), q); else for (let x = 0; x < W; x++) { const u = A[q - W + x], v = src[p + x]; A[q + x] = u > v ? u : v } }
    for (let i = e - 1; i >= s; i--) { const p = at(i), q = i * W; if (i === e - 1) B.set(src.subarray(p, p + W), q); else for (let x = 0; x < W; x++) { const u = B[q + W + x], v = src[p + x]; B[q + x] = u > v ? u : v } }
  }
  for (let y = 0; y < H; y++) { const p = y * W, q = (y + K - 1) * W; for (let x = 0; x < W; x++) { const u = B[p + x], v = A[q + x]; o[p + x] = u > v ? u : v } }
  return o
}
/** Ink, whatever the paper: all that is darker (or lighter) than everything close around it. Broad shapes, shadows and slow changes of colour drop out. */
export function inkOf(p: Uint8ClampedArray, W: number, H: number, at: number[]): Uint8Array {
  const N = W * H, L = new Uint8Array(N); for (let i = 0, j = 0; i < N; i++, j += 4) L[i] = (p[j] + p[j + 1] * 2 + p[j + 2]) >> 2
  // Letters sit in the middle rows, with paper above and below: that says whether they are the dark or the light part.
  let s = 0; for (const c of at) { const x = Math.max(0, Math.min(W - 1, Math.round(c))); for (let q = Math.max(0, x - 6); q <= Math.min(W - 1, x + 6); q++) { let m = 0, e = 0; for (let y = 16; y < 32; y++) m += L[y * W + q]; for (let y = 2; y < 6; y++) e += L[y * W + q] + L[(H - 1 - y) * W + q]; s += m / 16 - e / 8 } }
  if (s > 0) for (let i = 0; i < N; i++) L[i] = 255 - L[i]
  // Fill everything narrower than the reach with the paper around it; what that changed is ink.
  const c = most(most(L, W, H, 8, false), W, H, 8, true); for (let i = 0; i < N; i++) c[i] = 255 - c[i]
  const o = most(most(c, W, H, 8, false), W, H, 8, true); for (let i = 0; i < N; i++) o[i] = 255 - o[i] - L[i]
  return o
}

const mid = (a: number[]) => { const s = a.slice().sort((p, q) => p - q), n = s.length; return (s[n >> 1] + s[n - 1 >> 1]) / 2 }

export function looks(D: Uint8Array, W: number, H: number, words: Word[], text: { c: string }[], at: number[]): Look[] {
  const cols = new Float32Array(W); for (let y = 2; y < H - 2; y++) for (let x = 0, i = y * W; x < W; x++, i++) { const v = D[i]; if (v > thr) cols[x] += v }
  const steps: number[] = []; for (const w of words) for (let i = w.a; i < w.b; i++) steps.push(at[i + 1] - at[i]); const step = steps.length ? mid(steps) : H * 0.4
  return words.map((w, wi) => {
    const k: Look = { x: [], c: [], a: [], d: [], o: [], stroke: 0, n: 0 }
    // Letters touch, so cut where there is least ink. The outer letters end at the first gap, for things may stand next to them.
    const least = (p: number, q: number, m: number) => { p = Math.max(0, Math.ceil(p)); q = Math.min(W - 1, Math.floor(q)); let best = 1e9, x = m; for (let c = p; c <= q; c++) { const v = cols[c] + Math.abs(c - m) * 2; if (v < best) { best = v; x = c } } return Math.max(0, Math.min(W - 1, Math.round(x))) }
    const wide = Math.max(step * 1.2, H * 0.35), cut = [least(Math.max(w.x0, at[w.a] - wide), at[w.a] - 3, at[w.a] - step * 0.5)]
    for (let i = w.a; i < w.b; i++) cut.push(least(at[i], at[i + 1], (at[i] + at[i + 1]) / 2)); cut.push(least(at[w.b] + 3, Math.min(w.x1, at[w.b] + wide), at[w.b] + step * 0.5))
    const m = cut.length - 1, X0 = cut[0], X1 = cut[m]
    // The darkest spot of each letter, specks aside; the middle one says what full ink is here.
    const top: number[] = []; for (let i = 0; i < m; i++) { let m = 0; for (let y = 2; y < H - 3; y++) for (let x = cut[i], j = y * W + x; x < cut[i + 1]; x++, j++) { const v = D[j] + D[j + 1] + D[j + W] + D[j + W + 1]; if (v > m) m = v } top.push(m / 4) }
    const full = mid(top); if (full < thr * 1.6) return k // too faint to say
    let up = H, down = 0
    // Letters that look alike in both sizes don't tell when there is nothing else in the word.
    let word = ''; for (let i = w.a; i <= w.b; i++) word += text[i].c; const vague = /^[^\p{L}\p{N}]*[cosvwxz0]+[^\p{L}\p{N}]*$/iu.test(word), row = new Float32Array(H + 1)
    for (let i = 0; i < m; i++) {
      const c = text[w.a + i].c, t = vague ? '' : kind(c); if (/[\p{L}\p{N}]/u.test(c)) k.n++; if (!t) continue
      // A letter cut off by the end of the strip says nothing. Tall neighbours lean over a small letter a little, so stay clear of them. Round tops are thin and pale: go well below full ink for those.
      if (cut[i + 1] < W - 1 ? cut[i] < 1 && cols[1] > 0 : cols[W - 2] > 0) continue
      const e = t === 'x' ? Math.max(1, Math.round((cut[i + 1] - cut[i]) * 0.12)) : 0, p = cut[i] + e, q = cut[i + 1] - e, low = Math.max(thr * 0.8, Math.min(full, top[i]) * 0.38); let run = 0, best = 0, end = 0
      for (let y = 0; y < H; y++) { let v = 0; for (let x = p, j = y * W + p; x <= q; x++, j++) if (D[j] > v) v = D[j]; row[y] = v } row[H] = 0
      // A pale stroke may leave a hole of a row or two.
      for (let y = 0; y <= H; y++) if (row[y] > low) run++; else { if (run && y + 2 < H && row[y] > low * 0.4 && (row[y + 1] > low || (row[y + 1] > low * 0.4 && row[y + 2] > low))) { run++; continue } if (run > best) { best = run; end = y } run = 0 }
      // To a part of a row: where the ink passes that strength. Ink running into the edge belongs to more than this letter.
      const y0 = end - best; if (best > H * (t === 'x' ? 0.17 : 0.24) && y0 > 0 && end < H) { up = Math.min(up, y0); down = Math.max(down, end); k[t].push(best - 1 + Math.min(1, (row[y0] - low) / Math.max(1, row[y0] - row[y0 - 1])) + Math.min(1, (row[end - 1] - low) / Math.max(1, row[end - 1] - row[end]))) }
    }
    // Things standing next to the line would count as strokes, so leave out its first and last letter.
    let area = 0, edge = 0; const f = 1 / full, S0 = !wi && m > 2 ? cut[1] : X0, S1 = wi === words.length - 1 && m > 2 ? cut[m - 1] : X1
    for (let y = up - 1; y <= down && y < H - 1; y++) for (let x = S0, i = y * W + x; x < S1; x++, i++) { const v = Math.min(1, D[i] * f), g = Math.min(1, D[i + 1] * f) - v, h = Math.min(1, D[i + W] * f) - v, s = g * g + h * h; if (v > 0.25) area += v; if (s > 0.015) edge += Math.sqrt(s) }
    k.stroke = edge ? 2 * area / edge : 0; return k
  })
}

type Kind = 'x' | 'c' | 'a' | 'd' | 'o'
/** How many times higher the first kind may be than the second within one font and size: from, to. */
const SPAN: Record<string, [number, number]> = { xx: [1, 1], cc: [1, 1], aa: [1, 1], dd: [1, 1], oo: [1, 1], ca: [0.86, 1.1], cd: [0.93, 1.12], ad: [0.92, 1.25], co: [0.93, 1.75], ao: [0.92, 1.85], do: [1, 1.75], cx: [1.2, 2.1], ax: [1.2, 2.3], dx: [1.15, 2.1], ox: [0.95, 2.1] }
const KINDS: Kind[] = ['x', 'c', 'a', 'd', 'o']

/** Do the words on the two sides of a gap look different? 0 is no, more is surer. The words nearest the gap count, since a line seen at an angle gets smaller bit by bit. */
function step(L: Look[], R: Look[]): number {
  const near = (ws: Look[], k: Kind, back: boolean) => { const o: number[] = []; for (let i = 0; i < 4 && i < ws.length && o.length < 6; i++) o.push(...(back ? ws[i][k].slice().reverse() : ws[i][k])); return o.slice(0, 6) }
  const l = KINDS.map(k => near(L, k, true)), r = KINDS.map(k => near(R, k, false)), ends = (a: number[]) => { const s = a.slice().sort((p, q) => p - q), n = s.length > 3 ? 1 : 0; return [s[n], s[s.length - 1 - n]] }
  const xs = [...l[0], ...r[0]], tall = xs.length ? mid(xs) : mid([...l.slice(1).flat(), ...r.slice(1).flat(), 0, 0]) * 0.7
  // Bold next to regular: every word on one side has thicker strokes than every word on the other. In a blur all strokes look thick, so the difference has to be larger there, and past some point nothing can be said. Capitals are a little bolder than small letters.
  const thick = (ws: Look[]) => { const o: number[] = []; let n = 0; for (const w of ws) { if (w.n > 1 && w.stroke) { o.push(w.stroke); n += w.n } if (n > 9) break } return { o, n } }, p = thick(L), q = thick(R), t = p.n && q.n ? mid(p.o) / mid(q.o) : 1; let bold = 0
  const soft = p.n > 3 && q.n > 3 && tall ? Math.sqrt(mid(p.o) * mid(q.o)) / tall : 1
  if (soft < 0.4) { const far = Math.max(t, 1 / t), gap = t > 1 ? Math.min(...p.o) / Math.max(...q.o) : Math.min(...q.o) / Math.max(...p.o), need = 1.25 + Math.max(0, soft - 0.24) * 1.2 + (!l[0].length === !r[0].length ? 0 : 0.08); if (far > need && gap > 1 + (need - 1) * 0.62) bold = Math.log(far) / Math.log(need) }
  const found: { e: number; n: number; same: boolean }[] = [], alike: number[] = [], usedL = new Set<number>(), usedR = new Set<number>(); let no = false
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const A = l[i], B = r[j]; if (!A.length || !B.length) continue
    const span = SPAN[KINDS[i] + KINDS[j]] ?? (SPAN[KINDS[j] + KINDS[i]].map(v => 1 / v).reverse() as [number, number]), m = mid(A) / mid(B), same = i === j, e = m > span[1] ? m / span[1] : m < span[0] ? m / span[0] : 1, big = Math.max(e, 1 / e), n = Math.min(A.length, B.length)
    if (same) alike.push(m); if (same && big < (n > 2 ? 1.2 : 1.12)) no = true
    if (big < (same ? 1.2 : 1.15)) continue
    // The letters right at the gap must differ about as much, or it is one line that shrinks slowly.
    const at = (n: number) => { const v = mid(A.slice(0, n)) / mid(B.slice(0, n)) / (e > 1 ? span[1] : span[0]); return e > 1 ? v : 1 / v }; if (Math.min(at(1), at(2)) < 1 + (big - 1) * 0.65) { if (same) no = true; continue }
    const [a0, a1] = ends(A), [b0, b1] = ends(B); if (a1 > a0 * 1.3 || b1 > b0 * 1.3) { if (same) no = true; continue }
    const clear = e > 1 ? a0 / b1 / span[1] : b0 / a1 * span[0]; if (clear < (same ? 1.08 : 1)) { if (same) no = true; continue }
    found.push({ e, n, same }); usedL.add(i); usedR.add(j)
  }
  if (no || !found.length || found.some(f => (f.e > 1) !== (found[0].e > 1))) return bold
  const up = found[0].e > 1, more = up ? t : 1 / t, sum = found.reduce((n, f) => n + f.n, 0), best = Math.exp(found.reduce((v, f) => v + Math.abs(Math.log(f.e)) * f.n, 0) / sum), count = (a: number[][], u: Set<number>) => { let n = 0; for (const i of u) n += a[i].length; return n }
  // Letters of every kind must agree on it. One letter alone is only believed when its strokes are different as well.
  if (alike.some(m => (up ? m : 1 / m) < 1 + (best - 1) * 0.5)) return bold
  const few = Math.min(count(l, usedL), count(r, usedR)), many = Math.max(count(l, usedL), count(r, usedR)); let sure = 0
  for (const f of found) { const big = Math.max(f.e, 1 / f.e), need = (few < 2 ? 1.4 : few < 3 || many < 4 ? 1.3 : found.length > 1 || more > 1.1 ? 1.2 : 1.25) * (f.same ? 1 : few < 2 ? 0.86 : 0.93); if (big > need && (few > 1 || more > 1.25)) sure = Math.max(sure, Math.log(big) / Math.log(need)) }
  return Math.max(sure, bold)
}

/** Where a line changes its look: the places in front of the words that start a new one. */
export function turns(ks: Look[], gaps: { wide: number }[], H: number): number[] {
  const out: number[] = [], look = (s: number, e: number) => {
    let at = 0, best = 0; for (let j = s + 1; j < e; j++) { const v = step(ks.slice(s, j).reverse(), ks.slice(j, e)); if (!v) continue
      // A dash fits either side and goes with what follows. A single letter goes with the strokes most like its own.
      const own = (i: number, a: Look, b: Look) => ks[i].n === 1 && ks[i].stroke && a?.stroke && b?.stroke ? Math.abs(Math.log(ks[i].stroke / a.stroke)) < Math.abs(Math.log(ks[i].stroke / b.stroke)) ? 0.3 : -0.3 : 0
      const u = v + gaps[j].wide / H * 0.3 + (ks[j].n ? 0 : 0.2) + (j + 1 < e ? own(j, ks[j + 1], ks[j - 1]) : 0) + (j - 1 > s ? own(j - 1, ks[j - 2], ks[j]) : 0); if (u > best) { best = u; at = j } }
    if (at) { out.push(at); look(s, at); look(at, e) }
  }
  look(0, ks.length); out.sort((a, b) => a - b)
  // A cut that was only made because of something further on, cut off since, is no longer needed.
  for (let i = 0; i < out.length; i++) if (out.length > 1 && !step(ks.slice(i ? out[i - 1] : 0, out[i]).reverse(), ks.slice(out[i], out[i + 1] ?? ks.length))) out.splice(i--, 1)
  return out
}

/** Empty room in front of every word: the widest stretch, and all of it together, for a speck can stand in between. A thin line to write on is not in the way. */
export function rooms(D: Uint8Array, W: number, H: number, words: Word[], at: number[]): { wide: number; all: number }[] {
  return words.map((w, i) => {
    if (!i) return { wide: 0, all: 0 }; const p = Math.max(0, Math.floor(at[words[i - 1].b])), q = Math.min(W - 1, Math.ceil(at[w.a])); let wide = 0, all = 0, run = 0
    for (let x = p; x <= q; x++) { let n = 0, low = 0; for (let y = 2, j = y * W + x; y < H - 1; y++, j += W) if (D[j] > thr) { n++; if (y > H * 0.6 || y < H * 0.12) low++ } if (!n || (n === low && n < 4)) { all++; if (++run > wide) wide = run } else run = 0 }
    return { wide, all }
  })
}
/** How tall the capitals of the line are, or would be. */
const capOf = (ks: Look[]) => { const t = ks.flatMap(k => [...k.c, ...k.d, ...k.a.map(v => v * 0.95)]), x = ks.flatMap(k => k.x); return t.length > 1 || (t.length && !x.length) ? mid(t) : x.length ? mid(x) * 1.42 : 0 }
/** Labels next to each other: gaps clearly wider than the plain spaces in the same line. `cut` says which gaps are cut already. */
export function labels(ks: Look[], gaps: { wide: number; all: number }[], words: { c: string }[], step: number, cut: (i: number) => boolean, from = 0, to = words.length): number[] {
  ks = ks.slice(from, to); const cap = capOf(ks); if (!cap || to - from < 3) return []
  const plain = gaps.slice(from + 1, to).map(g => g.all).filter(g => g < cap * 0.6)
  // Typewriters give small letters as much room as capitals, and wide spaces.
  const typed = step > cap * 0.68 && ks.reduce((n, k) => n + k.x.length - k.c.length - k.d.length - k.o.length, 0) > 0, space = plain.length ? Math.max(typed ? cap * 1.45 : 0, Math.max(...plain) * 1.5, cap * 0.74) : 1e9, unsure = gaps.some((g, i) => i > from && i < to && g.all >= cap * 0.6 && g.wide <= space) || plain.some(g => g < cap * 0.1), times = (w: string) => /^\d[\d:.,]*\p{L}?$/u.test(w), some = words.some((_, i) => i > from && i < to && cut(i)), out: number[] = []
  for (let i = from + 1; i < to; i++) if ((!unsure && gaps[i].wide > (/[.,:;!?]$/.test(words[i - 1].c) ? Math.max(space, cap * 1.1) : space)) || (some && gaps[i].wide > cap * 0.9 && times(words[i - 1].c) && times(words[i].c))) out.push(i)
  return out
}
