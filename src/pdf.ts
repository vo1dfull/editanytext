import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { Quad } from './engine/types'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface PdfText { quad: Quad; text: string; font: string }
export interface PdfFont { id: string; name: string; data: ArrayBuffer | null; map: Record<string, string>; space?: number; kern?: Record<string, number> }
export interface PdfPage { canvas: HTMLCanvasElement; texts: PdfText[]; fonts: PdfFont[]; scale: number }

export class PdfFile {
  private constructor(private doc: pdfjs.PDFDocumentProxy, readonly bytes: Uint8Array, private uid: string, readonly password: string) {}
  get pages() { return this.doc.numPages }

  static async open(bytes: Uint8Array, askPassword: (again: boolean) => Promise<string | null>) {
    const root = new URL('./pdf/', document.baseURI).href
    const task = pdfjs.getDocument({ data: bytes.slice(), cMapUrl: root + 'cmaps/', cMapPacked: true, standardFontDataUrl: root + 'standard_fonts/', wasmUrl: root + 'wasm/', iccUrl: root + 'iccs/', fontExtraProperties: true, disableFontFace: true })
    let word = ''
    task.onPassword = async (give: (p: string) => void, why: number) => { const p = await askPassword(why === 2); if (p === null) task.destroy(); else give(word = p) }
    return new PdfFile(await task.promise, bytes, Math.random().toString(36).slice(2, 7), word)
  }

  async page(n: number, maxPixels: number): Promise<PdfPage> {
    const pg = await this.doc.getPage(n), one = pg.getViewport({ scale: 1 })
    // Around 220 dpi, which keeps small print crisp without huge pages.
    const scale = Math.min(220 / 72, Math.sqrt(maxPixels / (one.width * one.height))), vp = pg.getViewport({ scale })
    const canvas = document.createElement('canvas'); canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height)
    const cx = canvas.getContext('2d', { willReadFrequently: true })!; cx.fillStyle = '#fff'; cx.fillRect(0, 0, canvas.width, canvas.height); cx.textRendering = 'geometricPrecision' // letters exactly where the PDF puts them
    await pg.render({ canvas, canvasContext: cx, viewport: vp }).promise
    const [tc, ops] = await Promise.all([pg.getTextContent(), pg.getOperatorList()])

    // Learn which stored code draws which letter, from the letters used on this page.
    const maps = new Map<string, Record<string, string>>(), gaps = new Map<string, number>(), kerns = new Map<string, Record<string, number>>(); let cur = ''
    // Kerning is written into the page as tiny moves between letters, so follow the pen.
    let size = 1, m = [1, 0, 0, 1, 0, 0], lx = 0, ly = 0, x = 0, end: { x: number; y: number; c: string; f: string } | null = null
    const O = pdfjs.OPS, stack: [string, number][] = []
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], a = ops.argsArray[i]
      if (fn === O.setFont) { cur = a[0]; size = Math.abs(a[1]) || 1 }
      else if (fn === O.save) stack.push([cur, size]); else if (fn === O.restore) [cur, size] = stack.pop() ?? [cur, size]
      else if (fn === O.beginText) { m = [1, 0, 0, 1, 0, 0]; lx = ly = x = 0; end = null }
      else if (fn === O.setTextMatrix) { m = Array.from((a.length === 6 ? a : a[0]) as number[]); lx = ly = x = 0 }
      else if (fn === O.moveText) { lx += a[0]; ly += a[1]; x = lx }
      else if (fn === O.showText) {
        const k = kerns.get(cur) ?? {}, codes = maps.get(cur) ?? {}, u = m[0] * size || 1; kerns.set(cur, k); maps.set(cur, codes)
        const X = () => m[4] + m[0] * x, Y = m[5] + m[3] * ly
        if (end && (end.f !== cur || Math.abs(end.y - Y) > 0.01 * Math.abs(u))) end = null
        for (const g of a[0]) {
          if (typeof g === 'number') { x -= g * size / 1000; continue }
          if (!g || typeof g !== 'object') continue
          const c: string = g.unicode ?? '', l = Array.from(c)
          if (c === ' ') gaps.set(cur, g.width); else if (c && g.fontChar && l.length <= 3) codes[c] = g.fontChar
          if (end && end.c !== ' ' && c && c !== ' ') { const d = (X() - end.x) / u * 1000; if (Math.abs(d) < 160) k[end.c + l[0]] ??= Math.round(d * 10) / 10 }
          x += g.width * size / 1000; end = { x: X(), y: Y, c: l[l.length - 1] ?? '', f: cur }
        }
      }
    }
    const fonts: PdfFont[] = []
    for (const [id, map] of maps) {
      let f: any = null; try { f = pg.commonObjs.get(id) } catch { /* drawn from outlines, no usable font */ }
      const d: Uint8Array | undefined = f?.data
      fonts.push({ id: this.uid + id, name: f?.name ?? '', data: d && !f.isType3Font ? d.slice().buffer as ArrayBuffer : null, map, space: gaps.get(id), kern: kerns.get(id) })
    }

    type It = { x: number; y: number; a: number; size: number; w: number; s: string; f: string }
    const its: It[] = []
    for (const t of tc.items) {
      if (!('str' in t) || !t.str) continue
      const m = pdfjs.Util.transform(vp.transform, t.transform), size = Math.hypot(m[2], m[3])
      if (size < 3) continue
      its.push({ x: m[4], y: m[5], a: Math.atan2(m[1], m[0]), size, w: t.width * scale, s: t.str, f: t.fontName })
    }
    const lines: It[] = []
    for (const t of its) { // stitch fragments of one line back together
      if (!t.s.trim() && t.w > t.size * 1.2) continue // the gap between two columns, not a space
      const p = lines[lines.length - 1]
      if (p && p.f === t.f && Math.abs(p.a - t.a) < 0.01 && Math.abs(p.size - t.size) < 0.6) {
        const dx = t.x - p.x, dy = t.y - p.y, u = dx * Math.cos(p.a) + dy * Math.sin(p.a), v = -dx * Math.sin(p.a) + dy * Math.cos(p.a), gap = u - p.w
        if (Math.abs(v) < p.size * 0.12 && gap > -p.size * 0.25 && gap < p.size * 0.6) { if (gap > p.size * 0.14 && !p.s.endsWith(' ') && !t.s.startsWith(' ')) p.s += ' '; p.s += t.s; p.w = u + t.w; continue }
      }
      if (p && !p.s.trim()) lines.pop()
      lines.push({ ...t })
    }
    const texts = lines.filter(t => t.s.trim()).map(t => {
      const raw = t.s.replace(/\s+/g, ' '), text = raw.trim(), lead = raw.length - raw.trimStart().length, per = t.w / Math.max(1, raw.length), x0 = lead * per * 0.55, w = t.w - x0 - (raw.length - raw.trimEnd().length) * per * 0.55
      const co = Math.cos(t.a), si = Math.sin(t.a), P = (u: number, v: number) => ({ x: t.x + u * co - v * si, y: t.y + u * si + v * co })
      return { quad: [P(x0, -t.size * 0.8), P(x0 + w, -t.size * 0.8), P(x0 + w, t.size * 0.24), P(x0, t.size * 0.24)] as Quad, text, font: this.uid + t.f }
    })
    pg.cleanup()
    return { canvas, texts, fonts, scale }
  }
}

export interface Edited { index: number; canvas: HTMLCanvasElement; texts: { quad: Quad; text: string }[]; resized: boolean }

/** Untouched pages are copied over as they are. Edited pages become a sharp picture with fresh, selectable text on top,
 *  so the old words are really gone and not just covered up. */
export async function writePdf(src: Uint8Array | null, edited: Edited[], total: number, password = ''): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, degrees } = await import('@cantoo/pdf-lib')
  const out = await PDFDocument.create(), from = src ? await PDFDocument.load(src, { password }) : null, font = await out.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < total; i++) {
    const e = edited.find(q => q.index === i)
    if (!e) { const [p] = await out.copyPages(from!, [i]); out.addPage(p); continue }
    const c = e.canvas, blob = async (t: string, q?: number) => new Uint8Array(await (await new Promise<Blob>((r, x) => c.toBlob(b => b ? r(b) : x(new Error('Could not save this page')), t, q))).arrayBuffer())
    const png = await blob('image/png'), jpg = png.length > 1.5e6 ? await blob('image/jpeg', 0.95) : null
    const im = jpg && jpg.length < png.length * 0.6 ? await out.embedJpg(jpg) : await out.embedPng(png)
    let w = c.width, h = c.height
    if (from && !e.resized) { const o = from.getPage(i), b = o.getCropBox(), r = ((o.getRotation().angle % 360) + 360) % 360; [w, h] = r % 180 ? [b.height, b.width] : [b.width, b.height] }
    else if (from) { const k = 72 / 220; w *= k; h *= k } else { const k = Math.min(1, 1400 / Math.max(w, h)); w *= k; h *= k }
    const p = out.addPage([w, h]), k = w / c.width; p.drawImage(im, { x: 0, y: 0, width: w, height: h })
    for (const t of e.texts) {
      const [a, b, , d] = t.quad, H = Math.hypot(d.x - a.x, d.y - a.y) * k, W = Math.hypot(b.x - a.x, b.y - a.y) * k, ang = Math.atan2(b.y - a.y, b.x - a.x)
      const size = Math.max(1, H * 0.95), text = Array.from(t.text).filter(ch => { try { font.encodeText(ch); return true } catch { return false } }).join('')
      if (!text.trim()) continue
      p.drawText(text, { x: d.x * k, y: h - d.y * k + H * 0.2, size: Math.max(1, Math.min(size, size * W / Math.max(1, font.widthOfTextAtSize(text, size)))), font, opacity: 0, rotate: degrees(-ang * 180 / Math.PI) })
    }
  }
  return out.save()
}
