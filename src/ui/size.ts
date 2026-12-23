import type { Pt } from '../engine/types'
import { type Item, type Page, type Rect, bounds, height, take, width } from './doc'
import type { Edit, Editor } from './edit'
import type { Patch, Quad } from './rpc'
import type { Stage } from './stage'

/** Making words bigger or smaller by the box around them.
 *  While a hand is on it, the letters that are already drawn are scaled over a picture without them. As soon as it rests, the engine draws them for real. */

export const LEAST = 0.3, MOST = 3
/** -1, 0 or 1 along the words and down them. {1, 1} is the bottom right corner. */
export interface Grip { x: -1 | 0 | 1; y: -1 | 0 | 1 }
export interface Shape { box: Quad; k: number; by: Pt }

const calm = matchMedia('(prefers-reduced-motion: reduce)')
const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k }), sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y }), dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y, far = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
/** The two directions of a box, and how long it is in each. */
export function axes(q: Quad) { const w = width(q), h = height(q) || 1, e1 = w > 1e-6 ? { x: (q[1].x - q[0].x) / w, y: (q[1].y - q[0].y) / w } : { x: (q[3].y - q[0].y) / h, y: -(q[3].x - q[0].x) / h }; return { o: q[0], w, h, e1, e2: { x: (q[3].x - q[0].x) / h, y: (q[3].y - q[0].y) / h } } }
/** A place in a box, 0 to 1 each way. */
export const spot = (q: Quad, u: number, v: number): Pt => { const a = axes(q); return add(add(a.o, a.e1, u * a.w), a.e2, v * a.h) }

// The letters, lifted off the picture --------------------------------------------------
interface Sprite { img: HTMLCanvasElement; x: number; y: number; w: number; h: number }
export interface Lifted { base: Patch; word: Sprite | null; rest: Sprite | null; from: Shape; text: string }

const join = (l: Rect[], p: Page): Rect => { const x = Math.max(0, Math.floor(Math.min(...l.map(r => r.x)))), y = Math.max(0, Math.floor(Math.min(...l.map(r => r.y)))); return { x, y, w: Math.min(p.w, Math.ceil(Math.max(...l.map(r => r.x + r.w)))) - x, h: Math.min(p.h, Math.ceil(Math.max(...l.map(r => r.y + r.h)))) - y } }
/** Lays a patch over another. With `page`, only the pixels that differ from the page, because the rest may belong to someone else. */
function lay(to: Patch, a: Patch, page?: Page) {
  for (let y = Math.max(a.y, to.y); y < Math.min(a.y + a.h, to.y + to.h); y++) for (let x = Math.max(a.x, to.x); x < Math.min(a.x + a.w, to.x + to.w); x++) {
    const i = ((y - a.y) * a.w + x - a.x) * 4, j = ((y - to.y) * to.w + x - to.x) * 4
    if (page) { const q = (y * page.w + x) * 4; if (page.px[q] === a.data[i] && page.px[q + 1] === a.data[i + 1] && page.px[q + 2] === a.data[i + 2] && page.px[q + 3] === a.data[i + 3]) continue }
    to.data[j] = a.data[i]; to.data[j + 1] = a.data[i + 1]; to.data[j + 2] = a.data[i + 2]; to.data[j + 3] = a.data[i + 3]
  }
}
/** What was put on the paper between two columns, see-through where the paper shows, so it can go over the paper somewhere else. */
function peel(now: Patch, bare: Patch, x0: number, x1: number): Sprite | null {
  const { w, h } = now, a = now.data, b = bare.data, d = new Uint8Array(w * h), n = new Uint32Array(256); let all = 0
  x0 = Math.max(0, Math.round(x0 - now.x)); x1 = Math.min(w, Math.round(x1 - now.x))
  let l = w, t = h, r = -1, e = -1
  for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) {
    const i = y * w + x, j = i * 4, m = Math.max(Math.abs(a[j] - b[j]), Math.abs(a[j + 1] - b[j + 1]), Math.abs(a[j + 2] - b[j + 2]), Math.abs(a[j + 3] - b[j + 3])); if (m < 4) continue
    d[i] = m; if (m > 10) { n[m]++; all++ } if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > e) e = y
  }
  if (r < 0) return null
  let top = 255; for (let left = all * 0.04; top > 24 && (left -= n[top]) > 0;) top--
  const W = r - l + 1, H = e - t + 1, img = document.createElement('canvas'), c = img.getContext('2d')!, o = c.createImageData(W, H); img.width = W; img.height = H
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y + t) * w + x + l, m = d[i]; if (!m) continue
    const v = Math.min(1, m / top), j = i * 4, q = (y * W + x) * 4; for (let k = 0; k < 3; k++) o.data[q + k] = b[j + k] + (a[j + k] - b[j + k]) / v
    o.data[q + 3] = v * 255
  }
  c.putImageData(o, 0, 0); return { img, x: now.x + l, y: now.y + t, w: W, h: H }
}
/** Takes the words, and the ones that move along with them, off the picture as it looks right now. */
export function lift(e: Edit, from: Shape, bare: Patch[], after: Item[], moved: number): Lifted {
  const p = e.page, d = e.drawn!, has = d.w > 0, r = join([...(has ? [d] : []), ...bare.filter(b => b.w), ...after.map(n => { const b = bounds(n.quad), m = b.h * 0.3; return { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m } }), bounds(from.box)], p)
  const base = take(p.px, p.w, r), now = take(p.px, p.w, r); for (const b of bare) if (b.w) lay(base, b, p); if (has) lay(now, d)
  const end = Math.max(from.box[1].x, from.box[2].x), cut = after.length ? (end + Math.max(end, bounds(after[0].quad).x + moved)) / 2 : 1e9
  return { base, word: peel(now, base, -1, cut), rest: after.length ? peel(now, base, cut, 1e9) : null, from, text: e.text }
}

// Sizes worth stopping at ----------------------------------------------------------------
interface Stop { k: number; why: 'own' | 'kin' | 'fit'; item?: Item }
const TALL = /[A-Z0-9bdfhijklt!?()[\]{}|/\\&%$#@"'“”‘’À-ÖØ-Þß]/, LOW = /[gjpqyQ,;()[\]{}|/\\$@ç]/
/** How tall words are for their size, going by the letters in them. */
const build = (t: string) => { const up = TALL.test(t) ? 0.72 : 0.52, down = LOW.test(t) ? 0.21 : 0; return up + down }
/** How big the words nearby are next to ours. The reader only gives boxes, so this goes by which letters stand in them. */
function kin(e: Edit): { k: number; item: Item }[] {
  const own = e.item, size = e.match?.size ?? own.style?.geom.size ?? 0; if (!size) return []
  const H = height(own.quad), pad = own.style || own.font ? 0 : Math.max(0, H / size - build(own.orig)), b = bounds(own.box), out: { k: number; item: Item; far: number }[] = []
  for (const n of e.page.items) {
    if (n.id === own.id || !n.text.trim()) continue
    const q = bounds(n.box), dx = Math.max(0, q.x - b.x - b.w, b.x - q.x - q.w), dy = Math.max(0, q.y - b.y - b.h, b.y - q.y - q.h), d = Math.hypot(dx, dy); if (d > Math.max(H, q.h) * 3.5) continue
    const s = n.style ? n.style.geom.size * (n.ov.sizeMul ?? 1) : n.match ? n.match.size * (n.ov.sizeMul ?? 1) : own.font && n.font ? size * height(n.quad) / H : own.style ? height(n.quad) / 1.1 : height(n.quad) / (build(n.orig) + pad), k = s / size
    if (k > LEAST && k < MOST && Math.abs(Math.log(k)) > 0.09) out.push({ k, item: n, far: d })
  }
  const seen: typeof out = []; for (const o of out.sort((x, y) => x.far - y.far)) if (seen.length < 5 && !seen.some(s => Math.abs(Math.log(s.k / o.k)) < 0.06)) seen.push(o)
  return seen
}
/** Where the words may be, measured along them and down them. */
export interface Room { l: number; r: number; t: number; b: number; mx: number; my: number }
export function room(e: Edit): Room | null {
  const q = (e.match as { room?: Quad } | null)?.room; if (!q || e.item.style || !e.drawn) return null
  const a = axes(e.drawn.box), U = (p: Pt) => dot(p, a.e1), V = (p: Pt) => dot(p, a.e2), l = Math.max(U(q[0]), U(q[3])), r = Math.min(U(q[1]), U(q[2])), t = Math.max(V(q[0]), V(q[1])), b = Math.min(V(q[2]), V(q[3])), o = e.item.quad, H = height(o)
  if (r - l < H * 0.5 || b - t < H * 0.5) return null
  // As much air as the old words had, within reason.
  const air = (x: number, y: number, lo: number, hi: number) => Math.max(H * lo, Math.min(H * hi, x, y))
  return { l, r, t, b, mx: air(Math.min(U(o[0]), U(o[3])) - l, r - Math.max(U(o[1]), U(o[2])), 0.12, 0.6), my: air(Math.min(V(o[0]), V(o[1])) - t, b - Math.max(V(o[2]), V(o[3])), 0.04, 0.3) }
}
/** The biggest size that still fits when one point stays where it is. */
function filled(s: Shape, at: Pt, m: Room): number | null {
  const a = axes(s.box), u = dot(at, a.e1), v = dot(at, a.e2), u0 = dot(a.o, a.e1), v0 = dot(a.o, a.e2); let f = 1e9
  for (const [side, edge, air] of [[u0 + a.w - u, m.r - u, m.mx], [u - u0, u - m.l, m.mx], [v0 + a.h - v, m.b - v, m.my], [v - v0, v - m.t, m.my]]) if (side > a.h * 0.02 && edge > 0) f = Math.min(f, (edge - air) / side)
  return f > 0 && f < 1e8 ? s.k * f : null
}
/** Words right beside these on the same line. Then they keep to the line and to their side of it. */
export function beside(e: Edit): boolean {
  if (e.next.length) return true
  const b = bounds(e.item.quad), H = height(e.item.quad); return e.page.items.some(n => { if (n.id === e.item.id) return false; const q = bounds(n.box); return Math.abs(q.y + q.h / 2 - b.y - b.h / 2) < Math.min(q.h, b.h) * 0.45 && Math.max(q.x - b.x - b.w, b.x - q.x - q.w) < H * 0.8 })
}

const ACC = '#0071e3', INK = '#1d1d1f'
const trace = (c: CanvasRenderingContext2D, col: string, w: number, a = 1) => { c.globalAlpha = a; c.strokeStyle = col; c.lineWidth = w; c.stroke(); c.globalAlpha = 1 }

interface Drag { g: Grip; start: Shape; undo: Step; anchor: Pt; hold: Pt; corner: Pt; p0: Pt; moved: boolean; touch: boolean; stops: Stop[]; most: number }
export interface Step { text: string; k: number; by: Pt; hand: boolean }

export class Sizer {
  drag: Drag | null = null
  private over: Grip | null = null // under the mouse
  private glow = 0; private lit = 0; private at = 0 // how much the border shows that it can be held
  private stop: Stop | null = null
  private finger: Pt = { x: 0, y: 0 }; private pill = 0; private word = ''; private gone = 0; private near = false // the little label
  private rest = 0; private tapped = { t: 0, x: 0, y: 0 }
  constructor(private ed: Editor, private stage: Stage, private font: string, private touch: () => boolean) {}

  get on() { return !!this.drag?.moved }
  /** How far the line sits from the letters, on screen. */
  pad(q: Quad) { return Math.max(2, Math.min(5, height(q) * this.stage.s * 0.14)) }
  private can() { const e = this.ed.cur; return !!e?.ready && !!e.drawn && !!e.text.trim() && width(this.ed.box()) > 0.5 }
  /** The dots on the corners. Tiny words get fewer, so that nothing covers them. */
  private dots(): Grip[] {
    if (!this.can()) return []; const q = this.ed.box(), s = this.stage.s, p = this.pad(q), w = width(q) * s + 2 * p, h = height(q) * s + 2 * p, t = this.touch(), small = h < (t ? 28 : 25)
    return small && w < (t ? 40 : 24) ? [{ x: 1, y: 1 }] : small ? [{ x: -1, y: -1 }, { x: 1, y: 1 }] : [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }]
  }
  private local(p: Pt) { const q = this.ed.box().map(this.stage.at) as Quad, a = axes(q), d = sub(this.stage.at(p), a.o); return { u: dot(d, a.e1), v: dot(d, a.e2), w: a.w, h: a.h, a } }
  /** Which part of the border is here, if any. The words themselves, and other words, come first. */
  hit(p: Pt, touch: boolean, other: (p: Pt) => Item | null): Grip | null {
    if (!this.can()) return null
    const { u, v, w, h } = this.local(p), pad = this.pad(this.ed.box()), out = Math.max(-u, u - w, -v, v - h), reach = touch ? 26 : 11; let best: Grip | null = null, d = reach
    if (out < (touch ? 1 : Math.min(1, pad / 2)) && !(!touch && this.dots().some(g => far({ x: u, y: v }, { x: g.x < 0 ? -pad : w + pad, y: g.y < 0 ? -pad : h + pad }) < 7))) return null
    for (const g of this.dots()) { const n = far({ x: u, y: v }, { x: g.x < 0 ? -pad : w + pad, y: g.y < 0 ? -pad : h + pad }); if (n < d) { d = n; best = g } }
    if (!best && out <= pad + (touch ? 13 : 6)) best = v < 0 && -v >= Math.max(-u, u - w) ? { x: 0, y: -1 } : v > h && v - h >= Math.max(-u, u - w) ? { x: 0, y: 1 } : { x: u < w / 2 ? -1 : 1, y: 0 }
    if (best && out > pad + (best.x && best.y ? (touch ? 9 : 5) : touch ? 6 : 3)) { const o = other(p); if (o && o.id !== this.ed.cur!.item.id) return null }
    return best
  }
  /** The arrow for a part of the border, turned with the words. */
  cursor(g: Grip) {
    const a = axes(this.ed.box()), t = Math.atan2(a.e1.y, a.e1.x) + (g.x && g.y ? (g.x === g.y ? Math.PI / 4 : -Math.PI / 4) : g.x ? 0 : Math.PI / 2), deg = ((t * 180 / Math.PI) % 180 + 180) % 180, n = Math.round(deg / 45) % 4, name = ['ew', 'nwse', 'ns', 'nesw'][n] + '-resize'
    if (Math.abs(((deg - n * 45 + 90) % 180 + 180) % 180 - 90) < 5) return name // the system's own is close enough
    const d = 'M3.500 12 8 7.500v3h8v-3l4.500 4.500-4.500 4.500v-3H8v3Z'
    return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'><path d='${d}' transform='rotate(${deg.toFixed(1)} 12 12)' fill='#000' stroke='#fff' stroke-width='1.300' stroke-linejoin='round'/></svg>`)}") 12 12, ${name}`
  }
  hover(g: Grip | null) { const a = this.over; if (a?.x === g?.x && a?.y === g?.y) return; this.over = g; if (g) void this.ed.lift(); this.light() }
  private light() { this.lit = this.over || this.on ? 1 : 0; this.stage.redraw() }

  down(g: Grip, p: Pt, touch: boolean) {
    const ed = this.ed, e = ed.cur!, s = ed.shape(e), flat = beside(e), by = ed.rise(e), page = e.page
    // What lies opposite stays. A side keeps to the line the words stand on. Above and below, the middle stays, unless there are words beside it.
    const au = g.x ? (1 - g.x) / 2 : flat ? 0 : 0.5, av = g.y ? (1 - g.y) / 2 : by, anchor = spot(s.box, au, av), corner = spot(s.box, g.x ? (1 + g.x) / 2 : au, g.y ? (1 + g.y) / 2 : av), b = bounds(s.box)
    const stops: Stop[] = [{ k: 1, why: 'own' }], m = room(e), fit = m && filled(s, anchor, m); if (fit && fit > LEAST && fit < MOST) stops.unshift({ k: fit, why: 'fit' })
    const step = Math.hypot(corner.x - anchor.x, corner.y - anchor.y) * this.stage.s / s.k // pixels on screen for one whole size
    for (const n of kin(e)) if (stops.every(t => Math.abs(t.k - n.k) * step > 16 || (t.why === 'fit' && Math.abs(t.k - n.k) * step > 9))) stops.push({ k: n.k, why: 'kin', item: n.item })
    this.drag = { g, start: s, undo: ed.step(e), anchor, hold: { x: au, y: av }, corner, p0: p, moved: false, touch, stops, most: Math.min(MOST, Math.max(s.k, s.k * Math.min(page.w / Math.max(1, b.w), page.h / Math.max(1, b.h)))) }
    this.over = g; this.finger = this.stage.at(p); this.near = true; void ed.lift(); this.light()
  }
  move(p: Pt, free = false) {
    const d = this.drag, ed = this.ed, e = ed.cur; if (!d || !e) return
    this.finger = this.stage.at(p)
    if (!d.moved) { const n = far(p, d.p0) * this.stage.s, slack = d.touch ? 5 : 2; if (n < slack) return; d.moved = true; d.p0 = add(d.p0, sub(p, d.p0), slack / n); this.word = ''; this.light() }
    const to = add(d.corner, sub(p, d.p0)), arm = sub(d.corner, d.anchor), a = axes(d.start.box)
    // Along a side only the distance from the opposite side counts.
    const dir = d.g.x && d.g.y ? arm : d.g.x ? { x: a.e1.x * d.g.x, y: a.e1.y * d.g.x } : { x: a.e2.x * d.g.y, y: a.e2.y * d.g.y }, long = dot(arm, dir) || 1
    let k = d.start.k * dot(sub(to, d.anchor), dir) / long; k = Math.max(LEAST, Math.min(d.most, k))
    // A soft stop: it holds a little and lets go smoothly, so nothing ever jumps.
    this.stop = null; if (!free) { const px = Math.hypot(arm.x, arm.y) * this.stage.s * (d.g.x && d.g.y ? 1 : long / Math.hypot(arm.x, arm.y)) / d.start.k, s = d.stops.map(s => ({ s, n: (k - s.k) * px })).filter(s => s.s.k <= d.most).sort((x, y) => Math.abs(x.n) - Math.abs(y.n))[0], IN = d.touch ? 5 : 4, OUT = IN * 2.5
      if (s && Math.abs(s.n) < OUT) { const n = Math.abs(s.n), v = n <= IN ? 0 : (n - IN) * OUT / (OUT - IN); k = s.s.k + Math.sign(s.n) * v / px; if (!v) this.stop = s.s } }
    ed.resize(d.start, k, d.anchor, d.hold); this.show(k); clearTimeout(this.rest); this.rest = window.setTimeout(() => { if (this.drag === d && ed.cur === e) void ed.draw(e) }, 90); ed.onsync()
  }
  /** Lets go. False when nothing was dragged, so it was only a tap. */
  up(): boolean {
    const d = this.drag, ed = this.ed, e = ed.cur; this.drag = null; clearTimeout(this.rest); this.stop = null; this.fade(); if (!this.near) this.over = null
    if (d?.touch) this.over = null; this.light(); if (!d?.moved) return false
    if (e) { ed.keep(d.undo); if (e.live) void ed.draw(e); ed.onchange() } return true
  }
  cancel() {
    const d = this.drag; this.drag = null; clearTimeout(this.rest); this.stop = null; this.pill = 0; this.word = ''; this.over = null; this.light()
    if (d?.moved && this.ed.cur) { this.ed.back(d.undo); this.ed.onsync() }
  }
  /** Two taps on the border. */
  twice(p: Pt, t: number) { const s = this.stage.at(p), l = this.tapped, two = t - l.t < 420 && far(s, l) < 26; this.tapped = { t: two ? 0 : t, ...s }; return two }
  /** Bigger or smaller by a step, from the keys and the Style sheet. 0 goes back to how it was. */
  nudge(d: -1 | 0 | 1) {
    const ed = this.ed, e = ed.cur; if (!e?.ready || !e.drawn) return; const s = ed.shape(e), size = e.match?.size ?? e.item.style?.geom.size ?? 20, b = bounds(s.box), now = size * s.k
    const most = Math.max(s.k, Math.min(MOST, s.k * Math.min(e.page.w / Math.max(1, b.w), e.page.h / Math.max(1, b.h)))), k = d ? Math.max(LEAST, Math.min(most, (now + d * Math.max(0.5, Math.round(now * 0.03))) / size)) : 1
    ed.keep(ed.step(e), 'nudge'); if (d) ed.resize(s, k, null, null); else ed.reset(); void ed.draw(e); ed.onsync(); this.near = false; this.show(k); this.fade(650)
  }
  private show(k: number) { this.word = `${Math.round(k * 100)}%`; this.pill = 1; this.gone = 0 }
  private fade(ms = 0) { if (this.word) { this.gone = performance.now() + ms; this.stage.redraw() } }

  /** The box, its dots and whatever a drag needs to say. */
  draw(c: CanvasRenderingContext2D, line: (q: Quad, pad: number, r: number) => void) {
    const q = this.ed.box(), now = performance.now(), dt = Math.min(50, now - this.at); this.at = now
    if (calm.matches) this.glow = this.lit; else this.glow += (this.lit - this.glow) * (1 - Math.exp(-dt / 55)); if (Math.abs(this.lit - this.glow) < 0.01) this.glow = this.lit; else this.stage.redraw()
    const pad = this.pad(q), g = this.glow, s = q.map(this.stage.at) as Quad, a = axes(s)
    if (this.on) this.guide(c, a, pad)
    line(q, pad, 7); trace(c, '#fff', 3.5 + g * 0.9, 0.7); trace(c, ACC, 1.75 + g * 0.75)
    const t = this.touch(), held = this.drag?.g ?? this.over
    for (const n of this.dots()) {
      const p = add(add(a.o, a.e1, n.x < 0 ? -pad : a.w + pad), a.e2, n.y < 0 ? -pad : a.h + pad), me = held?.x === n.x && held.y === n.y, r = (t ? 6 : 4.75) + (me ? g * 1.5 : 0), k = Math.SQRT1_2 * 1.5
      const m = add(add(p, a.e1, -n.x * k), a.e2, -n.y * k) // on the round of the corner, not out in the open
      c.beginPath(); c.arc(m.x, m.y, r + 1.75, 0, 7); c.fillStyle = '#fff'; c.globalAlpha = 0.75; c.fill(); c.globalAlpha = 1; c.beginPath(); c.arc(m.x, m.y, r, 0, 7); c.fillStyle = '#fff'; c.fill(); c.beginPath(); c.arc(m.x, m.y, r - 0.9, 0, 7); trace(c, ACC, 1.8)
    }
  }
  /** One thin line that shows what the size agrees with. */
  private guide(c: CanvasRenderingContext2D, a: ReturnType<typeof axes>, pad: number) {
    const s = this.stop; if (!s) return; const d = this.drag!, y = d.g.y < 0 || !d.g.y ? -pad : a.h + pad, P = (u: number, v: number) => add(add(a.o, a.e1, u), a.e2, v); let l = -26, r = a.w + 26, v = y
    if (s.item) { // reaches over to the words that are the same size
      const q = s.item.box.map(this.stage.at) as Quad, n = q.map(p => ({ u: dot(sub(p, a.o), a.e1), v: dot(sub(p, a.o), a.e2) })), n0 = Math.min(...n.map(p => p.u)), n1 = Math.max(...n.map(p => p.u)), t = Math.min(...n.map(p => p.v)), b = Math.max(...n.map(p => p.v))
      if (b < 0 || t > a.h) { v = b < 0 ? b + 3 : t - 3; l = n0; r = n1 } else { l = Math.min(l, n0); r = Math.max(r, n1) }
    }
    const A = P(l, v), B = P(r, v); c.lineCap = 'round'; c.beginPath(); c.moveTo(A.x, A.y); c.lineTo(B.x, B.y); trace(c, '#fff', 3, 0.6); trace(c, ACC, 1)
  }
  /** The size by the finger. Drawn last, over everything. */
  label(c: CanvasRenderingContext2D) {
    if (!this.word) return; const t = performance.now(); let a = this.pill
    if (this.gone) { a = t < this.gone ? 1 : calm.matches ? 0 : Math.max(0, 1 - (t - this.gone) / 220); if (!a) { this.word = ''; return } this.stage.redraw() }
    c.font = `600 13px ${this.font}`; const W = Math.max(50, c.measureText(this.word).width + 20), H = 26; let x = this.finger.x + 16, y = this.finger.y + 18
    if (this.drag?.touch || this.touch()) { const q = this.ed.cur && bounds(this.ed.box().map(this.stage.at) as Quad); x = this.finger.x - W / 2; y = this.finger.y - 62; if (q && y + H > q.y - 12 && y < q.y + q.h && q.h < 90) y = q.y - H - 16 } // over the finger, and not over the words else if (y + H > this.stage.H - this.stage.pad.b - 4) y = this.finger.y - H - 14
    if (!this.near && this.ed.cur) { const q = this.ed.box().map(this.stage.at), b = bounds(q as Quad); x = b.x + b.w / 2 - W / 2; y = b.y - H - 14 }
    x = Math.max(6, Math.min(this.stage.W - this.stage.pad.r - W - 6, x)); y = Math.max(this.stage.pad.t + 6, y)
    c.globalAlpha = a * 0.88; c.fillStyle = INK; c.beginPath(); c.roundRect(x, y, W, H, 13); c.fill(); c.globalAlpha = a; c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillText(this.word, x + W / 2, y + 13.5); c.textAlign = 'left'; c.globalAlpha = 1
  }
  /** Nothing is being edited any more. */
  clear() { if (this.drag) this.drag = null; clearTimeout(this.rest); this.stop = null; this.over = null; this.lit = this.glow = 0; this.word = '' }
}
