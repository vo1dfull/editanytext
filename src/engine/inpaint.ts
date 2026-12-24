/** Fills masked pixels of a 3 channel float image. */

export function dilate(m: Uint8Array, w: number, h: number, r: number) {
  if (r <= 0) return m
  const t = new Uint8Array(m.length), o = new Uint8Array(m.length)
  for (let y = 0; y < h; y++) { // horizontal pass with run distances
    let last = -1e9
    for (let x = 0; x < w; x++) { const i = y * w + x; if (m[i]) last = x; if (x - last <= r) t[i] = 1 }
    last = 1e9
    for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (m[i]) last = x; if (last - x <= r) t[i] = 1 }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9
    for (let y = 0; y < h; y++) { const i = y * w + x; if (t[i]) last = y; if (y - last <= r) o[i] = 1 }
    last = 1e9
    for (let y = h - 1; y >= 0; y--) { const i = y * w + x; if (t[i]) last = y; if (last - y <= r) o[i] = 1 }
  }
  return o
}

/** Smooth fill: the masked area becomes a soft membrane stretched between its edges. Exact on flat colour. */
export function harmonicFill(img: Float32Array, mask: Uint8Array, w: number, h: number): Float32Array {
  // Pull: average known pixels down. Push: bring them back up into the holes. Then relax.
  type L = { w: number; h: number; c: Float32Array; k: Float32Array }
  const lv: L[] = []
  let c = new Float32Array(img.length), k = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) if (!mask[i]) { k[i] = 1; c[i * 3] = img[i * 3]; c[i * 3 + 1] = img[i * 3 + 1]; c[i * 3 + 2] = img[i * 3 + 2] }
  lv.push({ w, h, c, k })
  while (lv[lv.length - 1].w > 1 || lv[lv.length - 1].h > 1) {
    const p = lv[lv.length - 1], W = (p.w + 1) >> 1, H = (p.h + 1) >> 1
    const nc = new Float32Array(W * H * 3), nk = new Float32Array(W * H)
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const i = y * p.w + x, j = (y >> 1) * W + (x >> 1), q = p.k[i]
      if (q > 0) { nk[j] += q; nc[j * 3] += p.c[i * 3] * q; nc[j * 3 + 1] += p.c[i * 3 + 1] * q; nc[j * 3 + 2] += p.c[i * 3 + 2] * q }
    }
    for (let j = 0; j < W * H; j++) if (nk[j] > 0) { nc[j * 3] /= nk[j]; nc[j * 3 + 1] /= nk[j]; nc[j * 3 + 2] /= nk[j]; nk[j] = 1 }
    lv.push({ w: W, h: H, c: nc, k: nk })
  }
  for (let n = lv.length - 2; n >= 0; n--) {
    const p = lv[n], u = lv[n + 1], hole: number[] = []
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const i = y * p.w + x; if (p.k[i] > 0) continue
      const fx = Math.max(0, Math.min(u.w - 1, x / 2 - 0.25)), fy = Math.max(0, Math.min(u.h - 1, y / 2 - 0.25))
      const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(u.w - 1, x0 + 1), y1 = Math.min(u.h - 1, y0 + 1), ax = fx - x0, ay = fy - y0
      for (let ch = 0; ch < 3; ch++) p.c[i * 3 + ch] = (u.c[(y0 * u.w + x0) * 3 + ch] * (1 - ax) + u.c[(y0 * u.w + x1) * 3 + ch] * ax) * (1 - ay) + (u.c[(y1 * u.w + x0) * 3 + ch] * (1 - ax) + u.c[(y1 * u.w + x1) * 3 + ch] * ax) * ay
      hole.push(i)
    }
    const it = hole.length > 150000 ? 9 : n === 0 ? 40 : 24, om = 1.6
    for (let t = 0; t < it; t++) for (const i of hole) {
      const x = i % p.w, y = (i / p.w) | 0
      const a = x > 0 ? i - 1 : i, b = x < p.w - 1 ? i + 1 : i, d = y > 0 ? i - p.w : i, e = y < p.h - 1 ? i + p.w : i
      for (let ch = 0; ch < 3; ch++) { const v = (p.c[a * 3 + ch] + p.c[b * 3 + ch] + p.c[d * 3 + ch] + p.c[e * 3 + ch]) / 4; p.c[i * 3 + ch] += om * (v - p.c[i * 3 + ch]) }
    }
  }
  const out = lv[0].c
  for (let i = 0; i < w * h; i++) if (!mask[i]) { out[i * 3] = img[i * 3]; out[i * 3 + 1] = img[i * 3 + 1]; out[i * 3 + 2] = img[i * 3 + 2] }
  return out
}

let seed = 1
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }

function half(img: Float32Array, mask: Uint8Array, w: number, h: number) {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), o = new Float32Array(W * H * 3), m = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let n = 0, r = 0, g = 0, b = 0, bad = 0
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const p = Math.min(h - 1, y * 2 + j) * w + Math.min(w - 1, x * 2 + i); if (mask[p]) { bad++; continue } n++; r += img[p * 3]; g += img[p * 3 + 1]; b += img[p * 3 + 2] }
    const q = y * W + x; if (n) { o[q * 3] = r / n; o[q * 3 + 1] = g / n; o[q * 3 + 2] = b / n }
    m[q] = bad ? 1 : 0
  }
  return { img: o, mask: m, w: W, h: H }
}

/** Rebuilds texture in the hole from look-alike patches around it. */
export function patchFill(img: Float32Array, mask: Uint8Array, w: number, h: number, quick = true): Float32Array {
  seed = 7
  const R = 3, pyr = [{ img, mask, w, h }]
  for (;;) {
    const p = pyr[pyr.length - 1]
    if (Math.min(p.w, p.h) < 28 || pyr.length > 6) break
    let any = false, solid = 0
    for (let i = 0; i < p.mask.length; i++) if (p.mask[i]) { any = true; const x = i % p.w, y = (i / p.w) | 0; if (x > 1 && y > 1 && x < p.w - 2 && y < p.h - 2 && p.mask[i - 2] && p.mask[i + 2] && p.mask[i - 2 * p.w] && p.mask[i + 2 * p.w]) solid++ }
    if (!any) return img.slice()
    if (!solid && pyr.length > 2) break
    pyr.push(half(p.img, p.mask, p.w, p.h))
  }
  let cur: Float32Array | null = null, nnf: Int32Array | null = null, pw = 0, ph = 0
  for (let n = pyr.length - 1; n >= 0; n--) {
    const p = pyr[n], W = p.w, H = p.h, N = W * H
    const src: number[] = []; const okS = new Uint8Array(N)
    const near = dilate(p.mask, W, H, R)
    for (let y = R; y < H - R; y++) for (let x = R; x < W - R; x++) { const i = y * W + x; if (!near[i]) { okS[i] = 1; src.push(i) } }
    if (src.length < 30) { cur = harmonicFill(p.img, p.mask, W, H); nnf = null; pw = W; ph = H; continue }
    let work: Float32Array
    if (!cur) work = harmonicFill(p.img, p.mask, W, H)
    else {
      work = p.img.slice()
      for (let i = 0; i < N; i++) if (p.mask[i]) { const x = Math.min(pw - 1, (i % W) >> 1), y = Math.min(ph - 1, ((i / W) | 0) >> 1), q = y * pw + x; work[i * 3] = cur[q * 3]; work[i * 3 + 1] = cur[q * 3 + 1]; work[i * 3 + 2] = cur[q * 3 + 2] }
    }
    const tg: number[] = []; for (let i = 0; i < N; i++) if (near[i]) tg.push(i)
    const nn = new Int32Array(N).fill(-1)
    for (const i of tg) {
      let s = -1
      if (nnf) { const x = i % W, y = (i / W) | 0, q = Math.min(ph - 1, y >> 1) * pw + Math.min(pw - 1, x >> 1); const v = nnf[q]; if (v >= 0) { const sx = (v % pw) * 2 + (x & 1), sy = ((v / pw) | 0) * 2 + (y & 1), c = sy * W + sx; if (sx < W && sy < H && okS[c]) s = c } }
      nn[i] = s >= 0 ? s : src[(rnd() * src.length) | 0]
    }
    const dist = new Float32Array(N)
    const D = (t: number, s: number, best: number) => {
      const tx = t % W, ty = (t / W) | 0; let d = 0
      for (let j = -R; j <= R; j++) {
        const yy = ty + j < 0 ? 0 : ty + j >= H ? H - 1 : ty + j
        for (let i = -R; i <= R; i++) {
          const xx = tx + i < 0 ? 0 : tx + i >= W ? W - 1 : tx + i
          const a = (yy * W + xx) * 3, b = (s + j * W + i) * 3
          const e0 = work[a] - work[b], e1 = work[a + 1] - work[b + 1], e2 = work[a + 2] - work[b + 2]
          d += e0 * e0 + e1 * e1 + e2 * e2
        }
        if (d > best) return d
      }
      return d
    }
    const big = quick && !!nnf && tg.length > 60000, em = big ? 1 : n === 0 ? 2 : n === 1 ? 3 : 6 // a big hole keeps what was found at half the size, and only settles it
    for (let e = 0; e < em; e++) {
      for (const i of tg) dist[i] = D(i, nn[i], 1e18)
      for (let it = 0; it < (big ? 1 : n === 0 ? 2 : 4); it++) {
        const fw = it % 2 === 0, dx = fw ? -1 : 1
        for (let q = 0; q < tg.length; q++) {
          const i = tg[fw ? q : tg.length - 1 - q], x = i % W
          const a = i + dx; if (x + dx >= 0 && x + dx < W && nn[a] >= 0) { const s = nn[a] - dx; if (s >= 0 && s < N && okS[s] && s !== nn[i]) { const d = D(i, s, dist[i]); if (d < dist[i]) { dist[i] = d; nn[i] = s } } }
          const b = i + dx * W; if (b >= 0 && b < N && nn[b] >= 0) { const s = nn[b] - dx * W; if (s >= 0 && s < N && okS[s] && s !== nn[i]) { const d = D(i, s, dist[i]); if (d < dist[i]) { dist[i] = d; nn[i] = s } } }
          for (let r = big ? 4 : Math.max(W, H); r >= 2; r >>= 1) {
            const sx = (nn[i] % W) + ((rnd() * 2 - 1) * r | 0), sy = ((nn[i] / W) | 0) + ((rnd() * 2 - 1) * r | 0)
            if (sx < R || sy < R || sx >= W - R || sy >= H - R) continue
            const s = sy * W + sx; if (!okS[s]) continue
            const d = D(i, s, dist[i]); if (d < dist[i]) { dist[i] = d; nn[i] = s }
          }
        }
      }
      const acc = new Float32Array(N * 3), wt = new Float32Array(N)
      const ds = tg.map(i => dist[i]).sort((a, b) => a - b), sg = Math.max(60, ds[(ds.length * 0.75) | 0] || 1)
      const last = n === 0 && e === em - 1
      for (const i of tg) {
        const ww = Math.exp(-dist[i] / (2 * sg)) + 1e-6, tx = i % W, ty = (i / W) | 0, V = last ? 1 : R
        for (let j = -V; j <= V; j++) for (let k = -V; k <= V; k++) {
          const xx = tx + k, yy = ty + j; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
          const t = yy * W + xx; if (!p.mask[t]) continue
          const s = nn[i] + j * W + k
          acc[t * 3] += work[s * 3] * ww; acc[t * 3 + 1] += work[s * 3 + 1] * ww; acc[t * 3 + 2] += work[s * 3 + 2] * ww; wt[t] += ww
        }
      }
      const nx = work.slice()
      for (let i = 0; i < N; i++) if (p.mask[i] && wt[i] > 0) { nx[i * 3] = acc[i * 3] / wt[i]; nx[i * 3 + 1] = acc[i * 3 + 1] / wt[i]; nx[i * 3 + 2] = acc[i * 3 + 2] / wt[i] }
      work = nx
    }
    cur = work; nnf = nn; pw = W; ph = H
  }
  return cur!
}

/** Fine grain left after removing the smooth part of an image, measured on known pixels only. */
export function grain(img: Float32Array, mask: Uint8Array, w: number, h: number) {
  const v: number[] = []
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x
    if (mask[i] || mask[i - 1] || mask[i + 1] || mask[i - w] || mask[i + w]) continue
    const p = i * 3 + 1
    v.push(Math.abs(img[p] - (img[p - 3] + img[p + 3] + img[p - w * 3] + img[p + w * 3]) / 4))
  }
  if (!v.length) return { mid: 0, high: 0 }
  v.sort((a, b) => a - b)
  return { mid: v[(v.length * 0.5) | 0] / 0.754, high: v[(v.length * 0.9) | 0] / 1.84 }
}
