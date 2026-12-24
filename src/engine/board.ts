import type { Quad } from './types'
import type { Page, Rect } from './session'

/** Words on a sign or a label: the plain board they stand on, when something else begins close by. What is around the board
 *  (a frame, leaves, a street) says nothing about the words, and only confuses the search. Null on an ordinary page. */
export interface Board { r: Rect; q: Quad; sure: boolean } // sure: all four edges were seen
export function board(p: Page, q: Quad): Board | null { const l = loose(p, q); if (l) return { ...l, sure: true }; const c = close(p, q); if (!c || tight(c.r, q)) return null; return { r: c.r, q, sure: c.sure } }
/** Small print between two lines of a table is not a sign: a sign has some room above and below its words. */
const tight = (r: Rect, q: Quad) => { const t = Math.min(q[0].y, q[1].y), b = Math.max(q[2].y, q[3].y), H = b - t; return H < 60 && Math.min(t - r.y, r.y + r.h - b) < H * 0.12 }

/** Words on a narrow coloured strip that may lean, with something else close above or below. Gives back the page as if the strip went on in every direction. */
export function strip(p: Page, q: Quad): { page: Page; out: (x: number, y: number) => boolean } | null {
  const ax = (q[0].x + q[3].x) / 2, ay = (q[0].y + q[3].y) / 2, bx = (q[1].x + q[2].x) / 2, by = (q[1].y + q[2].y) / 2, L = Math.hypot(bx - ax, by - ay), H = (Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y) + Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y)) / 2; if (H < 10 || L < H) return null
  const ux = (bx - ax) / L, uy = (by - ay) / L, at = (u: number, v: number) => { const x = Math.round(ax + u * ux - v * uy), y = Math.round(ay + u * uy + v * ux); return x < 0 || y < 0 || x >= p.w || y >= p.h ? -1 : (y * p.w + x) * 4 }, st = Math.max(1, H / 40)
  const n = new Map<number, number[]>(); let all = 0; for (let v = -H / 2; v < H / 2; v += st) for (let u = 0; u < L; u += st) { const i = at(u, v); if (i < 0) continue; const k = (p.data[i] >> 5) << 6 | (p.data[i + 1] >> 5) << 3 | p.data[i + 2] >> 5, t = n.get(k) ?? [0, 0, 0, 0]; t[0]++; for (let c = 0; c < 3; c++) t[c + 1] += p.data[i + c]; n.set(k, t); all++ }
  const kinds: number[][] = []; for (const v of [...n.values()].sort((a, b) => b[0] - a[0])) { const c = [1, 2, 3].map(i => v[i] / v[0]); if (v[0] < all * 0.06 || kinds.length === 3) break; if (kinds.every(k => Math.abs(k[0] - c[0]) + Math.abs(k[1] - c[1]) + Math.abs(k[2] - c[2]) > 110)) kinds.push(c) }
  const is = (i: number, k: number[]) => i >= 0 && Math.abs(p.data[i] - k[0]) + Math.abs(p.data[i + 1] - k[1]) + Math.abs(p.data[i + 2] - k[2]) < 110
  // The strip is the colour right around the letters.
  let paper: number[] | null = null, best = 0.6; for (const k of kinds) { let a = 0, m = 0; for (let u = 0; u < L; u += st) for (const v of [-H * 0.53, H * 0.53]) { m++; if (is(at(u, v), k)) a++ } if (a / m > best) { best = a / m; paper = k } } if (!paper) return null
  const K = paper, reach = (go: (d: number, t: number) => number, a: number, b: number, far: number) => { const o: number[] = []; for (let t = a; t < b; t += st) { let d = 0, miss = 0; while (d < far && miss < 2) { if (is(go(d, t), K)) miss = 0; else miss++; d++ } o.push(d - miss) } o.sort((x, y) => x - y); return Math.max(0, o[Math.floor(o.length * 0.3)] - 1) }
  const far = H * 1.2, T = H / 2 + reach((d, t) => at(t, -H / 2 - d), 0, L, far), B = H / 2 + reach((d, t) => at(t, H / 2 + d), 0, L, far), l = reach((d, t) => at(-d, t), -H * 0.4, H * 0.4, far), r = L + reach((d, t) => at(L + d, t), -H * 0.4, H * 0.4, far)
  if (T > H * 1.4 && B > H * 1.4) return null // that is simply the page
  const data = p.data.slice(), w = H * 7, xs = [-w, L + w].flatMap(u => [-w / 3, w / 3].map(v => ax + u * ux - v * uy)), ys = [-w, L + w].flatMap(u => [-w / 3, w / 3].map(v => ay + u * uy + v * ux)), uv = (x: number, y: number) => [(x - ax) * ux + (y - ay) * uy, -(x - ax) * uy + (y - ay) * ux]
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(p.h, Math.max(...ys)); y++) for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(p.w, Math.max(...xs)); x++) { const [u, v] = uv(x, y), U = Math.max(-l, Math.min(r, u)), V = Math.max(-T, Math.min(B, v)); if (U === u && V === v) continue; const i = (y * p.w + x) * 4, j = at(U, V), good = is(j, K); for (let c = 0; c < 3; c++) data[i + c] = good ? p.data[j + c] : K[c] }
  return { page: { ...p, data }, out: (x, y) => { const [u, v] = uv(x, y); return u < -l || u > r || v < -T || v > B } }
}

/** Words that run over the edge of their sign. `frame` is how thick the sign's frame is on each side the words cross: left, top, right, bottom. */
export interface Over { page: Page; r: Rect; q: Quad; edge: Rect; frame: number[] }
/** Finds a sign whose words go on past its edge, and gives back the page as if the sign were big enough for them. Whatever else is out there is left out. */
export function over(p: Page, q: Quad): Over | null {
  const xs = q.map(a => a.x), ys = q.map(a => a.y), X0 = Math.max(0, Math.floor(Math.min(...xs))), X1 = Math.min(p.w, Math.ceil(Math.max(...xs))), Y0 = Math.max(0, Math.floor(Math.min(...ys))), Y1 = Math.min(p.h, Math.ceil(Math.max(...ys))), f = loose(p, q, true); if (!f) return null
  const e = f.r, ex = e.x + e.w, ey = e.y + e.h, h = f.q[2].y - f.q[0].y; if (h < 12) return null
  const px = (x: number, y: number) => { const i = (y * p.w + x) * 4; return [p.data[i], p.data[i + 1], p.data[i + 2]] }, off = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]), mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]
  const st = Math.max(1, Math.round(h / 60)), ch: number[][] = [[], [], []]; for (let y = f.q[0].y; y < f.q[2].y; y += st) for (let x = e.x; x < ex; x += st) { const c = px(x, y); if (off(c, f.paper) > 160) c.forEach((v, i) => ch[i].push(v)) } if (ch[0].length < 30) return null
  const ink = ch.map(mid), T = off(ink, f.paper) * 0.5, deep = Math.max(2, Math.round(h * 0.03))
  // Which edges the ink touches from inside, while the box goes on outside.
  const touch = (at: (k: number, t: number) => number[], a: number, b: number) => { let n = 0, m = 0; for (let k = 0; k < deep; k++) for (let t = a; t < b; t += st) { m++; if (off(at(k, t), f.paper) > T) n++ } return n / m > 0.08 }
  const L = e.x - X0 > h * 0.2 && touch((k, t) => px(e.x + k, t), e.y, ey), R = X1 - ex > h * 0.2 && touch((k, t) => px(ex - 1 - k, t), e.y, ey), U = e.y - Y0 > h * 0.1 && touch((k, t) => px(t, e.y + k), e.x, ex), D = Y1 - ey > h * 0.1 && touch((k, t) => px(t, ey - 1 - k), e.x, ex)
  if (!L && !R && !U && !D) return null // the words end on the sign
  const g = Math.round(h * 0.3), a = L ? Math.max(0, X0 - g) : e.x, b = R ? Math.min(p.w, X1 + g) : ex, c0 = U ? Math.max(0, Y0 - g) : e.y, d = D ? Math.min(p.h, Y1 + g) : ey, r = { x: a, y: c0, w: b - a, h: d - c0 }, data = p.data.slice(), m = Math.round(h * 0.04)
  const y0 = U ? Y0 : f.q[0].y, y1 = D ? Y1 : f.q[2].y, x0 = L ? X0 : f.q[0].x, x1 = R ? X1 : f.q[1].x
  // The frame: lines next to the edge that are dark all along, also where there are no letters.
  const thick = [(k: number, t: number) => [e.x - 1 - k, t], (k: number, t: number) => [t, e.y - 1 - k], (k: number, t: number) => [ex + k, t], (k: number, t: number) => [t, ey + k]].map((at, s) => {
    let last = 0, miss = 0; const [t0, t1, u0, u1] = s & 1 ? [e.x, ex, x0 - m, x1 + m] : [e.y, ey, y0 - m, y1 + m]
    for (let k = 0; k < h * 0.35 && miss <= h * 0.05; k++) { let n = 0, z = 0; for (let t = t0; t < t1; t++) { if (t > u0 && t < u1) continue; const [x, y] = at(k, t); if (x < 0 || y < 0 || x >= p.w || y >= p.h) return last; z++; if (off(px(x, y), f.paper) > T) n++ } if (z > 3 && n / z > 0.9) { last = k + 1; miss = 0 } else miss++ } return last })
  // Something dark right behind the frame makes it look thicker than it is. It is the same all round.
  const bar = Math.min(...thick.filter(v => v > 0), 1e9), frame = [L, U, R, D].map((on, s) => on && bar < 1e9 && thick[s] ? bar : 0)
  const clamp = (v: number, a: number, b: number) => v < a ? a : v > b ? b : v
  for (let y = r.y; y < r.y + r.h; y++) for (let x = a; x < b; x++) {
    if (x >= e.x && x < ex && y >= e.y && y < ey) continue
    // On the frame the letters can't be told from it, so they go on as they were just inside.
    const X = x < e.x && x >= e.x - frame[0] ? e.x : x >= ex && x < ex + frame[2] ? ex - 1 : x, Y = y < e.y && y >= e.y - frame[1] ? e.y : y >= ey && y < ey + frame[3] ? ey - 1 : y
    const i = (y * p.w + x) * 4, k = Y < y0 - m || Y > y1 + m || X < x0 - m || X > x1 + m ? 0 : clamp(1.6 - off(px(X, Y), ink) / 45, 0, 1); for (let c = 0; c < 3; c++) data[i + c] = f.paper[c] * (1 - k) + ink[c] * k
  }
  return { page: { ...p, data }, r, edge: e, frame, q: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] }
}

/** The box of the words was drawn too big and takes in the edge of the sign. Looks from the middle outwards instead, and draws the box again around the letters. */
function loose(p: Page, q: Quad, cross = false): { r: Rect; q: Quad; paper: number[] } | null {
  const xs = q.map(a => a.x), ys = q.map(a => a.y), X0 = Math.max(0, Math.floor(Math.min(...xs))), X1 = Math.min(p.w, Math.ceil(Math.max(...xs))), Y0 = Math.max(0, Math.floor(Math.min(...ys))), Y1 = Math.min(p.h, Math.ceil(Math.max(...ys))), W = X1 - X0, H = Y1 - Y0
  if (H < 20 || W < H * 0.8 || Math.abs(q[1].y - q[0].y) > H * 0.25) return null
  // The commonest colours in the middle: one of them is the board, another the letters.
  const n = new Map<number, number[]>(), st = Math.max(1, Math.round(H / 60)); let all = 0
  for (let y = Y0 + H * 0.2 | 0; y < Y1 - H * 0.2; y += st) for (let x = X0 + W * 0.1 | 0; x < X1 - W * 0.1; x += st) { const i = (y * p.w + x) * 4, k = (p.data[i] >> 5) << 6 | (p.data[i + 1] >> 5) << 3 | p.data[i + 2] >> 5, v = n.get(k) ?? [0, 0, 0, 0]; v[0]++; for (let c = 0; c < 3; c++) v[c + 1] += p.data[i + c]; n.set(k, v); all++ }
  const kinds: number[][] = []
  for (const v of [...n.values()].sort((a, b) => b[0] - a[0])) { const c = [1, 2, 3].map(i => v[i] / v[0]); if (v[0] < all * 0.08 || kinds.length === 3) break; if (kinds.every(k => Math.abs(k[0] - c[0]) + Math.abs(k[1] - c[1]) + Math.abs(k[2] - c[2]) > 110)) kinds.push(c) }
  for (const paper of kinds) { const b = around(p, X0, Y0, X1, Y1, st, paper, cross); if (b) return { ...b, paper } }
  return null
}

function around(p: Page, X0: number, Y0: number, X1: number, Y1: number, st: number, paper: number[], cross: boolean): { r: Rect; q: Quad } | null {
  const W = X1 - X0, H = Y1 - Y0, far = (x: number, y: number) => { const i = (y * p.w + x) * 4; return Math.abs(p.data[i] - paper[0]) + Math.abs(p.data[i + 1] - paper[1]) + Math.abs(p.data[i + 2] - paper[2]) > 110 }
  // Only when the rim of the box is not board: a box that sits well on its board needs none of this.
  let rim = 0, seen = 0; const look = (x: number, y: number) => { seen++; if (far(x, y)) rim++ }
  for (let x = X0; x < X1; x += st) { look(x, Y0); look(x, Y1 - 1) } for (let y = Y0; y < Y1; y += st) { look(X0, y); look(X1 - 1, y) }
  if (!cross && rim < seen * 0.15) return null
  const share = (k: number, row: boolean, a: number, b: number) => { const s = Math.max(1, (b - a) / 90); let m = 0, t = 0; for (let v = a; v < b; v += s) { t++; if (row ? far(v | 0, k) : far(k, v | 0)) m++ } return m / t }
  const deep = Math.max(2, Math.round(H * 0.03)), edge = (from: number, dir: number, end: number, row: boolean, a: number, b: number) => { for (let k = from; dir > 0 ? k < end : k >= end; k += dir) { let j = 0; while (j < deep && k + dir * j >= 0 && k + dir * j < (row ? p.h : p.w) && share(k + dir * j, row, a, b) > 0.92) j++; if (j === deep) return k } return null }
  const cx = (X0 + X1) >> 1, cy = (Y0 + Y1) >> 1, t = edge(cy, -1, Math.max(0, Y0 - H >> 0), true, X0 + W * 0.15, X1 - W * 0.15), b = edge(cy, 1, Math.min(p.h, Y1 + H), true, X0 + W * 0.15, X1 - W * 0.15); if (t === null || b === null || b - t < H * 0.35) return null
  const h = b - t, l = edge(cx, -1, Math.max(0, X0 - H), false, t + h * 0.06, b - h * 0.06), r = edge(cx, 1, Math.min(p.w, X1 + H), false, t + h * 0.06, b - h * 0.06); if (l === null || r === null) return null
  const in_ = Math.max(1, Math.round(h * 0.02)), R = { x: l + 1 + in_, y: t + 1 + in_, w: r - l - 1 - 2 * in_, h: b - t - 1 - 2 * in_ }; if (R.w < 8 || R.h < 8 || (cross && (R.w < W * 0.5 || R.h < H * 0.5))) return null // not the inside of a letter
  // The letters: the band of rows around the middle that has ink in it, then the columns.
  const reach = (from: number, dir: number, end: number, row: boolean, a: number, c: number, gap: number) => { let last = from, miss = 0; for (let k = from; dir > 0 ? k < end : k >= end; k += dir) if (share(k, row, a, c) > 0.03) { last = k; miss = 0 } else if (++miss > gap) break; return last }
  const y0 = reach(cy, -1, R.y, true, R.x, R.x + R.w, h * 0.06), y1 = reach(cy, 1, R.y + R.h, true, R.x, R.x + R.w, h * 0.06) + 1, x0 = reach(cx, -1, R.x, false, y0, y1, h * 2), x1 = reach(cx, 1, R.x + R.w, false, y0, y1, h * 2) + 1
  const air = Math.max(2, h * 0.015); if (y1 - y0 < 10 || x1 - x0 < 6 || (!cross && (y0 < R.y + air || y1 > R.y + R.h - air || x0 < R.x + air || x1 > R.x + R.w - air))) return null // no air around the letters: that was no board
  return { r: R, q: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] }
}

function close(p: Page, q: Quad): { r: Rect; sure: boolean } | null {
  const xs = q.map(a => a.x), ys = q.map(a => a.y), H = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y); if (H < 12) return null
  const lean = Math.abs(q[1].y - q[0].y) + Math.abs(q[3].x - q[0].x); if (lean > H * 0.5) return null // boards that lean a lot are not cut straight
  const X0 = Math.max(0, Math.floor(Math.min(...xs))), X1 = Math.min(p.w, Math.ceil(Math.max(...xs))), Y0 = Math.max(0, Math.floor(Math.min(...ys))), Y1 = Math.min(p.h, Math.ceil(Math.max(...ys)))
  if (X1 - X0 < 4 || Y1 - Y0 < 4) return null
  const mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1], ring: number[][] = [[], [], []], g = Math.max(1, Math.round(H * 0.05)), st = Math.max(1, Math.round((X1 - X0) / 160))
  const take = (x: number, y: number) => { if (x < 0 || y < 0 || x >= p.w || y >= p.h) return; const i = (y * p.w + x) * 4; for (let c = 0; c < 3; c++) ring[c].push(p.data[i + c]) }
  for (let x = X0; x < X1; x += st) { take(x, Y0 - g); take(x, Y1 + g) }
  if (ring[0].length < 8) return null
  const paper = ring.map(mid), off = (x: number, y: number) => { const i = (y * p.w + x) * 4; return Math.abs(p.data[i] - paper[0]) + Math.abs(p.data[i + 1] - paper[1]) + Math.abs(p.data[i + 2] - paper[2]) }
  const d: number[] = []; for (let y = Y0; y < Y1; y += st) for (let x = X0; x < X1; x += st) d.push(off(x, y)); d.sort((a, b) => a - b)
  const ink = d[Math.floor(d.length * 0.95)]; if (ink < 60) return null
  // How much of one line across is not paper.
  const T = ink * 0.4, share = (k: number, across: boolean) => { const a = across ? X0 : Y0, b = across ? X1 : Y1, s = Math.max(1, (b - a) >> 6); let n = 0, m = 0; for (let t = a; t < b; t += s) { m++; if (across ? off(t, k) > T : off(k, t) > T) n++ } return n / m }
  // Outwards until something begins that also goes on. A thin rule or another line of words does not count.
  const go = (from: number, dir: number, end: number, across: boolean): [number, boolean] => {
    const deep = Math.max(4, Math.round(H * 0.3)), one = Math.max(1, Math.round(H / 60))
    for (let k = from; dir > 0 ? k < end : k >= end; k += dir) { if (share(k, across) < 0.3) continue; let n = 0, m = 0; for (let j = 0; j < deep; j += one) { const y = k + dir * j; if (dir > 0 ? y >= end : y < end) break; m++; if (share(y, across) > 0.45) n++ } if (m > 2 && n / m > 0.7) return [k, true] }
    return [dir > 0 ? end - 1 : end, false]
  }
  const e = Math.round(H * 0.02), [t, a] = go(Y0 - e, -1, 0, true), [b, c] = go(Y1 + e, 1, p.h, true), [l, f] = go(X0 - e, -1, 0, false), [r, h] = go(X1 + e, 1, p.w, false), near = 1.15 * H
  const by = [a && Y0 - t < near, c && b - Y1 < near, f && X0 - l < near, h && r - X1 < near].filter(Boolean).length; if (by < 2) return null
  const in_ = Math.max(1, Math.round(H * 0.025)), x = Math.min(X0, l + (f ? 1 + in_ : 0)), y = Math.min(Y0, t + (a ? 1 + in_ : 0)), R = Math.max(X1, r + (h ? -in_ : 1)), B = Math.max(Y1, b + (c ? -in_ : 1))
  return { r: { x, y, w: R - x, h: B - y }, sure: a && c && f && h }
}
