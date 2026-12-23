import { Slots, core, floats, raw } from './core'
import { surface } from './surface'
import type { Face, Geom } from './types'

const EM = 1000
let cv: OffscreenCanvas | null = null
let cx: OffscreenCanvasRenderingContext2D
const mcx = surface(8, 8).getContext('2d')! // for measuring

const COMPLEX = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/
const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

/** Splits text into the pieces that can be drawn on their own. */
export function units(text: string): string[] {
  if (COMPLEX.test(text)) return text.split(/( )/).filter(s => s !== '')
  return seg ? Array.from(seg.segment(text), s => s.segment) : Array.from(text)
}

export function cssFont(f: Face, px: number) {
  return `${f.italic ? 'italic ' : ''}${f.weight} ${px}px "${f.family}"`
}

/** Swaps letters for the codes an embedded font keeps them under. Joined letters such as fi can have a code of their own. */
function enc(f: Face, s: string) {
  const m = f.map; if (!m) return s
  const a = Array.from(s); let o = ''
  for (let i = 0; i < a.length;) { let n = Math.min(3, a.length - i); while (n > 1 && !(a.slice(i, i + n).join('') in m)) n--; const k = a.slice(i, i + n).join(''); o += m[k] ?? k; i += n }
  return o
}
const ink = (c: string) => c >= '\ue000' && c <= '\uf8ff'
export const hasGlyphs = (f: Face, s: string) => !f.map || Array.from(enc(f, s)).every((c, i, a) => c === ' ' || ink(c) || Object.values(f.map!).includes(a[i]))

const jcache = new Map<string, boolean>()
/** Does this font draw these letters as one joined shape? */
function joins(face: Face, s: string): boolean {
  if (face.map) return s in face.map
  const k = face.key + '\u0000' + s, hit = jcache.get(k); if (hit !== undefined) return hit
  const c = ctx(96, 48), f = cssFont(face, 32) , shot = (split: boolean) => {
    c.clearRect(0, 0, 96, 48); c.fillStyle = '#000'; c.font = f; (c as any).textRendering = 'geometricPrecision'; c.fontKerning = 'normal'
    if (!split) c.fillText(s, 4, 36); else { let pre = ''; for (const u of s) { c.fillText(u, 4 + c.measureText(pre + u).width - c.measureText(u).width, 36); pre += u } }
    return new Uint32Array(c.getImageData(0, 0, 96, 48).data.buffer)
  }
  const a = shot(false), b = shot(true); let d = 0, t = 1
  for (let i = 0; i < a.length; i++) { const p = a[i] >>> 24, q = b[i] >>> 24; d += Math.abs(p - q); t += p }
  const r = d / t > 0.045; jcache.set(k, r); return r
}
const PAIRS = /ff[ijlt]|f[fijltbhk]|t[tif]|T[hi]/

export interface Layout { id: number; em: number; units: string[]; join: number[]; pos: number[]; spaces: number[]; width: number; l: number; r: number; t: number; b: number }
const lcache = new Map<string, Layout>()
let lid = 0

/** Unit positions in em/1000, with kerning, plus the ink box of the whole string. */
export function layout(face: Face, text: string, em = EM): Layout {
  const k = face.key + '\u0000' + text + '\u0000' + em
  const hit = lcache.get(k); if (hit) return hit
  if (lcache.size > 4000) lcache.clear()
  if (face.map) { const o = embedded(face, text, em); lcache.set(k, o); return o }
  mcx.font = cssFont(face, em); (mcx as any).textRendering = em === EM ? 'geometricPrecision' : 'auto'; mcx.fontKerning = 'normal'
  const us = units(text), pos: number[] = [], spaces: number[] = []
  let pre = '', sp = 0
  for (const u of us) {
    // Position of a letter = width of the text up to and including it, minus its own width. Keeps kerning.
    const w = mcx.measureText(enc(face, pre + u)).width - mcx.measureText(enc(face, u)).width
    pos.push(w); spaces.push(sp)
    if (u === ' ') sp++
    pre += u
  }
  // How many letters are drawn as one shape from here. 0 means it was drawn with the letter before.
  const join = us.map(() => 1)
  if (PAIRS.test(text)) for (let i = 0; i < us.length - 1; i++) for (const n of [3, 2]) { const s = us.slice(i, i + n).join(''); if (s.length === n && us.length >= i + n && PAIRS.exec(s)?.[0] === s && joins(face, s)) { join[i] = n; join.fill(0, i + 1, i + n); i += n - 1; break } }
  mcx.font = cssFont(face, em)
  const m = mcx.measureText(enc(face, text))
  const out = { id: ++lid, em, units: us, join, pos, spaces, width: m.width, l: -m.actualBoundingBoxLeft, r: m.actualBoundingBoxRight, t: -m.actualBoundingBoxAscent, b: m.actualBoundingBoxDescent }
  lcache.set(k, out)
  return out
}
/** Fonts inside a PDF carry no kerning or spaces, so both come from what the page itself does. */
function embedded(face: Face, text: string, em: number): Layout {
  mcx.font = cssFont(face, em); (mcx as any).textRendering = em === EM ? 'geometricPrecision' : 'auto'
  const us = units(text), o: Layout = { id: ++lid, em, units: us, join: us.map(() => 1), pos: [], spaces: [], width: 0, l: 1e9, r: -1e9, t: 1e9, b: -1e9 }; let x = 0, sp = 0
  for (let i = 0; i < us.length;) {
    let n = Math.min(3, us.length - i); while (n > 1 && !(us.slice(i, i + n).join('') in face.map!)) n--
    if (us[i] === ' ') { o.pos.push(x); o.spaces.push(sp++); x += (face.space ?? 250) * em / EM; i++; continue }
    if (i && us[i - 1] !== ' ') x += (face.kern?.[Array.from(us[i - 1]).pop()! + Array.from(us[i])[0]] ?? 0) * em / EM
    const m = mcx.measureText(enc(face, us.slice(i, i + n).join('')))
    o.l = Math.min(o.l, x - m.actualBoundingBoxLeft); o.r = Math.max(o.r, x + m.actualBoundingBoxRight); o.t = Math.min(o.t, -m.actualBoundingBoxAscent); o.b = Math.max(o.b, m.actualBoundingBoxDescent)
    for (let j = 0; j < n; j++) { o.pos.push(x + m.width * j / n); o.spaces.push(sp); o.join[i + j] = j ? 0 : n }
    x += m.width; i += n
  }
  o.width = x; if (o.r < o.l) o.l = o.r = o.t = o.b = 0
  return o
}
export const clearLayouts = () => { lcache.clear(); bcache.clear(); jcache.clear(); covs.clear(); softs.clear(); masters.clear(); tinies.clear(); if (core) { core.drop_masters(); core.drop_tiny() } }

/** While on, text is put together from small letters that were drawn ahead of time. Good enough to sort fonts by, and it draws nothing new. */
export const quick = { on: false }
/** The same words with some gaps wider or narrower than the rest. `wide` is per space, in parts of the letter size. */
export function wider(l: Layout, wide?: number[]): Layout {
  if (!wide?.some(v => v)) return l; const k = 'w' + l.id + '\u0000' + wide.join(), hit = lcache.get(k); if (hit) return hit
  const sum = [0]; for (const v of wide) sum.push(sum[sum.length - 1] + v * l.em); const at = (n: number) => sum[Math.min(n, sum.length - 1)], end = at(l.units.filter(u => u === ' ').length)
  const o = { ...l, id: ++lid, pos: l.pos.map((p, i) => p + at(l.spaces[i])), r: l.r + end, width: l.width + end }; lcache.set(k, o); return o
}
/** The same letters, each moved to a place of its own. */
export const spread = (l: Layout, pos: number[], left: number, right: number): Layout => ({ ...l, id: ++lid, pos, l: left, r: right })

/** Where the line is `p` px from its start, which way it runs there, and how much larger the letters are. Photographed lines curve and shrink a little. */
export function along(g: Geom, p: number) {
  const b = g.bend ?? 0, t = g.taper ?? 0, u = p * (1 + t * p / 2), v = b * p * p, co = Math.cos(g.angle), si = Math.sin(g.angle)
  return { x: g.x + u * co - v * si, y: g.y + u * si + v * co, a: g.angle + Math.atan(2 * b * p), k: 1 + t * p }
}
/** Offset along the baseline of unit i, in px. */
export const unitX = (l: Layout, g: Geom, i: number) => l.pos[i] * g.size * g.sx / l.em + g.track * i + g.gap * l.spaces[i]
export function advance(l: Layout, g: Geom) {
  const n = l.units.length
  return l.width * g.size * g.sx / l.em + g.track * Math.max(0, n - 1) + g.gap * (n ? l.spaces[n - 1] + (l.units[n - 1] === ' ' ? 1 : 0) : 0)
}

function ctx(w: number, h: number) {
  if (!cv) { cv = surface(Math.max(64, w), Math.max(64, h)); cx = cv.getContext('2d', { willReadFrequently: true })! }
  else if (cv.width < w || cv.height < h) { cv.width = Math.max(cv.width, w); cv.height = Math.max(cv.height, h) }
  cx.setTransform(1, 0, 0, 1, 0, 0)
  cx.globalCompositeOperation = 'source-over'
  cx.clearRect(0, 0, w, h)
  return cx
}

export interface DrawOpts {
  only?: (i: number) => boolean
  draft?: boolean // while searching: put together from letters drawn earlier
  /** When set, only the outline of this width (px) is added around the letters. */
  stroke?: number
  sharp?: boolean // pointed outline corners
  dx?: number; dy?: number
  ss?: number
  native?: boolean
  color?: string
}

// Chrome only places letters between pixel rows when the text is a little tilted, and it rounds anything
// below 1/1024 away. Tilting each letter around its own origin keeps the line itself perfectly straight.
const TILT = 1.02 / 1024
function draw(c: OffscreenCanvasRenderingContext2D, face: Face, l: Layout, g: Geom, o: DrawOpts, m?: number[]) {
  c.fontKerning = 'normal'
  c.font = cssFont(face, g.size)
  const tight = !g.apart && Math.abs(g.track) < g.size * 0.015 // spaced out text is never joined
  for (let i = 0; i < l.units.length; i++) {
    if (l.units[i] === ' ' || (tight && !l.join[i]) || (o.only && !o.only(i))) continue
    const x = unitX(l, g, i) / g.sx, s = enc(face, tight && l.join[i] > 1 ? l.units.slice(i, i + l.join[i]).join('') : l.units[i])
    if (m && (g.bend || g.taper)) { const S = Math.hypot(m[0], m[1]) / g.sx, q = along(g, x * g.sx), co = Math.cos(q.a), si = Math.sin(q.a), k = S * q.k, ox = m[4] + S * (q.x - g.x), oy = m[5] + S * (q.y - g.y); c.setTransform(co * g.sx * k, si * g.sx * k + TILT, (-si - co * g.skew) * k, (co - si * g.skew) * k, ox, oy) }
    else if (m) c.setTransform(m[0], m[1] + TILT, m[2], m[3], m[4] + m[0] * x, m[5] + m[1] * x)
    if (m && g.fat && g.fat < 0 && !face.map) { thin(c, face, s, g); continue }
    const at = m ? 0 : x; if (o.stroke) c.strokeText(s, at, 0)
    c.fillText(s, at, 0)
    if (g.fat) { c.lineWidth = Math.abs(g.fat) * g.size * 2; c.lineJoin = 'miter'; c.miterLimit = 3; if (g.fat < 0) c.globalCompositeOperation = 'destination-out'; c.strokeText(s, at, 0); c.globalCompositeOperation = 'source-over' }
  }
}

/** Shaves r px off all around by looking at the finished shape, so strokes that overlap, or that the browser made bold itself, stay whole. a, b, c, d say how a circle ends up in the picture. */
function shave(im: ImageData, r: number, a = 1, b = 0, c = 0, d = 1): ImageData {
  const W = im.width, H = im.height, s = new Uint32Array(im.data.buffer), o = new Uint8Array(W * H), A = new Uint8Array(W * H); for (let i = 0; i < A.length; i++) A[i] = s[i] >>> 24
  const at = Array.from({ length: 12 }, (_, i) => { const u = r * Math.cos(i * Math.PI / 6), v = r * Math.sin(i * Math.PI / 6), x = a * u + c * v, y = b * u + d * v, X = Math.floor(x), Y = Math.floor(y), p = x - X, q = y - Y; return { X, Y, k: [(1 - p) * (1 - q), p * (1 - q), (1 - p) * q, p * q] } }), e = Math.max(...at.map(t => Math.max(Math.abs(t.X), Math.abs(t.Y)))) + 1
  for (let y = e; y < H - e; y++) for (let x = e; x < W - e; x++) { const i = y * W + x; let m = A[i]; if (!m) continue; for (const { X, Y, k } of at) { const j = i + Y * W + X, v = A[j] * k[0] + A[j + 1] * k[1] + A[j + W] * k[2] + A[j + W + 1] * k[3]; if (v < m) { m = v; if (m < 0.5) break } } o[i] = m + 0.5 }
  for (let i = 0; i < o.length; i++) s[i] = (s[i] & 0xffffff) | (o[i] << 24); return im
}
let scx: OffscreenCanvasRenderingContext2D | null = null
/** One letter, thinner than the font has it, on a small canvas of its own and then into place. */
function thin(c: OffscreenCanvasRenderingContext2D, face: Face, s: string, g: Geom) {
  const t = c.getTransform(), b = inkOf(face, s), k = g.size / EM, X = [b.l, b.r].flatMap(u => [b.t, b.b].map(v => t.a * u * k + t.c * v * k + t.e)), Y = [b.l, b.r].flatMap(u => [b.t, b.b].map(v => t.b * u * k + t.d * v * k + t.f)), x = Math.floor(Math.min(...X)) - 6, y = Math.floor(Math.min(...Y)) - 6, w = Math.ceil(Math.max(...X)) + 6 - x, h = Math.ceil(Math.max(...Y)) + 6 - y; if (!(w > 0 && h > 0 && w * h < 4e6)) { c.fillText(s, 0, 0); return }
  if (!scx) scx = surface(Math.max(256, w), Math.max(256, h)).getContext('2d', { willReadFrequently: true })!; const q = scx; if (q.canvas.width < w || q.canvas.height < h) { q.canvas.width = Math.max(q.canvas.width, w); q.canvas.height = Math.max(q.canvas.height, h) }
  q.setTransform(1, 0, 0, 1, 0, 0); q.clearRect(0, 0, w, h); q.font = cssFont(face, g.size); q.fontKerning = 'normal'; (q as any).textRendering = 'geometricPrecision'; q.fillStyle = c.fillStyle; q.setTransform(t.a, t.b, t.c, t.d, t.e - x, t.f - y); q.fillText(s, 0, 0)
  q.putImageData(shave(q.getImageData(0, 0, w, h), -g.fat! * g.size, t.a, t.b, t.c, t.d), 0, 0); c.save(); c.setTransform(1, 0, 0, 1, x, y); c.drawImage(q.canvas, 0, 0, w, h, 0, 0, w, h); c.restore()
}
/** Makes the browser load a font fully. */
export function touch(face: Face) { mcx.font = cssFont(face, EM); mcx.fontKerning = 'normal'; (mcx as any).textRendering = 'geometricPrecision'; mcx.measureText('Hamburgefonstiv 0123456789') }
const bcache = new Map<string, { l: number; r: number; t: number; b: number; w: number }>()
/** Ink box only, in em/1000. Much cheaper than a full layout. */
export function inkOf(face: Face, text: string) {
  if (face.map) { const o = layout(face, text); return { ...o, w: o.width } }
  const k = face.key + '\u0000' + text, hit = bcache.get(k); if (hit) return hit
  if (bcache.size > 60000) bcache.clear()
  mcx.font = cssFont(face, EM); mcx.fontKerning = 'normal'; (mcx as any).textRendering = 'geometricPrecision'
  const m = mcx.measureText(enc(face, text)), o = { l: -m.actualBoundingBoxLeft, r: m.actualBoundingBoxRight, t: -m.actualBoundingBoxAscent, b: m.actualBoundingBoxDescent, w: m.width }
  bcache.set(k, o); return o
}
// Drawn letters wait here, first as plain coverage, then blurred. Changing only the blur never draws again.
const covs = new Slots(12), softs = new Slots(12)
let serial = 0

type Box = [number, number, number, number]
/** Where the letters can be, with room to spare, so that empty paper is never read back. */
function reachOf(l: { l: number; r: number; t: number; b: number }, k: number, g: Geom, m: number[], w: number, h: number, pad: number, n = 0, sp = 0): Box {
  const wide = g.track * n + g.gap * sp, low = Math.min(0, g.track * n) + Math.min(0, g.gap * sp), sx = g.sx || 1
  const px = pad + g.size * 0.3 + 3, py = pad + g.size * 0.15 + 3, u0 = l.l * k + low / sx - px, u1 = l.r * k + (wide - low) / sx + px, v0 = l.t * k - py, v1 = l.b * k + py
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
  for (const u of [u0, u1]) for (const v of [v0, v1]) { const x = m[0] * u + m[2] * v + m[4], y = m[1] * u + m[3] * v + m[5]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); return [x0, y0, Math.min(w, Math.ceil(x1)) - x0, Math.min(h, Math.ceil(y1)) - y0]
}
const reach = (l: Layout, g: Geom, m: number[], w: number, h: number, pad: number) => { if (g.bend || g.taper || g.fat) pad += Math.abs(g.fat ?? 0) * g.size + (Math.abs(g.bend ?? 0) + Math.abs(g.taper ?? 0)) * advance(l, g) ** 2; const n = l.units.length; return reachOf(l, g.size / l.em, g, m, w, h, pad, Math.max(0, n - 1), n ? l.spaces[n - 1] + 1 : 0) }
function lift(c: OffscreenCanvasRenderingContext2D, slot: number, w: number, h: number, [x, y, bw, bh]: Box, S: number, ch: number, again = false) {
  if (bw <= 0 || bh <= 0) { core.cover(slot, w, h, 0, 0, 0, 0, 1, 3); return }
  if (!again) raw(c.getImageData(x * S, y * S, bw * S, bh * S)); core.cover(slot, w, h, x, y, bw, bh, S, ch)
}

// Letters drawn once, large. While searching, every size is made from these, which is far quicker than drawing again.
interface Master { id: number; x: number; y: number } // where its corner is, in px at the size it was drawn
const masters = new Map<string, Master>(), tinies = new Map<string, Master>(), WORD = 64, LETTER = 128, SMALL = 32, FAT = 0.0125, THICK = 0.005, ROOM = (navigator as any).deviceMemory < 4 ? 3e7 : 9e7
let mcs: OffscreenCanvasRenderingContext2D | null = null
function drawn(face: Face, parts: string[], E: number, fat = 0, keen = false): Master[] | null { // `keen` keeps corners sharp when strokes get thicker
  const small = E === SMALL && !fat, all = small ? tinies : masters, key = small ? (s: string) => face.key + '\u0000' + s : (s: string) => face.key + '\u0000' + s + '\u0000' + E + '\u0000' + fat + (keen ? 'k' : '')
  let miss = [...new Set(parts)].filter(s => !all.has(key(s)))
  if (miss.length) {
    if (!small && core.master_bytes() > ROOM) { core.drop_masters(); masters.clear(); miss = [...new Set(parts)] }
    const seam = fat < 0 && keen
    if (!mcs) mcs = surface(1024, 256).getContext('2d', { willReadFrequently: true })!
    let c = mcs; const set = () => { c.font = cssFont(face, E); (c as any).textRendering = 'geometricPrecision'; c.fontKerning = 'normal'; c.fillStyle = c.strokeStyle = '#000'; c.lineWidth = Math.abs(fat) * E * 2; c.lineJoin = keen ? 'miter' : 'round'; c.miterLimit = 3 }
    set(); const pad = 3 + Math.ceil(Math.max(0, fat) * E), at = miss.map(s => { const m = inkOf(face, s), k = E / EM, l = Math.ceil(-m.l * k) + pad, t = Math.ceil(-m.t * k) + pad; return { s, l, t, w: l + Math.ceil(m.r * k) + pad, b: Math.ceil(m.b * k) + pad } })
    const top = Math.max(...at.map(a => a.t)), H = top + Math.max(...at.map(a => a.b)), W = at.reduce((n, a) => n + Math.max(1, a.w), 0)
    if (!(W < 6000 && H < 600)) return null
    if (c.canvas.width < W || c.canvas.height < H) { c.canvas.width = Math.max(c.canvas.width, W); c.canvas.height = Math.max(c.canvas.height, H); set() } else c.clearRect(0, 0, W, H)
    let x = 0; for (const a of at) { if (fat > 0) c.strokeText(a.s, x + a.l, top); c.fillText(a.s, x + a.l, small ? a.t : top); if (fat < 0 && !seam) { c.globalCompositeOperation = 'destination-out'; c.strokeText(a.s, x + a.l, top); c.globalCompositeOperation = 'source-over' } x += Math.max(1, a.w) }
    const im = c.getImageData(0, 0, W, H); raw(seam ? shave(im, -fat * E) : im); x = 0
    for (const a of at) { const w = Math.max(1, a.w); all.set(key(a.s), small ? { id: core.tiny(W, x, w, a.t + a.b), x: -a.l, y: -a.t } : { id: core.master(W, x, w, H), x: -a.l, y: -top }); x += w }
  }
  return parts.map(s => all.get(key(s))!)
}
/** Puts one master down, `at` px along the line from the start of the text. */
function put(slot: number, m: Master, g: Geom, k: number, at: number, dx = 0, dy = 0) {
  const kx = k * g.sx
  if (!g.angle && !g.skew) return core.stamp(slot, m.id, g.x + dx + at + m.x * kx, g.y + dy + m.y * k, kx, k)
  const co = Math.cos(g.angle), si = Math.sin(g.angle), a = co * kx, c = si * kx, b = (-si - co * g.skew) * k, d = (co - si * g.skew) * k, t = a * d - b * c
  core.stamp_turned(slot, m.id, g.x + dx + co * at, g.y + dy + si * at, -m.x, -m.y, d / t, -b / t, -c / t, a / t, 0.5 / kx, 0.5 / k)
}
/** Puts the text together from masters. Null when this text needs real drawing. */
function assemble(face: Face, l: Layout, g: Geom, w: number, h: number, dx: number, dy: number, s: number, fat = 0, E = g.fat !== undefined && g.size < 30 ? WORD : LETTER): number | null {
  if (face.map || g.size > (g.fat === undefined ? 60 : 110) || g.size < 5) return null
  const tight = !g.apart && Math.abs(g.track) < g.size * 0.015, at: number[] = [], parts: string[] = []
  for (let i = 0; i < l.units.length; i++) if (l.units[i] !== ' ' && !(tight && !l.join[i])) { at.push(i); parts.push(tight && l.join[i] > 1 ? l.units.slice(i, i + l.join[i]).join('') : l.units[i]) }
  const m = drawn(face, parts, E, fat, g.fat !== undefined && !!fat); if (!m) return null
  const k = g.size / E; core.blank(s, w, h)
  if (g.bend || g.taper) m.forEach((q, i) => { const p = along(g, unitX(l, g, at[i])); put(s, q, { ...g, x: p.x, y: p.y, angle: p.a }, k * p.k, 0, dx, dy) })
  else m.forEach((q, i) => put(s, q, g, k, unitX(l, g, at[i]), dx, dy)); return s
}

/** Letters side by side without kerning, from measurements made once per letter. */
export function loose(face: Face, text: string): Layout {
  const key = '~' + face.key + '\u0000' + text, hit = lcache.get(key); if (hit) return hit
  const us = units(text), o: Layout = { id: ++lid, em: EM, units: us, join: us.map(() => 1), pos: [], spaces: [], width: 0, l: 1e9, r: -1e9, t: 1e9, b: -1e9 }; let x = 0, sp = 0
  for (const u of us) { const m = inkOf(face, u); o.pos.push(x); o.spaces.push(sp); if (u === ' ') sp++; else { o.l = Math.min(o.l, x + m.l); o.r = Math.max(o.r, x + m.r); o.t = Math.min(o.t, m.t); o.b = Math.max(o.b, m.b) } x += m.w }
  o.width = x; lcache.set(key, o); return o
}
const COMMON = Array.from('eatoinsrhldcumfpgwybvkxjqzTASCMPBDRLEFHNGIOWUJKVYQXZ0123456789.,:-/')
/** Draws a font's common letters ahead of time. */
export function ready(face: Face) { if (!face.map) { for (const s of COMMON) inkOf(face, s); drawn(face, COMMON, SMALL) } }
/** Text from small letters that were drawn once. */
export function stamped(face: Face, l: Layout, g: Geom, w: number, h: number): number | null { const [k] = covs.get('l' + ++serial); return assemble(face, l, g, w, h, 0, 0, k, 0, SMALL) }

/** Whole string in one go, for quick comparisons. */
export function shape(face: Face, text: string, g: Geom, w: number, h: number, fat = 0): number {
  if (!face.map) {
    const m = drawn(face, [text], WORD, fat / g.size)?.[0]
    if (m) { const k = g.size / WORD, [s] = covs.get('s' + ++serial); core.blank(s, w, h); put(s, m, g, k, 0); return s }
  }
  const c = ctx(w, h), co = Math.cos(g.angle), si = Math.sin(g.angle), b = inkOf(face, text)
  c.fillStyle = c.strokeStyle = '#000'; (c as any).textRendering = 'geometricPrecision'; c.fontKerning = 'normal'
  const M = [co * g.sx, si * g.sx, -si - co * g.skew, co - si * g.skew, g.x, g.y], half = b.r * g.size / 2000 // tilted around the middle
  c.setTransform(M[0], M[1] + TILT, M[2], M[3], M[4], M[5] - TILT * half)
  c.font = cssFont(face, g.size); const s = enc(face, text)
  if (fat) { c.lineWidth = fat * 2; c.lineJoin = 'round'; c.strokeText(s, 0, 0) }
  if (face.map) draw(c, face, layout(face, text), { ...g, sx: 1, track: 0, gap: 0 }, {}, M); else c.fillText(s, 0, 0)
  const [k] = covs.get('s' + ++serial); lift(c, k, w, h, reachOf(b, g.size / EM, { ...g, track: 0, gap: 0 }, M, w, h, fat), 1, 3); return k
}

/** Whole string drawn at its real size on the pixel grid. */
export function gridShape(face: Face, text: string, g: Geom, w: number, h: number): number {
  const c = ctx(w, h); c.fillStyle = '#000'; (c as any).textRendering = 'auto'; c.fontKerning = 'normal'
  c.setTransform(1, 0, 0, 1, g.x, g.y); c.font = cssFont(face, g.size); if (face.map) draw(c, face, layout(face, text), { ...g, sx: 1, track: 0, gap: 0 }, {}); else c.fillText(enc(face, text), 0, 0)
  const [k] = covs.get('g' + ++serial); lift(c, k, w, h, reachOf(inkOf(face, text), g.size / EM, { ...g, track: 0, gap: 0 }, [1, 0, 0, 1, g.x, g.y], w, h, 0), 1, 3); return k
}

const ssFor = (size: number) => size > 110 ? 1 : size > 46 ? 2 : 3
const keyOf = (l: Layout, g: Geom, w: number, h: number, o: DrawOpts) => o.only ? 'o' + ++serial : `${l.id},${g.x},${g.y},${g.size},${g.track},${g.sx},${g.skew},${g.angle},${g.gap},${w},${h},${o.stroke ?? 0},${o.stroke && o.sharp ? 1 : 0},${o.dx ?? 0},${o.dy ?? 0},${o.ss ?? 0},${o.native ? o.color ?? 1 : 0},${o.draft ? 1 : 0}${g.apart ? 'p' : ''}${g.fat === undefined ? '' : `,${g.fat},${g.bend ?? 0},${g.taper ?? 0}`}`

/** Exact area coverage (0..1) of the text over a w×h pixel grid. No blur applied. Returns the slot it is kept in. */
export function coverage(face: Face, l: Layout, g: Geom, w: number, h: number, o: DrawOpts = {}): number {
  if (quick.on && !face.map) { const [s, fresh] = covs.get('q' + keyOf(l, g, w, h, o)); if (!fresh || assemble(face, l, g, w, h, 0, 0, s, 0, SMALL) !== null) return s }
  const [slot, fresh] = covs.get(keyOf(l, g, w, h, o)); if (!fresh) return slot
  if (o.draft && !o.native && !o.only && !COMPLEX.test(l.units.join(''))) {
    const dx = o.dx ?? 0, dy = o.dy ?? 0
    if (g.fat) { // thickness comes in small steps too, with a blend for what is between
      const T = g.size < 30 ? FAT : THICK, f = g.fat / T, i = Math.floor(f), t = f - i
      if (assemble(face, l, g, w, h, dx, dy, slot, i * T) !== null) { if (t > 0.01) { const [b] = covs.get('b' + ++serial); if (assemble(face, l, g, w, h, dx, dy, b, (i + 1) * T) !== null) core.mix(slot, b, t) } return slot }
    }
    else if (!o.stroke) { if (assemble(face, l, g, w, h, dx, dy, slot) !== null) return slot }
    else { // outlines are drawn in a few widths, anything between is a blend of two
      const f = o.stroke / g.size / FAT, i = Math.floor(f), t = f - i
      if (assemble(face, l, g, w, h, dx, dy, slot, i * FAT) !== null) { if (t > 0.01) { const [b] = covs.get('b' + ++serial); if (assemble(face, l, g, w, h, dx, dy, b, (i + 1) * FAT) !== null) core.mix(slot, b, t) } return slot }
    }
  }
  const S = o.native ? 1 : o.ss ?? ssFor(g.size)
  const c = ctx(w * S, h * S)
  const a = g.angle, co = Math.cos(a), si = Math.sin(a)
  const x = g.x + (o.dx ?? 0), y = g.y + (o.dy ?? 0)
  c.fillStyle = c.strokeStyle = o.color ?? '#000'
  if (o.native) {
    ;(c as any).textRendering = 'auto'
    c.setTransform(1, 0, 0, 1, x, Math.round(y))
  } else {
    ;(c as any).textRendering = 'geometricPrecision'
  }
  const m = [co * g.sx, si * g.sx, -si - co * g.skew, co - si * g.skew, x, y], M = o.native ? undefined : m.map(v => v * S)
  if (o.stroke) { c.lineWidth = o.stroke * 2; c.lineJoin = o.sharp ? 'miter' : 'round'; c.miterLimit = 4 }
  draw(c, face, l, g, o, M)
  lift(c, slot, w, h, reach(l, g, o.native ? [1, 0, 0, 1, x, Math.round(y)] : m, w, h, (o.stroke ?? 0) * (o.sharp ? 4 : 1)), S, 3); return slot
}

/** Same as coverage, but one value per colour stripe, the way ClearType draws. dir 1 = RGB, -1 = BGR. */
export function coverageLCD(face: Face, l: Layout, g: Geom, w: number, h: number, dir: 1 | -1, o: DrawOpts = {}): [number, number, number] {
  const mid = coverage(face, l, g, w, h, { ...o, ss: 3 })
  const lft = coverage(face, l, g, w, h, { ...o, ss: 3, dx: (o.dx ?? 0) + dir / 3 })
  const rgt = coverage(face, l, g, w, h, { ...o, ss: 3, dx: (o.dx ?? 0) - dir / 3 })
  return [lft, mid, rgt]
}

let ocv: OffscreenCanvas | null = null, ocx: OffscreenCanvasRenderingContext2D
/** Colour-fringed letters exactly as this browser would draw them on an opaque surface. */
export function nativeLCD(face: Face, l: Layout, g: Geom, w: number, h: number, dir: 1 | -1, o: DrawOpts = {}): [number, number, number] {
  const key = 'n' + (o.color ?? '') + keyOf(l, g, w, h, o), at = [0, 1, 2].map(i => covs.get(key + '/' + i))
  if (at.some(a => a[1])) {
    if (!ocv) { ocv = surface(Math.max(64, w), Math.max(64, h)); ocx = ocv.getContext('2d', { willReadFrequently: true, alpha: false })! }
    else if (ocv.width < w || ocv.height < h) { ocv.width = Math.max(ocv.width, w); ocv.height = Math.max(ocv.height, h) }
    const x = g.x + (o.dx ?? 0), y = Math.round(g.y + (o.dy ?? 0))
    // Letter edges depend on the colour of the text, so draw in that colour, on whatever stands out most in each channel.
    const c = o.color?.match(/\d+/g)?.map(Number) ?? [0, 0, 0], p = c.map(v => v < 128 ? 255 : 0)
    ocx.setTransform(1, 0, 0, 1, 0, 0); ocx.fillStyle = `rgb(${p.join(',')})`; ocx.fillRect(0, 0, w, h)
    ocx.setTransform(1, 0, 0, 1, x, y); ocx.fillStyle = `rgb(${c.join(',')})`
    draw(ocx, face, l, g, o)
    const b = reach(l, g, [1, 0, 0, 1, x, y], w, h, 0); 
    if (b[2] > 0 && b[3] > 0) { const im = ocx.getImageData(b[0], b[1], b[2], b[3]), d = im.data, k = c.map((v, i) => 255 / (v - p[i])); for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) d[i + j] = 255 - (d[i + j] - p[j]) * k[j]; raw(im) }
    at.forEach(([slot], i) => lift(ocx, slot, w, h, b, 1, i, true))
  }
  const [r, gr, b] = at.map(a => a[0]); return dir === 1 ? [r, gr, b] : [b, gr, r]
}

/** Edge contrast and blur of drawn letters. `key` names the drawing, so the same request is free the second time. */
export function soften(cov: number, gamma: number, sigma: number, halo = 0): number {
  const [k, fresh] = softs.get(covs.nameOf(cov) + '|' + gamma + '|' + sigma + (halo ? '|' + halo : '')); if (fresh) { core.soft(k, cov, gamma, sigma); if (halo) core.halo(k, halo, HALO * Math.max(0.6, sigma)) } return k
}
const HALO = 1.8
/** Copies a finished layer out, for when the pixels themselves are needed. */
export const lifted = (k: number, n: number) => new Float32Array(core.memory.buffer, core.soft_ptr(k), n).slice()

/** Gaussian blur in place. */
export function blur(a: Float32Array, w: number, h: number, sigma: number) {
  if (sigma < 0.12) return a
  const p = floats(0, a); core.blur(w, h, 1, sigma); a.set(new Float32Array(core.memory.buffer, p, a.length)); return a
}
