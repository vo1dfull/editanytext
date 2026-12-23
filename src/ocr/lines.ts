import type { Pt, Quad } from '../engine/types'
import { hull, minRect } from './geom'

/** One line of text as it lies in the picture. `bend` says how far its middle strays from the straight box, and `size` how its height changes along the way. */
export interface Box { q: Quad; bend: number[] | null; size: [number, number]; s: number }

/** Best polynomial through the points, lowest power first. */
function curve(p: [number, number][], n: number): number[] {
  const A = Array.from({ length: n + 1 }, () => new Array(n + 2).fill(0))
  for (const [x, y] of p) { const e = [1]; for (let i = 1; i <= 2 * n; i++) e.push(e[i - 1] * x); for (let i = 0; i <= n; i++) { for (let j = 0; j <= n; j++) A[i][j] += e[i + j]; A[i][n + 1] += e[i] * y } }
  for (let i = 0; i <= n; i++) { let b = i; for (let j = i + 1; j <= n; j++) if (Math.abs(A[j][i]) > Math.abs(A[b][i])) b = j; [A[i], A[b]] = [A[b], A[i]]; const d = A[i][i] || 1e-9; for (let j = 0; j <= n; j++) if (j !== i) { const f = A[j][i] / d; for (let k = i; k <= n + 1; k++) A[j][k] -= f * A[i][k] } }
  return A.map((r, i) => r[n + 1] / (r[i] || 1e-9))
}
export const along = (c: number[], t: number) => { let v = 0; for (let i = c.length - 1; i >= 0; i--) v = v * t + c[i]; return v }
/** The same, but without the few points that are far off. */
function steady(p: [number, number][], n: number) { let c = curve(p, n); for (let k = 0; k < 2; k++) { const e = p.map(([x, y]) => Math.abs(y - along(c, x))), m = e.slice().sort((a, b) => a - b)[e.length * 0.7 | 0] * 2.2 + 0.5, q = p.filter((_, i) => e[i] <= m); if (q.length < n + 4) break; c = curve(q, n) } return c }

/** Turns the reader's map of where text is into lines. `to` puts a map position back in the picture. */
export function boxes(p: Float32Array, W: number, H: number, to: (x: number, y: number) => Pt): Box[] {
  const N = W * H, seen = new Uint8Array(N), res: Box[] = [], st: number[] = []
  interface Lay { x: number; y: number; th: number; long: number; slope: number; bent: boolean; curl: boolean; go: (slope: number, level: boolean) => void }
  const lay: Lay[] = []
  for (let i0 = 0; i0 < N; i0++) {
    if (seen[i0] || p[i0] < 0.3) continue
    st.length = 0; st.push(i0); seen[i0] = 1
    let n = 0, sum = 0, x0 = W, x1 = 0, y0 = H, y1 = 0; const edge: Pt[] = []
    while (st.length) {
      const i = st.pop()!, X = i % W, Y = (i / W) | 0; n++; sum += p[i]
      if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y
      let rim = false
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = X + dx, b = Y + dy; if (a < 0 || b < 0 || a >= W || b >= H) { rim = true; continue } const j = b * W + a; if (p[j] < 0.3) rim = true; else if (!seen[j]) { seen[j] = 1; st.push(j) } }
      if (rim) edge.push({ x: X, y: Y }, { x: X + 1, y: Y }, { x: X, y: Y + 1 }, { x: X + 1, y: Y + 1 })
    }
    if (n < 12 || sum / n < 0.55) continue
    const s = sum / n, w = x1 - x0 + 1, h = y1 - y0 + 1
    const put = (r: { cx: number; cy: number; w: number; h: number; a: number }, bend: number[] | null = null, size: [number, number] = [1, 0]) => {
      const g = r.w * r.h * 1.5 / (2 * (r.w + r.h)), hw = r.w / 2 + g, hh = r.h / 2 + g, co = Math.cos(r.a), si = Math.sin(r.a), P = (u: number, v: number) => to(r.cx + u * co - v * si, r.cy + u * si + v * co)
      // The bend is kept in shares of the box: 0..1 along it, in box heights across.
      if (bend) { const L = 2 * hw, T = 2 * hh; const pts: [number, number][] = Array.from({ length: 24 }, (_, i) => { const t = (i + 0.5) / 24, u = (t - 0.5) * L, c = Math.max(-r.w / 2, Math.min(r.w / 2, u)), e = r.w * 0.02; return [t, (along(bend!, c) + (u - c) * (along(bend!, c) - along(bend!, c - Math.sign(u - c) * e)) / (e * (Math.sign(u - c) || 1))) / T] }); bend = curve(pts, bend.length - 1); size = [size[0] - size[1] * L / 2, size[1] * L] }
      res.push({ q: [P(-hw, -hh), P(hw, -hh), P(hw, hh), P(-hw, hh)], bend, size, s })
    }
    // Follow the middle of the line from one end to the other, wherever it is long enough to tell.
    if (n >= 60 && w > h * 1.1) {
      const top = new Int32Array(w).fill(H), bot = new Int32Array(w).fill(-1); for (const e of edge) { const x = e.x - x0; if (x < w) { if (e.y < top[x]) top[x] = e.y; if (e.y > bot[x]) bot[x] = e.y } }
      const th = Array.from(top, (t, i) => bot[i] - t).sort((a, b) => a - b)[w >> 1], off = Math.min(w * 0.2 | 0, Math.ceil(th * 0.6)), mid: [number, number][] = []; for (let x = off; x < w - off; x++) mid.push([x + 0.5 - w / 2, (top[x] + bot[x]) / 2])
      if (th >= 3 && w > th * 2.2 && mid.length > 6) {
        const l = steady(mid, 1), long = w / th
        const shape = (l: number[]) => {
          const a = Math.atan(l[1]), co = Math.cos(a), si = Math.sin(a), turned = mid.map(([x, y]): [number, number] => [x * co + (y - l[0]) * si, -x * si + (y - l[0]) * co]), c = steady(turned, mid.length > th * 7 ? 3 : 2), half = w / 2 / co
          let stray = 0; for (let k = -10; k <= 10; k++) stray = Math.max(stray, Math.abs(along(c, k / 10 * (half - off))))
          const high = mid.length > th * 4 ? steady(mid.map(([x]) => { const i = Math.round(x + w / 2 - 0.5); return [x / co, (bot[i] - top[i]) * co] }), 1) : [th * co, 0], grow = Math.abs(high[1]) * 2 * half / high[0]
          return { a, co, si, c, half, high, curl: long > 20 && stray > th * 0.65, bent: long > 20 ? stray > Math.max(0.9, th * 0.07) || (grow > 0.2 && th > 8) : long > 5 && (stray > Math.max(1.2, th * 0.15) || (grow > 0.4 && th > 8)) }
        }
        const f = shape(l), cx = x0 + w / 2, X0 = x0, X1 = x1, Y0 = y0, Y1 = y1
        lay.push({ x: cx, y: l[0], th, long, slope: l[1], bent: f.bent, curl: f.curl, go: (slope, flat) => {
          if (flat && Math.abs(l[1]) < 0.035) return put({ cx: (X0 + X1 + 1) / 2, cy: (Y0 + Y1 + 1) / 2, w, h, a: 0 })
          if (f.bent) return put({ cx, cy: l[0], w: 2 * f.half - th * Math.abs(f.si), h: f.high[0], a: f.a }, f.c, [1, f.high[1] / f.high[0]])
          const a = Math.atan(slope), co = Math.cos(a), si = Math.sin(a)
          put({ cx, cy: l[0], w: Math.max(th, w / co - th * Math.abs(si)), h: th * co, a })
        } }); continue
      }
    }
    let r = minRect(hull(edge)); if (Math.min(r.w, r.h) < 3) continue
    if (Math.abs(r.a) < 0.035 || n < 60) r = { cx: (x0 + x1 + 1) / 2, cy: (y0 + y1 + 1) / 2, w, h, a: 0 }
    put(r)
  }
  // Letters that stick out up or down make a short word look tilted when it isn't, so the lines agree on their slope, long ones first.
  const say = (l: Lay) => Math.min(20, l.long) ** 2, all = lay.reduce((n, l) => n + say(l), 0) || 1, share = (f: (l: Lay) => number) => lay.reduce((n, l) => n + f(l) * say(l), 0) / all
  // A screenshot or scan is level. Then every line is, whatever its own letters suggest.
  let half = 0, tilt = 0; for (const l of lay.slice().sort((a, b) => a.slope - b.slope)) { half += say(l); tilt = l.slope; if (half >= all / 2) break }
  const level = Math.abs(tilt) < Math.max(0.004, 0.5 / Math.sqrt(all)) && share(l => +(Math.abs(l.slope) < Math.max(0.006, 0.6 / l.long))) > 0.75 && share(l => +l.curl) < 0.2
  for (const l of lay) {
    let n = say(l) * 1.5, v = l.slope * n
    if (!level && !l.bent && l.long < 12) for (const o of lay) if (o !== l && Math.abs(o.slope - l.slope) < 0.25) { const k = say(o) * Math.exp(-(((o.x - l.x) / (l.th * 12)) ** 2) - ((o.y - l.y) / (l.th * 5)) ** 2); n += k; v += o.slope * k }
    l.go(v / n, level)
  }
  return res
}
