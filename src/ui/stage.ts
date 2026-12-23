import type { Pt, Quad } from '../engine/types'
import type { Page, Rect } from './doc'
import { take } from './doc'
import type { Patch } from './rpc'

export const ACC = '#0071e3', INK = '#1d1d1f', DESK = '#f5f5f7'
export interface Hands {
  /** Return true to take the drag, false to let it move the view. */
  down(p: Pt, e: PointerEvent): boolean
  move(p: Pt, e: PointerEvent): void
  up(p: Pt, e: PointerEvent): void
  tap(p: Pt, e: PointerEvent): void
  hover(p: Pt | null, e: PointerEvent | null): void
  cancel(): void
}

export class Stage {
  s = 1; x = 0; y = 0
  page: Page | null = null
  hands!: Hands
  paintOver: (c: CanvasRenderingContext2D) => void = () => {}
  onview: () => void = () => {}
  onsize: () => void = () => {}
  comparing = false
  private live: Patch | null = null
  private float: ((c: CanvasRenderingContext2D) => void) | null = null // letters in motion, over the picture and under the marks
  private c2: CanvasRenderingContext2D
  private o2: CanvasRenderingContext2D
  private want = false
  fitted = true
  private fly = 0
  private aim: { s: number; x: number; y: number } | null = null // where a move that is still going will end
  W = 0; H = 0
  pad = { t: 60, r: 0, b: 140, l: 0 } // taken up by the bars that float over it
  scrolls = false // the wheel scrolls (long documents) instead of zooming

  constructor(readonly el: HTMLElement, private pic: HTMLCanvasElement, private over: HTMLCanvasElement) {
    this.c2 = pic.getContext('2d')!; this.o2 = over.getContext('2d')!
    new ResizeObserver(() => this.size()).observe(el); this.size(); this.listen()
  }
  private get roomy() { return this.W > 640 && this.H > 420 }

  private size() {
    const r = this.el.getBoundingClientRect(), d = devicePixelRatio || 1, ow = this.W, oh = this.H; this.W = r.width; this.H = r.height
    this.over.width = Math.round(r.width * d); this.over.height = Math.round(r.height * d)
    if (this.fitted) this.fit(false); else { this.x += (this.W - ow) / 2; this.y += (this.H - oh) / 2; this.place() }
    this.onsize(); this.now() // resizing wiped the marks, so they go back before anyone sees
  }

  show(p: Page | null, refit = true, ready?: ImageBitmap) {
    this.page = p; this.live = null; this.float = null; this.comparing = false
    this.pic.hidden = !p; if (!p) return this.redraw()
    if (this.pic.width !== p.w || this.pic.height !== p.h) { this.pic.width = p.w; this.pic.height = p.h }
    if (ready) { this.c2.clearRect(0, 0, p.w, p.h); this.c2.drawImage(ready, 0, 0); ready.close() } else this.paint(null)
    if (refit) this.fit(false); else this.place()
  }
  /** Repaints from the page pixels. The part being typed on stays on top. */
  paint(r: Rect | null) {
    const p = this.page; if (!p) return
    if (this.pic.width !== p.w || this.pic.height !== p.h) { this.pic.width = p.w; this.pic.height = p.h; this.fit(false) }
    const px = this.comparing ? p.orig : p.px
    if (!r) this.c2.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, p.w, p.h), 0, 0)
    else if (r.w && r.h) this.c2.putImageData(new ImageData(take(px, p.w, r).data as Uint8ClampedArray<ArrayBuffer>, r.w, r.h), r.x, r.y)
    if (this.live && !this.comparing) this.lay(this.live)
  }
  private lay(p: Patch) { if (p.w) this.c2.putImageData(new ImageData(p.data as Uint8ClampedArray<ArrayBuffer>, p.w, p.h), p.x, p.y) }
  /** Shows unsaved pixels while typing. `float` draws what is still moving on top of them, frame by frame. */
  try(p: Patch | null, float: typeof this.float = null) { if (this.float || float) { this.float = float; this.redraw() } if (p && p === this.live) return; const o = this.live; this.live = null; if (o) this.paint(o); this.live = p; if (p && !this.comparing) this.lay(p) }
  compare(on: boolean) { if (this.comparing === on || !this.page) return; this.comparing = on
    // Only the changed places differ, so only those are swapped.
    const t = this.page.touched; if (!t) this.paint(null); else { for (const r of t) this.paint(r); if (on && this.live) this.paint(this.live) }
    if (!on && this.live) this.lay(this.live); this.redraw() }

  fit(anim = true) {
    const p = this.page; this.fitted = true; if (!p || !this.W) return
    const q = this.pad, m = this.roomy ? 28 : 10, w = this.W - q.l - q.r - 2 * m, h = this.H - q.t - q.b - 2 * (this.roomy ? 14 : 10)
    let s = Math.min(w / p.w, h / p.h, Math.max(1, Math.min(2.5, 420 / Math.max(p.w, p.h))))
    if (this.scrolls && (this.roomy || this.W > this.H * 1.3)) s = Math.max(s, Math.min(w, this.roomy ? 860 : 520) / p.w)
    s = Math.max(0.01, s)
    this.go(s, q.l + m + (w - p.w * s) / 2, q.t + (this.roomy ? 14 : 10) + Math.max(0, (h - p.h * s) / 2), anim)
  }
  /** Moves the view so a piece of text is comfortable to read and not under the keyboard. */
  reveal(q: Quad, tall: number) {
    const xs = q.map(p => p.x), ys = q.map(p => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), h = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y)
    const o = this.pad, L = o.l, R = this.W - o.r, T = o.t, B = this.H - o.b
    const n = this.aim ?? this; let s = n.s; if (h * s < tall) s = Math.min(8, tall / h, Math.max(n.s, (R - L - 60) / Math.max(1, x1 - x0)))
    const seen = n.x + x0 * s > L + 12 && n.x + x1 * s < R - 12 && n.y + y0 * s > T + 10 && n.y + y1 * s < B - 42
    if (s === n.s && seen) return
    const w = (x1 - x0) * s, mid = B - T > 40 ? T + (B - T) * 0.45 : (T + B) / 2; this.fitted = false
    // A picture bigger than the space keeps filling it, instead of leaving a gap beside the word. A smaller one sits in the middle.
    const p = this.page!, hold = (v: number, a: number, b: number, size: number, end: number) => size > b - a ? Math.min(a + 10, Math.max(b - end - size, v)) : Math.max(a, Math.min(b - end - size, a + (b - a - size) / 2))
    this.go(s, hold(w > R - L - 40 ? L + 20 - x0 * s : (L + R) / 2 - (x0 + x1) / 2 * s, L, R, p.w * s, 10), hold(mid - (y0 + y1) / 2 * s, T, B, p.h * s, 50), true)
  }
  private go(s: number, x: number, y: number, anim: boolean) {
    cancelAnimationFrame(this.fly); this.aim = null
    if (!anim || matchMedia('(prefers-reduced-motion: reduce)').matches) { this.s = s; this.x = x; this.y = y; return this.place() }
    this.aim = { s, x, y }; const a = [this.s, this.x, this.y], t0 = performance.now(), D = 320
    const f = (t: number) => { const k = Math.min(1, Math.max(0, (t - t0) / D)), e = 1 - (1 - k) ** 4; this.s = a[0] + (s - a[0]) * e; this.x = a[1] + (x - a[1]) * e; this.y = a[2] + (y - a[2]) * e; this.place(); this.now(); if (k < 1) this.fly = requestAnimationFrame(f); else this.aim = null }
    this.fly = requestAnimationFrame(f)
  }
  zoom(f: number, cx = this.W / 2, cy = (this.pad.t + this.H - this.pad.b) / 2, anim = false) {
    if (!this.page) return
    const s = Math.max(Math.min(0.05, this.s), Math.min(24, this.s * f)), k = s / this.s; this.fitted = false
    this.go(s, cx - (cx - this.x) * k, cy - (cy - this.y) * k, anim)
  }
  pan(dx: number, dy: number) { this.fitted = false; cancelAnimationFrame(this.fly); this.aim = null; this.x += dx; this.y += dy; this.place() }
  private place() {
    const p = this.page; if (p) {
      const m = 70, w = p.w * this.s, h = p.h * this.s
      this.x = Math.min(this.W - Math.min(m, w), Math.max(Math.min(m, w) - w, this.x)); this.y = Math.min(this.H - Math.min(m, h), Math.max(Math.min(m, h) - h, this.y))
      this.pic.style.transform = `translate(${this.x}px,${this.y}px) scale(${this.s})`
      this.pic.style.imageRendering = this.s * (devicePixelRatio || 1) >= 3 ? 'pixelated' : 'auto'
    }
    this.onview(); this.redraw()
  }
  toPage(e: { clientX: number; clientY: number }): Pt { const r = this.el.getBoundingClientRect(); return { x: (e.clientX - r.left - this.x) / this.s, y: (e.clientY - r.top - this.y) / this.s } }
  at = (p: Pt): Pt => ({ x: this.x + p.x * this.s, y: this.y + p.y * this.s })

  redraw() { if (this.want) return; this.want = true; requestAnimationFrame(() => { if (this.want) this.now() }) }
  /** Draws the marks in the same frame the picture moves in, so they never trail behind it. */
  private now() { this.want = false; this.draw() }
  private draw() {
    const c = this.o2, d = devicePixelRatio || 1; c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, this.W, this.H)
    const p = this.page; if (!p) return
    if (this.float && !this.comparing) { c.save(); c.beginPath(); c.rect(this.x, this.y, p.w * this.s, p.h * this.s); c.clip(); this.float(c); c.restore() }
    this.paintOver(c)
  }
  space = false
  private listen() {
    // Without this, Chrome takes a quick flick for a scroll and swallows the next tap on a button.
    this.el.addEventListener('touchmove', e => { if (e.cancelable) e.preventDefault() }, { passive: false })
    const on = new Map<number, PointerEvent>(); let mode: 'none' | 'tool' | 'pan' | 'pinch' | 'maybe' = 'none', first: PointerEvent | null = null, last = { x: 0, y: 0 }, far = false, gap = 0
    const mid = () => { const v = [...on.values()], r = this.el.getBoundingClientRect(); return v.length < 2 ? { x: v[0].clientX - r.left, y: v[0].clientY - r.top, d: 0 } : { x: (v[0].clientX + v[1].clientX) / 2 - r.left, y: (v[0].clientY + v[1].clientY) / 2 - r.top, d: Math.hypot(v[0].clientX - v[1].clientX, v[0].clientY - v[1].clientY) } }
    this.el.addEventListener('pointerdown', e => {
      flush()
      if ((e.target as HTMLElement).closest('button, input') || !this.page) return
      e.preventDefault(); try { this.el.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ }
      on.set(e.pointerId, e)
      if (on.size === 2) { if (mode === 'tool') this.hands.cancel(); mode = 'pinch'; const m = mid(); last = m; gap = m.d; return }
      if (on.size > 2) return
      first = e; far = false; last = { x: e.clientX, y: e.clientY }
      if (e.button === 1 || this.space) mode = 'pan'
      else if (e.button !== 0) { on.delete(e.pointerId); mode = 'none' }
      else mode = this.hands.down(this.toPage(e), e) ? 'tool' : 'maybe'
      this.el.classList.toggle('panning', mode === 'pan')
    })
    this.el.addEventListener('pointermove', e => {
      if (!on.has(e.pointerId)) { if (e.pointerType !== 'touch') this.hands.hover(this.toPage(e), e); return }
      on.set(e.pointerId, e)
      if (mode === 'pinch') { const m = mid(); if (on.size < 2) return; this.pan(m.x - last.x, m.y - last.y); if (gap > 0) this.zoom(m.d / gap, m.x, m.y); last = m; gap = m.d; return }
      if (first && !far && Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) > (e.pointerType === 'touch' ? 9 : 3)) { far = true; if (mode === 'maybe') { mode = 'pan'; this.el.classList.add('panning') } }
      if (mode === 'pan') this.pan(e.clientX - last.x, e.clientY - last.y)
      if (mode === 'tool') this.hands.move(this.toPage(e), e)
      last = { x: e.clientX, y: e.clientY }
    })
    // An iPhone only lets the keyboard open from inside touchend, so taps wait those few moments for it.
    let later: (() => void) | null = null; const flush = () => { const f = later; later = null; f?.() }
    this.el.addEventListener('touchend', flush)
    const end = (e: PointerEvent) => {
      if (!on.delete(e.pointerId)) return
      const p = this.toPage(e), was = mode
      if (was === 'pinch') { if (on.size === 1) { mode = 'pan'; const v = [...on.values()][0]; last = { x: v.clientX, y: v.clientY }; far = true } else if (!on.size) mode = 'none'; return }
      if (on.size) return
      mode = 'none'; this.el.classList.remove('panning')
      if (e.type === 'pointercancel') { if (was === 'tool') this.hands.cancel(); return }
      const act = () => { if (was === 'tool') this.hands.up(p, e); else if (was === 'maybe' && !far) this.hands.tap(p, e) }
      if (e.pointerType !== 'touch') return act()
      later = act; setTimeout(flush, 80)
    }
    this.el.addEventListener('pointerup', end); this.el.addEventListener('pointercancel', end)
    this.el.addEventListener('pointerleave', () => this.hands.hover(null, null))
    this.el.addEventListener('wheel', e => {
      if (!this.page) return; e.preventDefault()
      const r = this.el.getBoundingClientRect(), u = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1, dx = e.deltaX * u, dy = e.deltaY * u
      const notch = !dx && Math.abs(dy) >= 80 && Number.isInteger(dy)
      if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-dy * (notch ? 0.002 : 0.01)), e.clientX - r.left, e.clientY - r.top)
      else if (!this.scrolls && notch && !e.shiftKey) this.zoom(Math.exp(-dy * 0.0018), e.clientX - r.left, e.clientY - r.top)
      else e.shiftKey && !dx ? this.pan(-dy, 0) : this.pan(-dx, -dy)
    }, { passive: false })
    // Safari sends its own pinch events on a trackpad.
    let gs = 1; this.el.addEventListener('gesturestart', e => { e.preventDefault(); gs = 1 }); this.el.addEventListener('gesturechange', e => { e.preventDefault(); if (on.size) return; const g = e as any, r = this.el.getBoundingClientRect(); this.zoom(g.scale / gs, g.clientX - r.left, g.clientY - r.top); gs = g.scale })
  }
}
