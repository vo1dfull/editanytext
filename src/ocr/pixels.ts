/** Pictures as plain numbers, cut and turned without any canvas. Slower than the browser's own way, but it works everywhere. */
export interface Pixels { px: Uint8ClampedArray; w: number; h: number }
export const white = (w: number, h: number): Pixels => ({ px: new Uint8ClampedArray(w * h * 4).fill(255), w, h })

/** Shrinks by averaging, so thin strokes don't fall between the pixels. */
function halve(s: Pixels, k: number): Pixels {
  const w = Math.max(1, Math.floor(s.w / k)), h = Math.max(1, Math.floor(s.h / k)), o = new Uint8ClampedArray(w * h * 4), n = k * k
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let r = 0, g = 0, b = 0; for (let v = 0; v < k; v++) { let i = ((y * k + v) * s.w + x * k) * 4; for (let u = 0; u < k; u++, i += 4) { r += s.px[i]; g += s.px[i + 1]; b += s.px[i + 2] } } const j = (y * w + x) * 4; o[j] = r / n; o[j + 1] = g / n; o[j + 2] = b / n; o[j + 3] = 255 }
  return { px: o, w, h }
}
const small = new WeakMap<Pixels, Map<number, Pixels>>()
/** Fills w x h by looking up (ax*x + cx*y + ex, ay*x + cy*y + ey) in the picture for every pixel. */
export function sample(src: Pixels, w: number, h: number, m: [number, number, number, number, number, number]): Pixels {
  let [ax, ay, cx, cy, ex, ey] = m, s = src; const k = Math.floor(Math.max(Math.hypot(ax, ay), Math.hypot(cx, cy)) + 0.2)
  if (k > 1) { let l = small.get(src); if (!l) small.set(src, l = new Map()); s = l.get(k) ?? halve(src, k); l.set(k, s); ax /= k; ay /= k; cx /= k; cy /= k; ex /= k; ey /= k }
  const o = white(w, h), p = s.px
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = ax * (x + 0.5) + cx * (y + 0.5) + ex - 0.5, v = ay * (x + 0.5) + cy * (y + 0.5) + ey - 0.5; if (u < -0.5 || v < -0.5 || u > s.w - 0.5 || v > s.h - 0.5) continue
    const x0 = Math.max(0, Math.min(s.w - 1, Math.floor(u))), y0 = Math.max(0, Math.min(s.h - 1, Math.floor(v))), x1 = Math.min(s.w - 1, x0 + 1), y1 = Math.min(s.h - 1, y0 + 1), f = Math.max(0, u - x0), g = Math.max(0, v - y0), a = (y0 * s.w + x0) * 4, b = (y0 * s.w + x1) * 4, c = (y1 * s.w + x0) * 4, d = (y1 * s.w + x1) * 4, j = (y * w + x) * 4
    for (let i = 0; i < 3; i++) o.px[j + i] = (p[a + i] * (1 - f) + p[b + i] * f) * (1 - g) + (p[c + i] * (1 - f) + p[d + i] * f) * g
  }
  return o
}
