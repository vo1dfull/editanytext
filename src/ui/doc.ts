import type { PdfFile, PdfFont } from '../pdf'
import type { Match, Overrides, Patch, Quad, Style } from './rpc'
import { engine, sweep } from './rpc'

/** One piece of text on the page. Never changed in place: edits make a new copy, so undo can put the old one back. */
export interface Item {
  id: string
  quad: Quad // where the original text sits, used for matching
  orig: string // what the picture says
  text: string // what it says now
  box: Quad // where the text is now
  ov: Overrides
  under: Patch | null // pixels before the edit
  after: Patch | null // pixels after it
  style?: Style // only for text that was added
  font?: string // embedded PDF font
  match?: Match
  moved?: { id: string; was: Item }[] // texts after it that were pushed along
}
export interface Rect { x: number; y: number; w: number; h: number }
export interface Page {
  id: string; index: number; w: number; h: number
  px: Uint8ClampedArray; orig: Uint8ClampedArray
  items: Item[]; jpegQ: number; fonts: PdfFont[]
  state: 'reading' | 'ready' | 'failed'; found: number; load: number; why: string
  touched: Rect[] | null // every place that was ever written to, null when that is unknown
  dirty: number; resized: boolean
  go: number // how often it was read, only the last one counts
  ready: Promise<unknown>
}
type Snap = Pick<Page, 'w' | 'h' | 'px' | 'orig' | 'items' | 'resized'>
type Step = { page: Page; pix?: { at: Rect; a: Patch; b: Patch }[]; items: [Item[], Item[]]; snap?: [Snap, Snap] }

export const uid = () => Math.random().toString(36).slice(2, 9)
export const bounds = (q: Quad): Rect => { const xs = q.map(p => p.x), ys = q.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y } }
export const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
export const height = (q: Quad) => Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y)
export const width = (q: Quad) => Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y)
/** Everything the matcher looks at around a piece of text. */
export const reach = (q: Quad): Rect => { const b = bounds(q), p = Math.max(14, height(q) * 1.1) + 18; return { x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p } }
/** The texts that follow directly on the same line. Table columns are too far away to count. */
export function after(p: Page, i: Item): Item[] {
  const out: Item[] = [], ang = (q: Quad) => Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x); let c = i
  if (Math.abs(ang(i.quad)) > 0.02) return out
  for (;;) {
    const a = bounds(c.quad), mid = a.y + a.h / 2
    const n = p.items.filter(o => o !== c && !out.includes(o) && !o.style && o !== i).map(o => ({ o, b: bounds(o.quad) })).filter(({ b, o }) => Math.abs(b.y + b.h / 2 - mid) < Math.min(a.h, b.h) * 0.45 && b.x > a.x + a.w * 0.5 && b.x - a.x - a.w < Math.min(a.h, b.h) * 0.75 && Math.abs(ang(o.quad)) < 0.02).sort((x, y) => x.b.x - y.b.x)[0]
    if (!n || n.o.after || out.length > 5) return out
    out.push(n.o); c = n.o
  }
}
export const sidOf = (p: Page, i: Item) => `${p.id}/${i.id}/${i.orig}`

export function take(px: Uint8ClampedArray, pw: number, r: Rect): Patch {
  const data = new Uint8ClampedArray(r.w * r.h * 4)
  for (let y = 0; y < r.h; y++) { const i = ((r.y + y) * pw + r.x) * 4; data.set(px.subarray(i, i + r.w * 4), y * r.w * 4) }
  return { ...r, data }
}
export function lay(px: Uint8ClampedArray, pw: number, p: Patch) { for (let y = 0; y < p.h; y++) px.set(p.data.subarray(y * p.w * 4, (y + 1) * p.w * 4), ((p.y + y) * pw + p.x) * 4) }
const union = (a: Rect, b: Rect): Rect => { if (!a.w) return b; if (!b.w) return a; const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y } }
const none: Rect = { x: 0, y: 0, w: 0, h: 0 }

export class Doc {
  pages: (Page | null)[]
  at = 0
  past: Step[] = []; next: Step[] = []
  saved = 0 // edit count when last saved
  count = 0
  opened = new Map<string, { page: string; area: Rect }>() // live matches in the worker
  onpaint: (page: Page, r: Rect | null) => void = () => {}
  onchange: () => void = () => {}

  constructor(readonly name: string, readonly kind: 'png' | 'jpg' | 'webp' | 'pdf', readonly pdf: PdfFile | null, total: number, readonly sample = false) { this.pages = new Array(total).fill(null) }
  get page() { return this.pages[this.at]! }
  get unsaved() { return !this.sample && this.count !== this.saved }

  add(index: number, w: number, h: number, px: Uint8ClampedArray, jpegQ: number, copy?: ArrayBuffer): Page {
    const p: Page = { id: uid(), index, w, h, px, orig: px, items: [], jpegQ, fonts: [], state: 'reading', found: 0, load: 1, why: '', touched: [], dirty: 0, resized: false, go: 0, ready: Promise.resolve() }
    this.pages[index] = p; this.sync(p, copy); return p
  }
  sync(p: Page, copy?: ArrayBuffer) { void engine.setPage(p.id, p.w, p.h, copy ?? p.px.slice().buffer, p.jpegQ) }

  /** Forgets pages that were only looked at, so long PDFs do not fill up memory. */
  trim(keep = 4) {
    const busy = new Set([...this.past, ...this.next].map(s => s.page))
    const idle = this.pages.filter((p): p is Page => !!p && p.index !== this.at && !p.dirty && !busy.has(p)).sort((a, b) => Math.abs(b.index - this.at) - Math.abs(a.index - this.at))
    while (idle.length > keep) this.drop(idle.shift()!)
  }
  drop(p: Page) { this.pages[p.index] = null; this.forget(p, null); void engine.dropPage(p.id); sweep() }
  close() { this.spare = null; for (const p of this.pages) if (p) this.drop(p); this.past = []; this.next = []; this.pdf?.close() }

  /** Closes matches whose surroundings have changed. */
  forget(p: Page, r: Rect | null, except?: string) {
    for (const [sid, o] of this.opened) if (o.page === p.id && sid !== except && (!r || hits(o.area, r))) { this.opened.delete(sid); void engine.close(sid) }
  }

  private spare: { from: Uint8ClampedArray; to: Uint8ClampedArray; n: number } | null = null
  /** The first change needs a copy of the page. It is made a bit at a time beforehand, so nothing stutters. */
  prepare(p: Page) {
    if (p.px !== p.orig || this.spare?.from === p.px) return
    const s = this.spare = { from: p.px, to: new Uint8ClampedArray(p.px.length), n: 0 }
    const bit = () => { if (this.spare !== s) return; s.to.set(s.from.subarray(s.n, s.n + 4e6), s.n); s.n += 4e6; if (s.n < s.from.length) setTimeout(bit, 4) }
    setTimeout(bit, 4)
  }
  private own(p: Page) {
    const s = this.spare; if (s?.from !== p.px) { p.px = p.px.slice(); return }
    if (s.n < s.from.length) s.to.set(s.from.subarray(s.n), s.n); p.px = s.to; this.spare = null
  }

  write(p: Page, patch: Patch) {
    if (!patch.w) return
    if (p.px === p.orig) this.own(p)
    const { x, y, w, h } = patch, t = p.touched; if (t && !t.some(r => r.x <= x && r.y <= y && r.x + r.w >= x + w && r.y + r.h >= y + h)) { if (t.length > 300) p.touched = null; else t.push({ x, y, w, h }) }
    lay(p.px, p.w, patch); void engine.put(p.id, patch)
  }

  /** Text whose pixels were touched by a later edit becomes part of the picture. It can still be clicked and matched again. */
  private settle(items: Item[], r: Rect, except: Set<string>) {
    return items.map(i => !except.has(i.id) && i.after && hits(i.after, r) ? { id: uid(), quad: i.box, orig: i.text, text: i.text, box: i.box, ov: {}, under: null, after: null, font: i.font } : i)
  }

  /** Records pixel changes. Each patch holds the new pixels, the page still has the old ones unless `was` says otherwise. */
  edit(p: Page, list: { patch: Patch; was?: Patch | null }[], items: Item[], own: string[] = [], keep?: string) {
    const before = p.items, pix: Step['pix'] = []; let next = items
    for (const { patch, was } of list) {
      // `was` is the older version of the same edit. The page currently shows what was under it.
      const at = union(was ?? none, patch); if (!at.w) continue
      const a = take(p.px, p.w, at)
      if (was) { const tmp = a.data; for (let y = 0; y < was.h; y++) tmp.set(was.data.subarray(y * was.w * 4, (y + 1) * was.w * 4), ((was.y - at.y + y) * at.w + was.x - at.x) * 4) }
      this.write(p, patch)
      pix.push({ at, a, b: take(p.px, p.w, at) })
      next = this.settle(next, at, new Set(own)); this.forget(p, at, keep)
      this.onpaint(p, at)
    }
    p.items = next
    this.push({ page: p, pix, items: [before, next] })
  }

  shape(p: Page, make: (s: Snap) => Snap) {
    const a: Snap = { w: p.w, h: p.h, px: p.px, orig: p.orig, items: p.items, resized: p.resized }, b = make(a)
    this.push({ page: p, items: [a.items, b.items], snap: [a, b] }); this.put(p, b)
  }
  private put(p: Page, s: Snap) { Object.assign(p, s); p.touched = null; this.forget(p, null); this.sync(p); this.onpaint(p, null) }

  private push(s: Step) {
    s.page.dirty++; this.count++; this.past.push(s); this.next = []
    let bytes = 0; const cap = matchMedia('(pointer: coarse)').matches ? 1.6e8 : 6e8
    for (let i = this.past.length - 1; i >= 0; i--) { const t = this.past[i]; bytes += t.snap ? t.snap[0].px.length * 2 : t.pix!.reduce((n, q) => n + q.a.data.length * 2, 0); if (bytes > cap && i < this.past.length - 1) { this.past.splice(0, i + 1); break } }
    this.onchange()
  }
  undo() { const s = this.past.pop(); if (!s) return null; this.next.push(s); this.play(s, 0); s.page.dirty--; this.count--; this.onchange(); return s.page }
  redo() { const s = this.next.pop(); if (!s) return null; this.past.push(s); this.play(s, 1); s.page.dirty++; this.count++; this.onchange(); return s.page }
  private play(s: Step, to: 0 | 1) {
    if (s.snap) this.put(s.page, s.snap[to])
    else for (const q of to ? s.pix! : [...s.pix!].reverse()) { const p = to ? q.b : q.a; this.write(s.page, p); this.forget(s.page, q.at); this.onpaint(s.page, q.at) }
    s.page.items = s.items[to]
  }
}

// Whole page changes ------------------------------------------------------------

export function crop(s: Snap, r: Rect): Snap {
  const c = (px: Uint8ClampedArray) => take(px, s.w, r).data, m = (q: Quad) => q.map(p => ({ x: p.x - r.x, y: p.y - r.y })) as Quad
  const px = c(s.px)
  return { w: r.w, h: r.h, px, orig: s.orig === s.px ? px : c(s.orig), resized: true, items: s.items.filter(i => { const b = bounds(i.box); return b.x >= r.x - 2 && b.y >= r.y - 2 && b.x + b.w <= r.x + r.w + 2 && b.y + b.h <= r.y + r.h + 2 }).map(i => ({ ...i, id: uid(), quad: m(i.box), box: m(i.box), orig: i.text, ov: {}, under: null, after: null, style: undefined, match: undefined })) }
}
export function turn(s: Snap, how: 'left' | 'right' | 'flip' | 'flop'): Snap {
  const side = how === 'left' || how === 'right', W = side ? s.h : s.w, H = side ? s.w : s.h
  const go = (px: Uint8ClampedArray) => {
    const a = new Uint32Array(px.buffer, px.byteOffset, px.length / 4), b = new Uint32Array(W * H)
    for (let y = 0, i = 0; y < s.h; y++) for (let x = 0; x < s.w; x++, i++) b[how === 'right' ? x * W + (W - 1 - y) : how === 'left' ? (H - 1 - x) * W + y : how === 'flip' ? y * W + (W - 1 - x) : (H - 1 - y) * W + x] = a[i]
    return new Uint8ClampedArray(b.buffer)
  }
  const px = go(s.px); return { w: W, h: H, px, orig: s.orig === s.px ? px : go(s.orig), resized: true, items: [] }
}

/** Covers an area for good: the original pixels are replaced, not hidden underneath. */
export function cover(p: Page, r: Rect, how: 'blocks' | 'blur' | 'solid', color: number[]): Patch {
  const o = take(p.px, p.w, r), d = o.data, { w, h } = r
  if (how === 'solid') { for (let i = 0; i < d.length; i += 4) { d[i] = color[0]; d[i + 1] = color[1]; d[i + 2] = color[2]; d[i + 3] = 255 } return o }
  const cell = Math.max(8, Math.round(Math.min(w, h) / 2.5))
  const n = Math.max(1, Math.round(w / cell)), m = Math.max(1, Math.round(h / cell))
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const x0 = Math.round(i * w / n), x1 = Math.round((i + 1) * w / n), y0 = Math.round(j * h / m), y1 = Math.round((j + 1) * h / m), t = [0, 0, 0, 0]; let k = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const q = (y * w + x) * 4; for (let c = 0; c < 4; c++) t[c] += d[q + c]; k++ }
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const q = (y * w + x) * 4; for (let c = 0; c < 4; c++) d[q + c] = t[c] / k }
  }
  if (how === 'blocks') return o
  // Blur starts from the averaged blocks, so there is nothing sharp left to recover.
  const rad = Math.max(3, Math.round(cell * 0.6)), tmp = new Float32Array(Math.max(w, h))
  for (let pass = 0; pass < 3; pass++) for (let c = 0; c < 4; c++) {
    const line = (at: number, step: number, len: number) => { let s = 0; const g = (i: number) => d[at + Math.min(len - 1, Math.max(0, i)) * step + c]; for (let i = -rad; i <= rad; i++) s += g(i); for (let i = 0; i < len; i++) { tmp[i] = s / (2 * rad + 1); s += g(i + rad + 1) - g(i - rad) } for (let i = 0; i < len; i++) d[at + i * step + c] = tmp[i] }
    for (let y = 0; y < h; y++) line(y * w * 4, 4, w); for (let x = 0; x < w; x++) line(x * 4, w * 4, h)
  }
  return o
}
