import type { Align, Face, FitResult, Overrides, Patch, Quad, RGB, Style } from './types'
import { surface } from './surface'
import { type Layout, advance, coverage, hasGlyphs, layout, lifted, soften, unitX } from './raster'
import { dilate, grain, harmonicFill, patchFill } from './inpaint'
import { type Fx, type Layers, type Region, alike, halt, fit, layers, quadMask, complete, dress } from './fit'
import type { FontBook } from './fonts'
import { isolate, type Alone, type Rule } from './isolate'
import { peel, type Peel } from './peel'
import { isPhoto, light } from './photo'
import { USUAL } from './seek'
import { Shot, stain } from './camera'
import { board, over, strip } from './board'

export interface Page { w: number; h: number; data: Uint8ClampedArray; jpegQ: number }
/** `grow` is how far the right end moved compared to the old text. */
export type Drawn = Patch & { box: Quad; carets: number[]; grow: number }
export interface Rect { x: number; y: number; w: number; h: number }

export const clampRect = (r: Rect, p: Page): Rect => { const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y)); return { x, y, w: Math.max(1, Math.min(p.w, Math.ceil(r.x + r.w)) - x), h: Math.max(1, Math.min(p.h, Math.ceil(r.y + r.h)) - y) } }
export function crop3(p: Page, r: Rect) {
  const o = new Float32Array(r.w * r.h * 3)
  for (let y = 0, k = 0; y < r.h; y++) for (let x = 0, i = ((r.y + y) * p.w + r.x) * 4; x < r.w; x++, i += 4, k += 3) { o[k] = p.data[i]; o[k + 1] = p.data[i + 1]; o[k + 2] = p.data[i + 2] }
  return o
}
const fxOf = (s: Style): Fx => ({ grad: !!s.fill2, outline: s.outline?.w ?? 0, sharp: s.outline?.sharp, shadow: s.shadow ? { dx: s.shadow.dx, dy: s.shadow.dy, blur: s.shadow.blur } : null, lcd: s.lcd, native: s.native ? `rgb(${s.fill.map(v => Math.round(v)).join(',')})` : undefined })
const lay = (s: Style, t: string) => layout(s.face, t, s.native ? s.geom.size : undefined)
const move = (s: Style, dx: number, dy: number): Style => ({ ...s, geom: { ...s.geom, x: s.geom.x + dx, y: s.geom.y + dy } })

/** Paints layers over a float picture. `at` limits the pixels touched. */
function paint(out: Float32Array, y: Layers, s: Style, at?: (i: number) => boolean) {
  const F = y.L[0], O = s.outline ? y.L[1][0] : null, S = s.shadow ? y.L[s.outline ? 2 : 1][0] : null, n = F[0].length
  for (let i = 0; i < n; i++) {
    const o = O ? O[i] : 0, sh = S ? S[i] : 0
    if (F[0][i] < 0.002 && o < 0.002 && sh < 0.002 && (F.length === 1 || (F[1][i] < 0.002 && F[2][i] < 0.002))) continue
    if (at && !at(i)) continue
    const t = y.grad ? (y.grad[i] + 1) / 2 : 0
    for (let c = 0; c < 3; c++) {
      const f = F[F.length > 1 ? c : 0][i], col = s.fill2 ? Math.max(0, Math.min(255, s.fill[c] + (s.fill2[c] - s.fill[c]) * t)) : s.fill[c]
      out[i * 3 + c] = out[i * 3 + c] * (1 - f - o - sh) + f * col + o * (s.outline?.color[c] ?? 0) + sh * (s.shadow?.color[c] ?? 0)
    }
  }
}

/** The look of a fitted run in page coordinates, so it can be reused somewhere else. */
export const pageStyle = (s: Session): Style => { const g = s.main.style.geom, r = s.origin(); return { ...s.main.style, geom: { ...g, x: g.x + r.x, y: g.y + r.y, ...(g.bend || g.taper ? { bend: 0, taper: 0 } : {}) } } }

let nseed = 3
const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) { nseed = (nseed * 1664525 + 1013904223) >>> 0; s += nseed / 4294967296 } return (s - 3) * 1.414 }
function addGrain(B: Float32Array, m: Uint8Array, amount: number) {
  if (amount < 0.7) return
  for (let i = 0; i < m.length; i++) if (m[i]) { const g = gauss() * amount; for (let c = 0; c < 3; c++) B[i * 3 + c] += g * 0.8 + gauss() * amount * 0.5 }
}

export class Session {
  private rect!: Rect
  private region!: Region
  private I!: Float32Array
  private alone!: Alone
  private lifted: Peel | null = null // set when the words sit on a busy picture
  private B!: Float32Array
  private erase!: Uint8Array // every pixel that belongs to the old text
  private cuts!: number[] // boundaries between letters, along the baseline
  private touch!: boolean[] // letters whose edges run into a neighbour
  private fits = new Map<string, FitResult>()
  /** PDFs often carry only the letters they use. When a new one is needed, find the closest complete font. */
  private spareP: Promise<FitResult | null> | null = null
  private rest: Face[] = []
  private spare() {
    return this.spareP ??= (async () => {
      try { return await complete(this.region, this.text, this.main.style, this.book, this.rest) } catch { return null }
    })()
  }
  main!: FitResult
  /** The inner edge of the sign or label the words stand on, when all of it was seen. */
  room: Quad | null = null
  private shot: Shot | null = null // set when this is a photo of a page

  constructor(private page: Page, readonly quad: Quad, readonly text: string, private book: FontBook) {}

  async open(prefer: Face[], tick?: (t: string) => Promise<void> | void, report?: (part: number, stage: string) => void) {
    if (!isPhoto(this.page, this.quad)) return this.plain(prefer, tick, report)
    try { return await this.photo(prefer, tick, report) } finally { halt.at = Infinity }
  }
  private async photo(prefer: Face[], tick?: (t: string) => Promise<void> | void, report?: (part: number, stage: string) => void) {
      const b = board(this.page, this.quad); let far = 0; const tell = report && ((p: number, s: string) => report(far = Math.max(far, p), s))
      const end = performance.now() + halt.total, left = (part = 1) => { const ms = Math.max(600, (end - performance.now()) * part); halt.at = performance.now() + ms; return ms }, spent = () => end - performance.now() < 500, room = (r: Rect): Quad => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }]
      let weak: Shot | null = null, some: Shot | null = null // the first is not a sure thing, the second only better than nothing
      const x = over(this.page, this.quad); if (x) { const s = new Shot(x.page, x.q, this.text, this.book, x.r, { page: this.page, edge: x.edge, frame: x.frame }); let ok = false; try { ok = await s.open(prefer.filter(f => !f.map), tick, tell, left(0.65)) } catch (e) { if ((e as Error).message !== 'unreadable') throw e } if (ok && s.main.match > 0.6) { this.shot = s; this.room = room(x.edge); return this.main = s.main } if (ok) some = s }
      for (const on of b ? [b, null] : [null]) { if (some && spent()) break; const s = new Shot(this.page, on?.q ?? this.quad, this.text, this.book, on?.r); let ok = false; try { ok = await s.open(prefer.filter(f => !f.map), tick, tell, left(on ? 0.65 : 1)) } catch (e) { if ((e as Error).message !== 'unreadable') throw e } if (ok && !on && s.main.match < 0.4) { weak = s; continue } if (ok && (!on || s.raw > 0.3)) { this.shot = s; if (on?.sure) this.room = room(on.r); return this.main = s.main } if (ok) some = s }
      // White letters on a leaning coloured strip: what is around the strip is in the way.
      const z = (weak || some) && spent() ? null : strip(this.page, this.quad); if (z) { const s = new Shot(z.page, this.quad, this.text, this.book, null, { page: this.page, out: z.out }); let ok = false; try { ok = await s.open(prefer.filter(f => !f.map), tick, tell, left()) } catch (e) { if ((e as Error).message !== 'unreadable') throw e } if (ok && s.main.match > 0.45) { this.shot = s; return this.main = s.main } }
      if (weak) { // not sure of it: see if the way screenshots are matched does better
        const w: Shot = weak; let m: FitResult | null = null; if (!spent()) try { m = await this.plain(prefer, tick, tell, left()) } catch (e) { if ((e as Error).message !== 'unreadable') throw e }
        if (m && m.match > w.main.match + 0.1) return m; this.shot = w; return this.main = w.main
      }
      if (some && spent()) { this.shot = some; return this.main = (some as Shot).main }
      return this.plain(prefer, tick, tell, left())
  }

  private async plain(prefer: Face[], tick?: (t: string) => Promise<void> | void, report?: (part: number, stage: string) => void, most?: number) {
    const q = this.quad, xs = q.map(p => p.x), ys = q.map(p => p.y)
    const H = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y), pad = Math.max(14, H * 1.1)
    this.rect = clampRect({ x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad }, this.page)
    const { rect } = this
    this.I = crop3(this.page, rect)
    const lq = q.map(p => ({ x: p.x - rect.x, y: p.y - rect.y })) as Quad
    this.rest = prefer.filter(f => !f.map)
    this.alone = isolate(this.I, rect.w, rect.h, lq)
    const until = most && performance.now() + most * 0.8 // a photo never takes for ever
    const flat = !!this.alone.back, plain = () => fit(this.alone.J, rect.w, rect.h, lq, this.text, this.book, { prefer, tick, report, until, back: this.alone.back })
    let base = flat ? await plain() : null
    if (base && (base.res.match > 0.8 || this.alone.rules.length)) return this.settle(base.res, base.region, base.ink, lq)
    // Nothing flat behind the words, or an outline around them: lift them off the picture first, and match them as if they were on plain paper.
    const found = this.alone.rules.length ? null : peel(this.I, rect.w, rect.h, lq), up = found && (!this.alone.calm || (found.rim && found.s > 1.3)) ? found : null
    if (up && !(base && !up.rim && base.res.match > 0.72)) {
      const a = await fit(up.J, rect.w, rect.h, up.quad, this.text, this.book, { prefer, tick, report, until, back: up.back })
      if (a.res.match > (base ? base.res.match + 0.12 : 0.25)) {
        const { res, region } = a, wide = dilate(up.near, rect.w, rect.h, 2)
        this.lifted = up; this.alone = { J: this.I, back: null, alien: new Uint8Array(rect.w * rect.h), rules: [], calm: false }
        const real: Region = { ...region, I: this.I, B: patchFill(this.I, dilate(up.near, rect.w, rect.h, 1), rect.w, rect.h), textured: true, roi: region.roi.filter(i => wide[i]) }
        return this.settle({ ...res, style: (await dress(real, this.text, res.style, up.rim)).style, textured: true }, real, up.core, lq)
      }
    }
    base ??= await plain()
    return this.settle(base.res, base.region, base.ink, lq)
  }
  private settle(res: FitResult, region: Region, ink: Uint8Array, lq: Quad) {
    this.region = region; this.main = res; this.fits.set('', res); this.fits.set(res.style.face.key, res)
    this.separate(ink, lq)
    return res
  }

  /** Works out which pixels are old text, what is behind them, and where one letter ends and the next begins. */
  private separate(ink: Uint8Array, lq: Quad) {
    const { w, h } = this.rect, s = this.main.style, g = s.geom, l = lay(s, this.text), R = this.region
    const y = layers(s.face, l, g, fxOf(s), w, h), model = new Uint8Array(w * h)
    for (let i = 0; i < model.length; i++) { let v = 0; for (const L of y.L) for (const a of L) if (a[i] > v) v = a[i]; if (v > 0.012) model[i] = 1 }
    const reach = this.main.match > 0.9 ? Math.max(1, Math.round(R.height * 0.05)) : Math.round(R.height * 0.2) + 2
    const close = dilate(model, w, h, reach), inQ = quadMask(lq, w, h, R.height * 0.12, R.height * 0.12)
    const m = model.slice(); for (let i = 0; i < m.length; i++) if (ink[i] && (close[i] || this.main.match < 0.75) && inQ[i]) m[i] = 1
    const jpg = this.page.jpegQ > 0
    this.erase = dilate(m, w, h, jpg ? 3 : R.textured ? 2 : 1)
    if (this.lifted) { // only letters and outline, never the scenery
      const near = this.lifted.near, room = dilate(near, w, h, 2); this.erase = dilate(near, w, h, jpg ? 2 : 1); for (let i = 0; i < m.length; i++) if (model[i] && room[i]) this.erase[i] = 1
    }
    const { J, alien, rules } = this.alone
    for (const u of rules) for (let i = 0; i < m.length; i++) if (u.mask[i]) this.erase[i] = 1
    for (let i = 0; i < m.length; i++) if (alien[i]) this.erase[i] = 0
    this.B = R.textured ? patchFill(this.I, this.erase, w, h) : harmonicFill(J, this.erase, w, h)
    const gr = grain(J, dilate(this.erase, w, h, 2), w, h)
    if (!R.textured) addGrain(this.B, this.erase, jpg ? 0 : Math.min(gr.mid, 8))
    // Letter boundaries: start from the font's own spacing, then slide to the emptiest column nearby.
    const co = Math.cos(g.angle), si = Math.sin(g.angle), n = l.units.length, amt = (u: number) => {
      let t = 0; for (let v = l.t / l.em * g.size; v <= l.b / l.em * g.size; v += 1) { const uu = u - v * this.lean(), x = Math.floor(g.x + uu * co - v * si), yy = Math.floor(g.y + uu * si + v * co); if (x < 0 || yy < 0 || x >= w || yy >= h) continue; const p = (yy * w + x) * 3; t += Math.abs(this.alone.J[p] - this.B[p]) + Math.abs(this.alone.J[p + 1] - this.B[p + 1]) + Math.abs(this.alone.J[p + 2] - this.B[p + 2]) } return t
    }
    this.cuts = [-1e9]; this.touch = new Array(n).fill(false)
    const peak = 3 * Math.hypot(...s.fill.map((v, c) => v - this.B[(Math.min(h - 1, Math.max(0, Math.round(g.y))) * w + Math.min(w - 1, Math.max(0, Math.round(g.x)))) * 3 + c]))
    for (let i = 1; i < n; i++) {
      const u = unitX(l, g, i), r = g.size * 0.12; let b = u, bv = 1e18
      for (let d = -r; d <= r; d += 0.5) { const v = amt(u + d) + Math.abs(d) * 0.5; if (v < bv) { bv = v; b = u + d } }
      this.cuts.push(b); if (bv > peak * 0.25) this.touch[i - 1] = this.touch[i] = true
    }
    this.cuts.push(1e9)
  }

  origin() { return this.shot ? this.shot.origin() : { x: this.rect.x, y: this.rect.y } }

  /** Slant used when cutting between letters. */
  private lean() { const s = this.main.style; return s.geom.skew + (s.face.italic ? 0.2 : 0) }

  /** The search on a screenshot stops as soon as it is certain, so only a few fonts were judged by then. Tries the usual ones too, for the list. The match itself stays as it is. */
  async widen(ms = 180) {
    const m = this.main, f0 = m.style.face, have = new Set([f0, ...m.alternatives.map(a => a.face)].map(f => f.family)); if (this.shot || have.size >= 8 || !this.region || this.text.length > 200) return
    try {
      const all = [...this.book.faces.values()], best = (label: string) => all.filter(f => f.label === label && f.italic === f0.italic && f.src !== 'pdf').sort((a, b) => Math.abs(a.weight - f0.weight) - Math.abs(b.weight - f0.weight))[0]
      const fs = [...this.book.twins(f0), ...USUAL.map(best)].filter((f, i, a) => f && !have.has(f.family) && a.indexOf(f) === i).slice(0, 16); await Promise.all(fs.map(f => this.book.ensure(f).catch(() => {})))
      const more = await alike(this.region, this.text, m.style, fxOf(m.style), fs.filter(f => hasGlyphs(f, this.text)), ms)
      m.alternatives = [...m.alternatives, ...more.map(a => ({ ...a, match: Math.min(a.match, m.match * 0.995) }))].sort((a, b) => b.match - a.match)
    } catch { /* the short list will do */ }
  }

  /** The closest fonts, best first, all judged the same way. */
  async ranked(): Promise<{ face: Face; match: number }[]> { return this.shot ? this.shot.ranked() : this.main.alternatives }
  async refit(face: Face): Promise<FitResult> {
    if (this.shot) return this.shot.refit(face)
    const hit = this.fits.get(face.key); if (hit) return hit
    await this.book.ensure(face)
    const { rect } = this, lq = this.quad.map(p => ({ x: p.x - rect.x, y: p.y - rect.y })) as Quad
    const { res } = await fit(this.lifted?.J ?? this.alone.J, rect.w, rect.h, this.lifted?.quad ?? lq, this.text, this.book, { only: face, back: this.lifted?.back ?? this.alone.back })
    if (this.lifted) res.style = { ...res.style, outline: this.main.style.outline, shadow: this.main.style.shadow }
    // Colours measured with the right font are better than those from a wrong one.
    res.style = { ...res.style, fill: this.main.style.fill, fill2: this.main.style.fill2 }
    res.alternatives = [{ face, match: res.match }, ...this.main.alternatives.filter(a => a.face !== face)]
    this.fits.set(face.key, res); return res
  }

  /** Changes nothing: true when the text and look are untouched. */
  same(text: string, o: Overrides) { return text === this.text && !this.restyled(o) && !o.dx && !o.dy }
  private restyled(o: Overrides) { return !!(o.faceKey || o.fill || (o.sizeMul && o.sizeMul !== 1) || o.trackAdd || o.blurAdd || o.redraw) }

  /** Draws the new text in place of the old and returns only the pixels that changed. */
  async render(text: string, o: Overrides = {}, on: { page?: Page; add?: boolean } = {}): Promise<Drawn> {
    if (this.shot) return this.shot.render(text, o, on)
    const page = on.page ?? this.page
    let res = (o.faceKey && this.fits.get(o.faceKey)) || this.main
    let restyled = this.restyled(o)
    if (res.style.face.map && !hasGlyphs(res.style.face, text)) res = await this.spare() ?? res
    const base = res.style, l0 = lay(base, this.text)
    let s: Style = { ...base, geom: { ...base.geom } }
    if (o.fill) { s.fill = o.fill; s.fill2 = null }
    if (o.sizeMul && o.sizeMul !== 1) {
      const k = o.sizeMul; s.geom.size *= k; s.geom.track *= k; s.geom.gap *= k; s.native = false
      if (s.outline) s.outline = { ...s.outline, w: s.outline.w * k }
      if (s.shadow) s.shadow = { ...s.shadow, dx: s.shadow.dx * k, dy: s.shadow.dy * k, blur: s.shadow.blur * k }
    }
    if (o.trackAdd) s.geom.track += o.trackAdd * s.geom.size
    if (o.blurAdd) { s.geom.sigma = Math.max(0, s.geom.sigma + o.blurAdd); s.native = false }
    let l1 = lay(s, text)
    const a0 = advance(l0, base.geom); let a1 = advance(l1, s.geom)
    if (o.fitWidth && a1 > a0 && a1 > 0) { const k = a0 / a1; s.native = false; l1 = lay(s, text); s.geom.sx *= k; s.geom.track *= k; s.geom.gap *= k; a1 = advance(l1, s.geom); restyled = true }
    const al: Align = o.align ?? 'left', shift = al === 'left' ? 0 : al === 'right' ? a0 - a1 : (a0 - a1) / 2
    const co = Math.cos(s.geom.angle), si = Math.sin(s.geom.angle)
    s = move(s, shift * co + (o.dx ?? 0), shift * si + (o.dy ?? 0))

    // Letters that did not change and did not move keep their real pixels.
    const n0 = l0.units.length, n1 = l1.units.length, alike = (i: number, j: number) => l0.units[i] === l1.units[j] && l0.join[i] === l1.join[j], kept0 = new Set<number>(), kept1 = new Set<number>()
    if (!restyled && !o.dx && !o.dy) {
      const x0 = (i: number) => unitX(l0, base.geom, i), x1 = (i: number) => unitX(l1, s.geom, i) + shift
      for (let i = 0; i < Math.min(n0, n1) && alike(i, i) && Math.abs(x0(i) - x1(i)) < 0.12; i++) { kept0.add(i); kept1.add(i) }
      for (let i = 1; i <= Math.min(n0, n1); i++) { const p = n0 - i, q = n1 - i; if (kept0.has(p) || kept1.has(q) || !alike(p, q) || Math.abs(x0(p) - x1(q)) >= 0.12) break; kept0.add(p); kept1.add(q) }
    }

    // Output area: the old text plus wherever the new text reaches.
    const g = s.geom, m = Math.ceil(g.sigma * 3 + (s.outline?.w ?? 0) + (s.shadow ? Math.abs(s.shadow.dx) + Math.abs(s.shadow.dy) + s.shadow.blur * 3 : 0) + 3)
    const k = g.size / l1.em, u0 = Math.min(0, l1.l * k * g.sx) - m - g.size * 0.25, u1 = Math.max(a1, l1.r * k * g.sx + g.track * n1 + g.gap * 4) + m + g.size * 0.25
    const f = g.size * 1.35 + m, cs = [[u0, -f], [u1, -f], [u1, f * 0.6], [u0, f * 0.6]].map(([u, v]) => ({ x: this.rect.x + g.x + u * co - v * si, y: this.rect.y + g.y + u * si + v * co }))
    const X0 = Math.min(this.rect.x, ...(n1 ? cs.map(c => c.x) : [])), Y0 = Math.min(this.rect.y, ...(n1 ? cs.map(c => c.y) : [])), X1 = Math.max(this.rect.x + this.rect.w, ...(n1 ? cs.map(c => c.x) : [])), Y1 = Math.max(this.rect.y + this.rect.h, ...(n1 ? cs.map(c => c.y) : []))
    const grid = this.page.jpegQ > 0 ? 16 : 1
    const r = clampRect({ x: Math.floor(X0 / grid) * grid, y: Math.floor(Y0 / grid) * grid, w: 0, h: 0 }, page)
    r.w = Math.min(page.w, Math.ceil(X1 / grid) * grid) - r.x; r.h = Math.min(page.h, Math.ceil(Y1 / grid) * grid) - r.y
    const before = crop3(page, r), out = before.slice(), ox = this.rect.x - r.x, oy = this.rect.y - r.y
    const hole = new Uint8Array(r.w * r.h)
    const lean = this.lean(), bg = this.main.style.geom, bco = Math.cos(bg.angle), bsi = Math.sin(bg.angle), W = this.rect.w, H = this.rect.h
    const owner = (x: number, y: number) => { const dx = x + 0.5 - bg.x, dy = y + 0.5 - bg.y, v = -dx * bsi + dy * bco, u = dx * bco + dy * bsi + v * lean; let i = 0; while (i < n0 - 1 && u >= this.cuts[i + 1]) i++; return i }
    let gone: Float32Array | null = null
    if (kept0.size && kept0.size < n0) { gone = lifted(soften(coverage(this.main.style.face, lay(this.main.style, this.text), bg, W, H, { only: i => !kept0.has(i), stroke: this.main.style.outline?.w }), 1, bg.sigma), W * H) }
    if (!on.add) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, j = (y + oy) * r.w + x + ox
      if (!this.erase[i]) continue
      if (kept0.size && kept0.has(owner(x, y)) && !(gone && gone[i] > 0.012) && !this.alone.rules.some(u => u.mask[i])) continue
      hole[j] = 1; out[j * 3] = this.B[i * 3]; out[j * 3 + 1] = this.B[i * 3 + 1]; out[j * 3 + 2] = this.B[i * 3 + 2]
    }

    // When the exact font is not around, borrow the real letters that are already in the picture.
    const borrowed = new Map<number, number>()
    if (this.main.match < 0.9 && !this.region.textured && !restyled && !g.angle && res === this.main) for (let i = 0; i < n1; i++) {
      if (kept1.has(i) || l1.units[i] === ' ') continue
      const j = l0.units.findIndex((c, q) => c === l1.units[i] && !this.touch[q]); if (j >= 0) borrowed.set(i, j)
    }
    // Two different fonts in one word look worse than one that is slightly off. Mix only when they are close, or when nothing needs drawing.
    if (this.main.match < 0.72 && Array.from({ length: n1 }, (_, i) => i).some(i => !kept1.has(i) && !borrowed.has(i) && l1.units[i] !== ' ')) borrowed.clear()
    const s2 = move(s, ox, oy)
    // Only moved, not changed: carry the real pixels over.
    const carry = text === this.text && !restyled && !this.region.textured && (!!o.dx || !!o.dy) && res === this.main && al === 'left' && Number.isInteger(o.dx ?? 0) && Number.isInteger(o.dy ?? 0)
    if (carry) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const q = y * W + x, X = x + ox + (o.dx ?? 0), Y = y + oy + (o.dy ?? 0); if (!this.erase[q] || X < 0 || Y < 0 || X >= r.w || Y >= r.h) continue
      const t = (Y * r.w + X) * 3; for (let c = 0; c < 3; c++) out[t + c] += this.I[q * 3 + c] - this.B[q * 3 + c]
    }
    else if (n1) {
      const fx = fxOf(s), ramp = (y: Layers) => { if (y.grad) y.grad = this.rampFrom(l0, s2, r.w, r.h); return y }
      const fresh = (i: number) => !kept1.has(i) && !borrowed.has(i)
      if (kept1.size < n1) {
        const part = ramp(layers(s.face, l1, s2.geom, fx, r.w, r.h, fresh))
        paint(out, part, s2, kept1.size ? i => !hole[i] : undefined)
      }
      if (kept1.size) paint(out, ramp(layers(s.face, l1, s2.geom, fx, r.w, r.h, i => !borrowed.has(i))), s2, i => !!hole[i])
      for (const [i, j] of borrowed) {
        const d = Math.round(unitX(l1, s.geom, i) + shift - unitX(l0, base.geom, j)) + Math.round(o.dx ?? 0), e = Math.round(o.dy ?? 0)
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const q = y * W + x; if (!this.erase[q] || owner(x, y) !== j) continue
          const X = x + ox + d, Y = y + oy + e; if (X < 0 || Y < 0 || X >= r.w || Y >= r.h) continue
          const t = (Y * r.w + X) * 3; for (let c = 0; c < 3; c++) out[t + c] += this.alone.J[q * 3 + c] - this.B[q * 3 + c]
        }
      }
    }
    if (n1 && !carry && !on.add) for (const u of this.alone.rules) this.line(out, r, u, ox, oy, s2, shift, a1, a0, o, lifted(soften(coverage(s.face, l1, s2.geom, r.w, r.h, {}), 1, 0.3), r.w * r.h))
    if (page.jpegQ > 0) await jpegLook(out, before, r.w, r.h, page.jpegQ)
    const carets: number[] = []; for (let i = 0; i < n1; i++) carets.push(unitX(l1, g, i)); carets.push(a1)
    const z = base.geom.size * (o.sizeMul ?? 1), top = -Math.max(-l0.t / l0.em, 0.72) * z, bot = Math.max(l0.b / l0.em, 0.2) * z
    const P = (u: number, v: number) => ({ x: this.rect.x + g.x + u * co - v * si, y: this.rect.y + g.y + u * si + v * co })
    return { ...pack(before, out, r, page), box: [P(0, top), P(a1, top), P(a1, bot), P(0, bot)], carets, grow: shift + a1 - a0 }
  }

  /** Draws an underline or strike-through again, as long as the new words. It opens up around letters that hang through it, if it did before. */
  private line(out: Float32Array, r: Rect, u: Rule, ox: number, oy: number, s: Style, shift: number, a1: number, a0: number, o: Overrides, ink: Float32Array) {
    // The line starts and ends as far from the words as it used to.
    const q = this.quad.map(p => p.x - this.rect.x), left = Math.max(0, Math.round((q[0] + q[3]) / 2)) - u.before, right = Math.round((q[1] + q[2]) / 2) + u.after
    const x0 = left + ox + shift + (o.dx ?? 0), x1 = x0 + (right - left) + a1 - a0, color = o.fill ?? u.color, dy = Math.round(o.dy ?? 0)
    const gapped = new Uint8Array(r.w)
    if (u.skip && u.rows.length) { const y0 = u.rows[0].y + oy + dy, y1 = u.rows[u.rows.length - 1].y + oy + dy, pad = Math.max(1, Math.round(s.geom.size * 0.07)); for (let x = 0; x < r.w; x++) { let v = 0; for (let y = Math.max(0, y0 - 1); y <= Math.min(r.h - 1, y1 + 1); y++) v = Math.max(v, ink[y * r.w + x]); if (v > 0.25) for (let d = -pad; d <= pad; d++) if (x + d >= 0 && x + d < r.w) gapped[x + d] = 1 } }
    for (const { y, a } of u.rows) { const Y = y + oy + dy; if (Y < 0 || Y >= r.h) continue; for (let x = Math.max(0, Math.floor(x0)); x < Math.min(r.w, Math.ceil(x1)); x++) {
      if (gapped[x]) continue
      const f = a * Math.max(0, Math.min(1, x + 1 - x0, x1 - x)), t = (Y * r.w + x) * 3; for (let c = 0; c < 3; c++) out[t + c] = out[t + c] * (1 - f) + color[c] * f
    } }
  }

  /** Keeps gradients anchored to the height of the original letters. */
  private rampFrom(l0: Layout, s: Style, w: number, h: number) { return rampOf(l0, s, w, h) }
}

function rampOf(l: Layout, s: Style, w: number, h: number) {
  const g = s.geom, top = l.t / l.em * g.size, bot = l.b / l.em * g.size, co = Math.cos(g.angle), si = Math.sin(g.angle), r = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = -(x + 0.5 - g.x) * si + (y + 0.5 - g.y) * co; r[y * w + x] = Math.max(-1.6, Math.min(1.6, (v - top) / Math.max(1, bot - top) * 2 - 1)) }
  return r
}

/** Runs the changed area through the same JPEG compression the picture went through. */
export async function jpegLook(out: Float32Array, before: Float32Array, w: number, h: number, q: number) {
  const c = surface(w, h), x = c.getContext('2d')!, im = x.createImageData(w, h), ch = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) { for (let k = 0; k < 3; k++) { im.data[i * 4 + k] = Math.round(out[i * 3 + k]); if (Math.abs(out[i * 3 + k] - before[i * 3 + k]) > 0.5) ch[i] = 1 } im.data[i * 4 + 3] = 255 }
  x.putImageData(im, 0, 0)
  const bm = await createImageBitmap(await (c.convertToBlob ? c.convertToBlob({ type: 'image/jpeg', quality: q }) : new Promise<Blob>(r => (c as any).toBlob(r, 'image/jpeg', q)))); x.drawImage(bm, 0, 0); bm.close()
  const d = x.getImageData(0, 0, w, h).data, m = dilate(ch, w, h, 3)
  for (let i = 0; i < w * h; i++) if (m[i]) for (let k = 0; k < 3; k++) out[i * 3 + k] = d[i * 4 + k]
}

/** Trims to the pixels that really changed. Everything else in the file stays byte for byte the same. */
export function pack(before: Float32Array, out: Float32Array, r: Rect, page: Page): Patch {
  let x0 = r.w, y0 = r.h, x1 = -1, y1 = -1
  for (let i = 0; i < r.w * r.h; i++) for (let c = 0; c < 3; c++) if (Math.round(out[i * 3 + c]) !== before[i * 3 + c]) { const x = i % r.w, y = (i / r.w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; break }
  if (x1 < 0) return { x: r.x, y: r.y, w: 0, h: 0, data: new Uint8ClampedArray(0) }
  const w = x1 - x0 + 1, h = y1 - y0 + 1, data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((y + y0) * r.w + x + x0) * 3, d = (y * w + x) * 4
    data[d] = Math.round(out[s]); data[d + 1] = Math.round(out[s + 1]); data[d + 2] = Math.round(out[s + 2])
    data[d + 3] = page.data[((y + y0 + r.y) * page.w + x + x0 + r.x) * 4 + 3]
    if (data[d + 3] < 255 && (Math.abs(out[s] - before[s]) + Math.abs(out[s + 1] - before[s + 1]) + Math.abs(out[s + 2] - before[s + 2]) > 6)) data[d + 3] = 255
  }
  return { x: r.x + x0, y: r.y + y0, w, h, data }
}

/** Adds brand new text. (x, y) in the style is the page position of the baseline start. */
export async function renderNew(page: Page, s0: Style, text: string, o: Overrides = {}): Promise<Drawn> {
  const k = o.sizeMul ?? 1, s: Style = { ...s0, geom: { ...s0.geom, size: s0.geom.size * k, track: s0.geom.track * k + (o.trackAdd ?? 0) * s0.geom.size, sigma: Math.max(0, s0.geom.sigma + (o.blurAdd ?? 0)), x: s0.geom.x + (o.dx ?? 0), y: s0.geom.y + (o.dy ?? 0) } }
  if (k !== 1 || o.blurAdd) s.native = false
  if (o.fill) { s.fill = o.fill; s.fill2 = null }
  const l = lay(s, text), g = s.geom, a = advance(l, g), co = Math.cos(g.angle), si = Math.sin(g.angle), back = o.align === 'center' ? a / 2 : o.align === 'right' ? a : 0; g.x -= back * co; g.y -= back * si
  const m = Math.ceil(g.sigma * 3 + g.size * 0.6 + 4), n = l.units.length
  const P = (u: number, v: number) => ({ x: g.x + u * co - v * si, y: g.y + u * si + v * co }), ps = [P(0, -g.size * 1.3), P(a, -g.size * 1.3), P(a, g.size * 0.7), P(0, g.size * 0.7)], X = Math.min(...ps.map(p => p.x)), Y = Math.min(...ps.map(p => p.y))
  const r = clampRect({ x: X - m, y: Y - m, w: Math.max(...ps.map(p => p.x)) - X + 2 * m, h: Math.max(...ps.map(p => p.y)) - Y + 2 * m }, page)
  const before = crop3(page, r), out = before.slice(), s2 = move(s, -r.x, -r.y)
  if (n) { const y = layers(s.face, l, s2.geom, fxOf(s), r.w, r.h); if (y.grad) y.grad = rampOf(l, s2, r.w, r.h); if (s.paper) { const L = light(before, r.w, r.h, g.size, new Uint8Array(r.w * r.h).fill(1)), a = y.L[0][0]; for (let i = 0; i < a.length; i++) if (Math.abs(a[i]) > 0.002) stain(out, i, a[i], L.P, i, s.fill, s.paper, L.ink[i] ? -1 : 0.6) } else paint(out, y, s2) }
  const carets = l.units.map((_, i) => unitX(l, g, i)); carets.push(a)
  const t = g.size * 0.78, b = g.size * 0.22
  return { ...pack(before, out, r, page), box: [P(0, -t), P(a, -t), P(a, b), P(0, b)], carets, grow: 0 }
}

/** Removes whatever is under the mask and rebuilds the background. */
export function heal(page: Page, mask: Uint8Array, mr: Rect): Patch {
  const pad = Math.max(24, Math.round(Math.max(mr.w, mr.h) * 0.6)), r = clampRect({ x: mr.x - pad, y: mr.y - pad, w: mr.w + 2 * pad, h: mr.h + 2 * pad }, page)
  const I = crop3(page, r), m = new Uint8Array(r.w * r.h)
  for (let y = 0; y < mr.h; y++) for (let x = 0; x < mr.w; x++) if (mask[y * mr.w + x]) { const X = x + mr.x - r.x, Y = y + mr.y - r.y; if (X >= 0 && Y >= 0 && X < r.w && Y < r.h) m[Y * r.w + X] = 1 }
  // On a plain background, shadows and letter edges that stick out from under the brush go too.
  const R = Math.round(Math.min(26, Math.max(6, Math.min(mr.w, mr.h) * 0.3))), wide = dilate(m, r.w, r.h, R), plain = harmonicFill(I, wide, r.w, r.h), rim = dilate(wide, r.w, r.h, 3), off = (i: number) => Math.abs(I[i * 3] - plain[i * 3]) + Math.abs(I[i * 3 + 1] - plain[i * 3 + 1]) + Math.abs(I[i * 3 + 2] - plain[i * 3 + 2])
  let edge = 0, odd = 0; for (let i = 0; i < m.length; i++) if (rim[i] && !wide[i]) { edge++; const x = i % r.w, a = x < 4 ? i + 4 : i - 4; if (Math.abs(I[i * 3] - I[a * 3]) + Math.abs(I[i * 3 + 1] - I[a * 3 + 1]) + Math.abs(I[i * 3 + 2] - I[a * 3 + 2]) > 18) odd++ }
  if (edge && odd / edge < 0.02) { const st: number[] = []; for (let i = 0; i < m.length; i++) if (m[i]) st.push(i); while (st.length) { const i = st.pop()!, x = i % r.w; for (const j of [x ? i - 1 : -1, x < r.w - 1 ? i + 1 : -1, i - r.w, i + r.w]) if (j >= 0 && j < m.length && !m[j] && wide[j] && off(j) > 9) { m[j] = 1; st.push(j) } } m.set(dilate(m, r.w, r.h, 1)) }
  const near = dilate(m, r.w, r.h, 4), soft = harmonicFill(I, near, r.w, r.h)
  // Flat surroundings get a clean smooth fill, anything else gets rebuilt from texture.
  let n = 0, rough = 0
  for (let i = 0; i < m.length; i++) if (near[i] && !m[i]) { n++; if (Math.abs(I[i * 3] - soft[i * 3]) + Math.abs(I[i * 3 + 1] - soft[i * 3 + 1]) + Math.abs(I[i * 3 + 2] - soft[i * 3 + 2]) > 14) rough++ }
  let out: Float32Array
  if (n && rough / n < 0.08) { out = harmonicFill(I, m, r.w, r.h); addGrain(out, m, Math.min(8, grain(I, near, r.w, r.h).mid)) }
  else {
    const k = Math.min(1, Math.sqrt(220000 / (r.w * r.h)))
    if (k === 1) out = patchFill(I, m, r.w, r.h)
    else {
      const W = Math.round(r.w * k), H = Math.round(r.h * k), c = shrinkTo(I, m, r.w, r.h, W, H), f = patchFill(c.I, c.m, W, H)
      out = I.slice()
      for (let i = 0; i < m.length; i++) if (m[i]) {
        const fx = Math.min(W - 1.001, Math.max(0, (i % r.w + 0.5) * W / r.w - 0.5)), fy = Math.min(H - 1.001, Math.max(0, (((i / r.w) | 0) + 0.5) * H / r.h - 0.5)), x = fx | 0, y = fy | 0, a = fx - x, b = fy - y
        for (let ch = 0; ch < 3; ch++) out[i * 3 + ch] = (f[(y * W + x) * 3 + ch] * (1 - a) + f[(y * W + x + 1) * 3 + ch] * a) * (1 - b) + (f[((y + 1) * W + x) * 3 + ch] * (1 - a) + f[((y + 1) * W + x + 1) * 3 + ch] * a) * b
      }
      addGrain(out, m, Math.min(6, grain(I, near, r.w, r.h).mid * 0.7))
    }
  }
  return pack(I, out, r, page)
}
function shrinkTo(I: Float32Array, m: Uint8Array, w: number, h: number, W: number, H: number) {
  const o = new Float32Array(W * H * 3), k = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.floor(x * w / W), x1 = Math.max(x0 + 1, Math.floor((x + 1) * w / W)), y0 = Math.floor(y * h / H), y1 = Math.max(y0 + 1, Math.floor((y + 1) * h / H)); let n = 0, a = 0, b = 0, c = 0
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const q = j * w + i; if (m[q]) { k[y * W + x] = 1; continue } n++; a += I[q * 3]; b += I[q * 3 + 1]; c += I[q * 3 + 2] }
    if (n) { o[(y * W + x) * 3] = a / n; o[(y * W + x) * 3 + 1] = b / n; o[(y * W + x) * 3 + 2] = c / n }
  }
  return { I: o, m: k }
}
export type { RGB }
