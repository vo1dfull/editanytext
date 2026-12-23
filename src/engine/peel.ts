import type { Quad, RGB } from './types'
import { dilate, harmonicFill } from './inpaint'

/** Words lifted off a busy picture: the letters on plain paper, and how far their outline reaches. */
export interface Peel {
  J: Float32Array; back: Float32Array
  core: Uint8Array // pixels in the colour of the letters
  near: Uint8Array // letters and outline together
  rim: { w: number; color: RGB } | null
  s: number // how sure
  quad: Quad // the box around just the letters
}

/** The middle value. Long lists are thinned out first, a thousand or so tell the same story. */
const med = (v: number[]) => { if (v.length > 3000) { const s = Math.ceil(v.length / 1500), o: number[] = []; for (let i = s >> 1; i < v.length; i += s) o.push(v[i]); v = o } return v.sort((a, b) => a - b)[v.length >> 1] ?? 0 }

/** Finds the colour the letters are painted in, measures the outline around them, and takes only that from the picture. */
export function peel(I: Float32Array, w: number, h: number, q: Quad): Peel | null {
  const n = w * h, ux = (q[1].x - q[0].x + q[2].x - q[3].x) / 2, uy = (q[1].y - q[0].y + q[2].y - q[3].y) / 2, L = Math.hypot(ux, uy), H = Math.hypot((q[3].x - q[0].x + q[2].x - q[1].x) / 2, (q[3].y - q[0].y + q[2].y - q[1].y) / 2)
  const an = Math.atan2(uy, ux), co = Math.cos(an), si = Math.sin(an), cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4, cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4
  const at = (i: number) => { const x = i % w + 0.5 - cx, y = (i / w | 0) + 0.5 - cy; return [x * co + y * si, -x * si + y * co] }
  const zone = new Uint8Array(n), inner: number[] = [], ring: number[] = []
  for (let i = 0; i < n; i++) { const [u, v] = at(i), a = Math.abs(u) - L / 2, b = Math.abs(v) - H / 2; if (a <= 0 && b <= 0) { zone[i] = 2; inner.push(i) } else if (a <= H * 0.12 + 1 && b <= H * 0.12 + 1) zone[i] = 1; else if (a <= H * 0.7 && b <= H * 0.7) ring.push(i) }
  if (inner.length < 30) return null
  const dist = (i: number, c: number[]) => Math.hypot(I[i * 3] - c[0], I[i * 3 + 1] - c[1], I[i * 3 + 2] - c[2])

  // Colours that turn up in the box, as candidates for the ink.
  const cs: number[][] = [Array.from(I.subarray(inner[0] * 3, inner[0] * 3 + 3))], st = Math.max(1, inner.length / 3000 | 0), some = inner.filter((_, k) => k % st === 0)
  while (cs.length < 7) { let b = -1, bi = 0; for (const i of some) { let v = 1e9; for (const c of cs) v = Math.min(v, dist(i, c)); if (v > b) { b = v; bi = i } } if (b < 12) break; cs.push(Array.from(I.subarray(bi * 3, bi * 3 + 3))) }
  for (let t = 0; t < 8; t++) { const s = cs.map(() => [0, 0, 0, 0]); for (const i of some) { let b = 0, bd = 1e9; for (let k = 0; k < cs.length; k++) { const d = dist(i, cs[k]); if (d < bd) { bd = d; b = k } } for (let c = 0; c < 3; c++) s[b][c] += I[i * 3 + c]; s[b][3]++ } s.forEach((v, k) => { if (v[3]) cs[k] = [v[0] / v[3], v[1] / v[3], v[2] / v[3]] }) }

  let best: Peel | null = null
  for (const c0 of cs) for (const T of [58, 95]) {
    const pick = (c: number[], t: number) => { const m = new Uint8Array(n); for (let i = 0; i < n; i++) if (zone[i] && dist(i, c) < t) m[i] = 1; return m }
    const m = pick(c0, T)
    // Pieces that carry on outside the box, or are far too big or small, are scenery.
    const seen = new Uint8Array(n), stack: number[] = [], bins = new Uint8Array(Math.max(4, Math.min(24, Math.round(L / H * 2)))); let kept = 0, tall = 0; const all: { p: number[]; v0: number; v1: number }[] = []
    for (let s = 0; s < n; s++) {
      if (!m[s] || seen[s]) continue
      const p: number[] = []; stack.push(s); seen[s] = 1; let v0 = 1e9, v1 = -1e9, u0 = 1e9, u1 = -1e9, edge = 0
      while (stack.length) { const i = stack.pop()!, x = i % w, y = i / w | 0, [u, v] = at(i); p.push(i); if (v < v0) v0 = v; if (v > v1) v1 = v; if (u < u0) u0 = u; if (u > u1) u1 = u; if (zone[i] === 1) edge++; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy, j = Y * w + X; if (X < 0 || Y < 0 || X >= w || Y >= h || seen[j]) continue; if (m[j]) { seen[j] = 1; stack.push(j) } } }
      const out = p.some(i => { const x = i % w, y = i / w | 0; for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < n && Math.abs(j % w - x) <= 1 && !zone[j] && dist(j, c0) < T) return true; void y; return false })
      const solid = p.length / ((u1 - u0 + 1) * (v1 - v0 + 1)), big = u1 - u0 > H * 0.5 && ((u1 - u0 > H * 2.2 && solid > 0.75) || (v1 - v0 > H * 0.7 && solid > 0.88))
      if ((out && edge > p.length * 0.12) || big || p.length < 2) { for (const i of p) m[i] = 0; continue }
      kept += p.length; all.push({ p, v0, v1 })
      for (const i of p) bins[Math.max(0, Math.min(bins.length - 1, Math.floor((at(i)[0] + L / 2) / L * bins.length)))] = 1
    }
    // The reader's box can be roomy, so letters are measured against each other.
    all.sort((a, b) => b.v1 - b.v0 - a.v1 + a.v0); const top = all[Math.floor(all.length * 0.15)], hh = top ? top.v1 - top.v0 + 1 : 0; if (hh > H * 0.3) for (const a of all) if (a.v1 - a.v0 + 1 > hh * 0.55) tall += a.p.length
    const fill = kept / inner.length, span = bins.reduce((a, b) => a + b, 0) / bins.length
    if (fill < 0.05 || fill > 0.62 || span < 0.6 || tall < kept * 0.4) continue
    let out = 0; for (const i of ring) if (dist(i, c0) < T) out++; out /= Math.max(1, ring.length)

    // Rings around the letters, one pixel at a time. An outline is the same colour all the way round, scenery is not.
    const R = Math.max(3, Math.round(H * 0.2)), shells: { c: RGB; d: number }[] = []; let prev: Uint8Array = m
    for (let r = 1; r <= R + 2; r++) { const next = dilate(prev, w, h, 1), v: number[][] = [[], [], []]; for (let i = 0; i < n; i++) if (next[i] && !prev[i]) for (let k = 0; k < 3; k++) v[k].push(I[i * 3 + k]); const c = v.map(a => med(a.slice())) as RGB, d = v.reduce((s, a, k) => s + med(a.map(x => Math.abs(x - c[k]))), 0) / 3; shells.push({ c, d }); prev = next }
    const far: number[][] = [[], [], []]; for (let i = 0; i < n; i++) if (!prev[i] && (zone[i] || ring.length && Math.abs(at(i)[1]) < H * 1.2)) for (let k = 0; k < 3; k++) far[k].push(I[i * 3 + k])
    const fc = far.map(a => med(a.slice())), fd = far.reduce((s, a, k) => s + med(a.map(x => Math.abs(x - fc[k]))), 0) / 3, gap = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    let rim: Peel['rim'] = null; {
      // Soft edges are a mix of ink and scenery. An outline is a colour of its own, off the line between the two.
      const bg = shells[R + 1].c, line = [0, 1, 2].map(k => bg[k] - c0[k]), len = line.reduce((a, v) => a + v * v, 0) || 1
      const off = (c: ArrayLike<number>) => { const t = Math.max(0, Math.min(1, [0, 1, 2].reduce((a, k) => a + (c[k] - c0[k]) * line[k], 0) / len)); return Math.hypot(...[0, 1, 2].map(k => c[k] - c0[k] - line[k] * t)) }
      let k = 0; for (let j = 1; j < Math.min(R, 5); j++) if (off(shells[j].c) - shells[j].d * 0.5 > off(shells[k].c) - shells[k].d * 0.5) k = j
      if (off(shells[k].c) > 38 && shells[k].d < 48) {
        let e = k; while (e + 1 < R && off(shells[e + 1].c) > off(shells[k].c) * 0.5) e++
        const ring = dilate(m, w, h, e + 1), px: { i: number; o: number }[] = []; for (let i = 0; i < n; i++) if (ring[i] && !m[i]) px.push({ i, o: off(I.subarray(i * 3, i * 3 + 3)) }); px.sort((a, b) => b.o - a.o)
        const top = px.slice(0, Math.max(4, px.length * 0.4 | 0)); rim = { w: e + 1, color: [0, 1, 2].map(k => med(top.map(t => I[t.i * 3 + k]))) as RGB }
      }
    }
    if (rim) { // an outline goes around the letters, so it has to stick out further than they do
      const box = (on: (i: number) => boolean) => { const b = [1e9, 1e9, -1e9, -1e9]; for (let i = 0; i < n; i++) if (prev[i] && on(i)) { const [u, v] = at(i); b[0] = Math.min(b[0], u); b[1] = Math.min(b[1], v); b[2] = Math.max(b[2], u); b[3] = Math.max(b[3], v) } return b }
      const a = box(i => !!m[i]), c = rim.color, near = dilate(m, w, h, rim.w), b = box(i => !!near[i] && !m[i] && dist(i, c) < 60), more = [a[0] - b[0], a[1] - b[1], b[2] - a[2], b[3] - a[3]].filter(d => d > 0.4).length
      if (more < 3) continue
    }
    const s = (T > 60 ? -0.08 : 0) + span + (rim ? 0.55 : 0) - out * (rim ? 0.3 : 1.6) + Math.min(0.25, fill) + tall / kept * 0.3 - (rim ? 0 : Math.max(0, 0.3 - gap(shells[0].c, c0) / 400))
    if (best && s <= best.s) continue
    // The truest ink colour is in the middle of the strokes, furthest from the outline.
    const paper = rim?.color ?? shells[1].c, deep = inner.filter(i => m[i]).map(i => ({ i, d: dist(i, paper) })).sort((a, b) => b.d - a.d).slice(0, Math.max(3, kept * 0.3 | 0)), ink = [0, 1, 2].map(k => med(deep.map(t => I[t.i * 3 + k])))
    const near = dilate(m, w, h, rim ? Math.max(1, rim.w) : 1), soft = dilate(m, w, h, 1), back = new Float32Array(n * 3), J = new Float32Array(n * 3)
    if (rim) for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) back[i * 3 + k] = rim.color[k]
    else back.set(harmonicFill(I, dilate(m, w, h, 2), w, h))
    // Where the outline fades into the scenery it can look like a trace of ink. A faint pixel that is no stronger than the scenery right beside it is scenery.
    const line = [0, 1, 2].map(k => ink[k] - (rim ? rim.color[k] : 0)), size = line.reduce((a, v) => a + v * v, 0) || 1, reach = (rim?.w ?? 0) + 2
    const faint = (i: number) => { let t = 0.03; if (rim) { const x = i % w, y = i / w | 0; for (let Y = Math.max(0, y - reach); Y <= Math.min(h - 1, y + reach); Y++) for (let X = Math.max(0, x - reach); X <= Math.min(w - 1, x + reach); X++) { const j = Y * w + X; if (!near[j]) t = Math.max(t, [0, 1, 2].reduce((a, k) => a + (I[j * 3 + k] - rim!.color[k]) * line[k], 0) / size) } } return Math.min(0.6, t + 0.03) }
    // Everything that is not letter becomes paper. Edges keep exactly how much ink they had.
    for (let i = 0; i < n; i++) { let a = 0; if (soft[i]) { let p = 0, z = 0; for (let k = 0; k < 3; k++) { const d = ink[k] - back[i * 3 + k]; p += (I[i * 3 + k] - back[i * 3 + k]) * d; z += d * d } a = Math.max(0, Math.min(1.08, p / (z || 1))); if (!m[i] && a < 0.6 && a < faint(i)) a = 0 } for (let k = 0; k < 3; k++) J[i * 3 + k] = Math.max(0, Math.min(255, back[i * 3 + k] + a * (ink[k] - back[i * 3 + k]))) }
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (let i = 0; i < n; i++) if (m[i]) { const [u, v] = at(i); if (u < a) a = u; if (u > b) b = u; if (v < c) c = v; if (v > d) d = v }
    const to = (u: number, v: number) => ({ x: cx + u * co - v * si, y: cy + u * si + v * co }), g = 1.6
    best = { J, back, core: m, near, rim, s, quad: [to(a - g, c - g), to(b + g, c - g), to(b + g, d + g), to(a - g, d + g)] }
  }
  return best && best.s > 0.75 ? best : null
}
