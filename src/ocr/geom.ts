import type { Pt } from '../engine/types'
export function hull(p: Pt[]): Pt[] {
  p.sort((a, b) => a.x - b.x || a.y - b.y); const c = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x), h: Pt[] = []
  for (const q of p) { while (h.length > 1 && c(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q) }
  const n = h.length + 1
  for (let i = p.length - 2; i >= 0; i--) { while (h.length >= n && c(h[h.length - 2], h[h.length - 1], p[i]) <= 0) h.pop(); h.push(p[i]) }
  h.pop(); return h
}
/** Smallest rotated box around a shape. The long side is taken as the reading direction. */
export function minRect(h: Pt[]) {
  let best = { cx: 0, cy: 0, w: 0, h: 0, a: 0 }, area = Infinity
  for (let i = 0; i < h.length; i++) {
    const p = h[i], q = h[(i + 1) % h.length], a = Math.atan2(q.y - p.y, q.x - p.x), co = Math.cos(a), si = Math.sin(a)
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9
    for (const t of h) { const u = t.x * co + t.y * si, v = -t.x * si + t.y * co; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v }
    const s = (u1 - u0) * (v1 - v0); if (s < area) { area = s; const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2; best = { cx: cu * co - cv * si, cy: cu * si + cv * co, w: u1 - u0, h: v1 - v0, a } }
  }
  let { w, h: hh, a } = best
  while (a > Math.PI / 4) { a -= Math.PI / 2; [w, hh] = [hh, w] }
  while (a <= -Math.PI / 4) { a += Math.PI / 2; [w, hh] = [hh, w] }
  if (hh > w * 3.6) { [w, hh] = [hh, w]; a += a > 0 ? -Math.PI / 2 : Math.PI / 2 } // a column of letters reads along its long side
  return { cx: best.cx, cy: best.cy, w, h: hh, a }
}
