import './wait.css'
import type { Pt, Quad } from '../engine/types'

// Everything that shows while something is being worked on: one line for the panel, and light on the picture itself.
// All of it runs on the clock, not on frames, so it looks the same on every screen.

const clock = () => performance.now()
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const clamp = (v: number, a = 0, b = 1) => v < a ? a : v > b ? b : v
/** Slow start, slow end. */
const ease = (t: number) => { t = clamp(t); return t * t * (3 - 2 * t) }
const out3 = (t: number) => 1 - (1 - clamp(t)) ** 3

/** Follows the real number without ever going back. Between two reports it creeps on a little, less and less, so it never looks stuck. */
class Glide {
  v = 0; private real = 0; private heard = 0; private last = 0
  constructor(now: number, from = 0) { this.v = this.real = from; this.heard = this.last = now }
  to(part: number, now: number) { if (part > this.real) { this.real = Math.min(1, part); this.heard = now } }
  at(now: number) {
    const dt = clamp(now - this.last, 0, 1000); this.last = Math.max(now, this.last)
    const hope = this.real >= 1 ? 1 : Math.min(0.96, this.real + (1 - this.real) * 0.3 * (1 - Math.exp(-(now - this.heard) / 5000)))
    if (hope > this.v) this.v += (hope - this.v) * (1 - Math.exp(-dt / (this.real >= 1 ? 90 : 260)))
    return this.v
  }
}

// The line -----------------------------------------------------------------------

/** A slim line that fills up, with a few words above it. */
export function bar(): { el: HTMLElement; set(part: number | null, label?: string): void; done(): Promise<void> } {
  const el = document.createElement('div'), words = document.createElement('span'), track = document.createElement('div'), fill = document.createElement('i')
  el.className = 'wait'; words.className = 'wait-words'; track.className = 'wait-line'; track.append(fill); el.append(words, track); words.hidden = true
  track.setAttribute('role', 'progressbar'); track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', '100')
  let g: Glide | null = null, raf = 0, away = 0, said = -1, end: Promise<void> | null = null
  const tick = () => {
    raf = 0; if (!g) return
    const now = clock(), v = g.at(now), n = Math.round(v * 100); fill.style.transform = `translateX(${(v * 100 - 100).toFixed(2)}%)`
    if (n !== said) track.setAttribute('aria-valuenow', String(said = n))
    if (el.isConnected) away = now; if (now - (away ||= now) < 3000 && v < 0.9995) go() // taken off the page for good: stop
  }
  const go = () => { raf ||= requestAnimationFrame(tick) }
  return {
    el,
    set(part, label) {
      if (end) return
      if (label !== undefined && words.textContent !== label) { words.textContent = label; words.hidden = !label; track.setAttribute('aria-label', label) }
      const now = performance.now(); away = now
      if (part === null) { if (!g) { track.classList.add('wait-open'); track.removeAttribute('aria-valuenow') } return }
      if (!g) { track.classList.remove('wait-open'); g = new Glide(now, 0.02) }
      g.to(part, now); go()
    },
    done() {
      return end ??= (async () => {
        const rest = (ms: number) => new Promise<void>(r => setTimeout(r, ms)), now = performance.now(); away = now
        track.classList.remove('wait-open'); g ??= new Glide(now); g.to(1, now); go(); await rest(calm.matches ? 120 : 380)
        el.classList.add('wait-gone'); await rest(220); g = null; cancelAnimationFrame(raf)
      })()
    },
  }
}

// Light on the picture --------------------------------------------------------------

interface View { at(p: Pt): Pt; s: number; x: number; y: number; w: number; h: number }
interface Box { q: Quad; y: number; lit: boolean } // lit: the light has reached it
interface Work { q: Quad; from: number; to: number; g: Glide | null } // to: when it ended, 0 is still going

let accent = ''
const PASS = 2100, WORD = 1250 // ms for one pass of the light over a page, and over a word
const LIT = 460, DIM = 0.16, TINT = 0.18

let scanFrom = 0, scanTo = 0, front: Glide | null = null, found: Box[] = [], names = new Set<string>()
let still: Path2D | null = null, groups: { shape: Path2D; lit: number }[] = [] // lines that have finished lighting up, kept as one shape, and those that are still at it
let word: Work | null = null, area: Work | null = null, fresh: { q: Quad; from: number; v: number } | null = null

/** The outline of a text box with soft corners, whichever way it leans. */
function round(p: Path2D | CanvasRenderingContext2D, q: Quad, pad: number, r: number) {
  const n = q.length, cx = (q[0].x + q[2].x) / 2, cy = (q[0].y + q[2].y) / 2, L = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y) || 1, ux = (q[1].x - q[0].x) / L, uy = (q[1].y - q[0].y) / L
  const X = (i: number) => { const a = q[i % n], u = (a.x - cx) * ux + (a.y - cy) * uy, v = (a.y - cy) * ux - (a.x - cx) * uy; return a.x + Math.sign(u) * pad * ux - Math.sign(v) * pad * uy }
  const Y = (i: number) => { const a = q[i % n], u = (a.x - cx) * ux + (a.y - cy) * uy, v = (a.y - cy) * ux - (a.x - cx) * uy; return a.y + Math.sign(u) * pad * uy + Math.sign(v) * pad * ux }
  for (let i = 0; i < n; i++) {
    const ax = X(i), ay = Y(i), bx = X(i + 1), by = Y(i + 1), c = X(i + 2), d = Y(i + 2), l = Math.hypot(bx - ax, by - ay) || 1, m = Math.hypot(c - bx, d - by) || 1, k = Math.min(r / l, 0.5), j = Math.min(r / m, 0.5)
    if (!i) p.moveTo(ax + (bx - ax) * k, ay + (by - ay) * k)
    p.lineTo(bx - (bx - ax) * k, by - (by - ay) * k); p.quadraticCurveTo(bx, by, bx + (c - bx) * j, by + (d - by) * j)
  }
  p.closePath()
}
const tall = (q: Quad) => Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y)

const kept = new Map<string, CanvasGradient>(); let keptFor: unknown = null
/** A soft light, `len` long and lying at zero, longer behind than in front. Made once and moved about. */
function hill(c: CanvasRenderingContext2D, rgb: string, top: number, len: number, across: boolean) {
  if (keptFor !== c || kept.size > 40) { kept.clear(); keptFor = c }
  len = Math.round(len); const n = rgb + top + '/' + len + across, had = kept.get(n); if (had) return had
  const a = -len * 0.72, b = len * 0.28, g = across ? c.createLinearGradient(a, 0, b, 0) : c.createLinearGradient(0, a, 0, b)
  for (let i = 0; i <= 10; i++) { const t = i / 10, v = t < 0.72 ? ease(t / 0.72) ** 1.6 : ease((1 - t) / 0.28); g.addColorStop(t, `rgba(${rgb},${(v * top).toFixed(3)})`) }
  kept.set(n, g); return g
}
/** From clear to shade. */
function dusk(c: CanvasRenderingContext2D, len: number) {
  if (keptFor !== c) { kept.clear(); keptFor = c }
  len = Math.round(len); const n = 'd' + len, had = kept.get(n); if (had) return had
  const g = c.createLinearGradient(0, 0, 0, len); for (let i = 0; i <= 5; i++) g.addColorStop(i / 5, `rgba(18,20,28,${(DIM * ease(i / 5)).toFixed(3)})`)
  kept.set(n, g); return g
}

function scanning(c: CanvasRenderingContext2D, w: View, now: number): boolean {
  if (!scanFrom) return false
  const gone = scanTo ? clamp((now - scanTo) / 420) : 0
  if (gone >= 1) { scanFrom = 0; front = null; found = []; names.clear(); still = null; groups = []; return false }
  const k = ease((now - scanFrom) / 320) * (1 - ease(gone)), slow = calm.matches, p = scanTo ? Math.max(front!.v, front!.at(now)) : front!.at(now)
  const soft = Math.min(140, Math.max(40, w.h * 0.14)), y0 = w.y + (w.h + soft) * p - soft // where the part that has been read ends
  const o = w.at({ x: 0, y: 0 })
  c.save(); c.beginPath(); c.rect(w.x, w.y, w.w, w.h); c.clip()
  // What is still to be read sits in a light shade.
  c.globalAlpha = k; c.fillStyle = dusk(c, soft); c.translate(0, y0); c.fillRect(w.x, 0, w.w, w.y + w.h - y0); c.translate(0, -y0)

  // The light sets off from there, over everything that is left.
  const t = ((now - scanFrom) % PASS) / PASS, len = Math.min(320, Math.max(110, w.h * 0.34)), a = Math.max(w.y - len * 0.6, y0 - len * 0.4), b = w.y + w.h, go = a + (b + len * 0.3 - a) * (0.5 - Math.cos(Math.PI * t) / 2), fade = clamp(t / 0.12) * clamp((1 - t) / 0.1)
  // Lines come out of the shade as the light passes over them.
  if (found.length) {
    const read = y0 + soft * 0.5; let last = groups[groups.length - 1]
    for (const f of found) {
      if (f.lit) continue; const y = o.y + f.y * w.s; if (!slow && !scanTo && y >= read && (y >= go + len * 0.1 || y <= go - len)) continue
      f.lit = true; if (!last || now - last.lit > 50) groups.push(last = { shape: new Path2D(), lit: now }) // a few at a time share one shape
      const h = tall(f.q); round(last.shape, f.q, h * 0.04, h * 0.22)
    }
    while (groups.length && now - groups[0].lit > LIT) (still ??= new Path2D()).addPath(groups.shift()!.shape)
    c.save(); c.translate(o.x, o.y); c.scale(w.s, w.s)
    const show = (s: Path2D, v: number) => { c.globalCompositeOperation = 'destination-out'; c.globalAlpha = v * k; c.fillStyle = '#000'; c.fill(s); c.globalCompositeOperation = 'source-over'; c.globalAlpha = v * k * 0.1; c.fillStyle = '#fff'; c.fill(s) }
    if (still) show(still, 0.92); for (const g of groups) show(g.shape, 0.92 * out3((now - g.lit) / LIT))
    c.restore()
  }
  if (!slow) {
    c.translate(0, go); c.globalAlpha = k * fade
    c.globalCompositeOperation = 'destination-out'; c.fillStyle = hill(c, '0,0,0', 0.95, len, false); c.fillRect(w.x, -len * 0.72, w.w, len)
    c.globalCompositeOperation = 'source-over'; c.fillStyle = hill(c, '255,255,255', 0.2, len, false); c.fillRect(w.x, -len * 0.72, w.w, len)
  }
  c.restore(); return true
}

/** Moves the pen to the box, so that drawing runs along the words. */
function along(c: CanvasRenderingContext2D, w: View, q: Quad) {
  const a = w.at(q[0]), b = w.at(q[1]), d = w.at(q[3]), L = Math.hypot(b.x - a.x, b.y - a.y), H = Math.hypot(d.x - a.x, d.y - a.y), pad = Math.min(6, 2 + H * 0.08)
  c.translate(a.x, a.y); c.rotate(Math.atan2(b.y - a.y, b.x - a.x)); c.translate(-pad, -pad * 0.6); return { L: L + 2 * pad, H: H + pad * 1.2, r: Math.min(8, (H + pad) * 0.22) }
}
const LIGHT = [['0,0,0', 1], ['255,255,255', 0.26]] as const
function sweep(c: CanvasRenderingContext2D, L: number, H: number, r: number, t: number) {
  const len = Math.min(L * 0.9, Math.max(H * 2.2, 60)), x = -len * 0.3 + (L + len * 1.05) * t
  // It lifts the tint off the paper and adds a little of its own, so it shows on white and on black.
  c.save(); c.translate(x, 0); c.beginPath(); c.roundRect(-x, 0, L, H, r)
  for (const [rgb, v] of LIGHT) { c.globalCompositeOperation = v === 1 ? 'destination-out' : 'source-over'; c.fillStyle = hill(c, rgb, v, len, true); c.fill() }
  c.restore()
}
/** A tint over the words while they are being worked on, light passing through, and a line below that fills. */
function working(c: CanvasRenderingContext2D, w: View, j: Work, now: number): boolean {
  const gone = j.to ? clamp((now - j.to) / 180) : 0; if (gone >= 1) return false
  const k = (0.45 + 0.55 * clamp((now - j.from) / 140)) * (1 - gone); c.save()
  const { L, H, r } = along(c, w, j.q)
  c.globalAlpha = TINT * k; c.fillStyle = accent; c.beginPath(); c.roundRect(0, 0, L, H, r); c.fill(); c.globalAlpha = k
  if (!calm.matches) { const len = Math.max(WORD, Math.min(1900, L * 3)), t = ((now - j.from) % len) / len; sweep(c, L, H, r, ease(t)) }
  if (j.g) line(c, L, H, j.g.at(now), k)
  c.restore(); return true
}
function line(c: CanvasRenderingContext2D, L: number, H: number, v: number, k: number) {
  // It sits on the lower edge of the tint and stays inside it, so it never reaches the words below, however tight the lines are.
  const d = clamp(H * 0.075, 1.5, 3), W = Math.max(L - d * 2, 24), x = (L - W) / 2, y = H - d, e = d * 0.25, cap = (x: number, y: number, w: number, h: number) => { c.beginPath(); c.roundRect(x, y, w, h, h / 2); c.fill() }
  c.globalAlpha = k * 0.5; c.fillStyle = '#fff'; cap(x - e, y - e, W + e * 2, d + e * 2)
  c.globalAlpha = k * 0.18; c.fillStyle = accent; cap(x, y, W, d); c.globalAlpha = k; cap(x, y, Math.max(d, W * v), d)
}
const SETTLE = 360
function settling(c: CanvasRenderingContext2D, w: View, now: number): boolean {
  if (!fresh) return false
  const t = (now - fresh.from) / SETTLE; if (t >= 1) { fresh = null; return false }
  const k = 1 - ease((t - 0.25) / 0.75); c.save(); const { L, H, r } = along(c, w, fresh.q)
  c.globalAlpha = TINT * k; c.fillStyle = accent; c.beginPath(); c.roundRect(0, 0, L, H, r); c.fill()
  if (!calm.matches) { c.globalAlpha = k; sweep(c, L, H, r, out3(t)) }
  line(c, L, H, fresh.v + (1 - fresh.v) * out3(t / 0.35), 1 - ease((t - 0.35) / 0.65)); c.restore(); return true
}

export const fx = {
  /** The whole picture is being looked at. */
  scan(on: boolean) {
    const now = clock()
    if (on) { if (scanFrom && !scanTo) return; scanFrom = now; scanTo = 0; front = new Glide(now); found = []; names = new Set(); still = null; groups = [] }
    else if (scanFrom && !scanTo) { scanTo = now; front!.to(1, now) }
  },
  /** Lines that were found so far. The whole list or only the new ones, either is fine. */
  boxes(q: Quad[]) { for (const b of q) { const n = `${b[0].x | 0},${b[0].y | 0},${b[2].x | 0},${b[2].y | 0}`; if (names.has(n)) continue; names.add(n); found.push({ q: b, y: (b[0].y + b[2].y) / 2, lit: false }) } },
  /** How much of the picture has been read, 0 to 1. */
  progress(part: number) { if (!scanTo) front?.to(part, clock()) },
  /** This word is being matched. Null when that ended without anything to show. */
  match(q: Quad | null, part?: number) {
    const now = clock(); if (!q) { if (word && !word.to) word.to = now; return }
    if (word && !word.to && (word.q === q || Math.hypot(word.q[0].x - q[0].x, word.q[0].y - q[0].y) < 1)) word.q = q
    else { word = { q, from: now, to: 0, g: new Glide(now, 0.04) }; fresh = null }
    if (part !== undefined) word.g!.to(part, now)
  },
  /** New words have landed here. */
  reveal(q: Quad) { fresh = { q, from: clock(), v: word?.g?.v ?? 1 }; word = null; area = null },
  /** Something here is being taken away or cleaned up. */
  busy(q: Quad | null) { const now = clock(); if (!q) { if (area && !area.to) area.to = now } else if (area && !area.to) area.q = q; else area = { q, from: now, to: 0, g: null } },
  /** Draws whatever is going on. Call it before anything else is drawn on that canvas. True while there is more to come. */
  draw(c: CanvasRenderingContext2D, view: View, now: number): boolean {
    if (!scanFrom && !word && !area && !fresh) return false
    accent ||= getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#0a7aff'
    now = Math.max(now, clock() - 40) // a frame's own time can be a little old
    const a = scanning(c, view, now); if (word && !working(c, view, word, now)) word = null; if (area && !working(c, view, area, now)) area = null
    return settling(c, view, now) || a || !!word || !!area
  },
}
