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
  /** Lets go of the memory. Pages can't be drawn after this, saving still works. */
  close() { void this.doc.loadingTask.destroy().catch(() => {}) }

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

export interface Edited { index: number; canvas: HTMLCanvasElement; texts: { quad: Quad; text: string }[]; resized: boolean; touched?: { x: number; y: number; w: number; h: number }[] | null }

/** Untouched pages are copied over as they are. Edited pages become a sharp picture with fresh, selectable text on top,
 *  so the old words are really gone and not just covered up. */
export async function writePdf(src: Uint8Array | null, edited: Edited[], total: number, password = ''): Promise<Uint8Array> {
  if (src) try { return await rewrite(src, edited, total, password) } catch (e) { console.warn('Saving without bookmarks and forms', e) }
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib')
  const out = await PDFDocument.create(), from = src ? await PDFDocument.load(src, { password }) : null, font = await out.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < total; i++) {
    const e = edited.find(q => q.index === i)
    if (!e) { const [p] = await out.copyPages(from!, [i]); out.addPage(p); continue }
    const o = from && !e.resized ? upright(from.getPage(i)) : null, [w, h] = o ? [o.w, o.h] : sizeOf(e, !!from)
    await paint(out, out.addPage([w, h]), e, w, h, font)
  }
  return out.save()
}

type Lib = typeof import('@cantoo/pdf-lib'); type LibDoc = import('@cantoo/pdf-lib').PDFDocument; type LibPage = import('@cantoo/pdf-lib').PDFPage; type LibFont = import('@cantoo/pdf-lib').PDFFont
const sizeOf = (e: Edited, pdf: boolean): [number, number] => { const { width: w, height: h } = e.canvas, k = pdf ? 72 / 220 : Math.min(1, 1400 / Math.max(w, h)); return [w * k, h * k] }

/** How big a page looks on screen, and the matrix that puts an upright picture onto it. */
function upright(p: LibPage) {
  const b = p.getCropBox(), r = ((p.getRotation().angle % 360) + 360) % 360, X = b.x + b.width, Y = b.y + b.height
  const m = r === 90 ? [0, 1, -1, 0, X, b.y] : r === 180 ? [-1, 0, 0, -1, X, Y] : r === 270 ? [0, -1, 1, 0, b.x, Y] : [1, 0, 0, 1, b.x, b.y]
  return { w: r % 180 ? b.height : b.width, h: r % 180 ? b.width : b.height, m: m as [number, number, number, number, number, number] }
}

/** The edited page as a sharp picture, with invisible words on top that can be selected and searched. */
async function paint(out: LibDoc, p: LibPage, e: Edited, w: number, h: number, font: LibFont) {
  const { degrees } = await import('@cantoo/pdf-lib'), c = e.canvas
  const blob = async (t: string, q?: number) => new Uint8Array(await (await new Promise<Blob>((r, x) => c.toBlob(b => b ? r(b) : x(new Error('Could not save this page')), t, q))).arrayBuffer())
  const png = await blob('image/png'), jpg = png.length > 1.5e6 ? await blob('image/jpeg', 0.95) : null
  const im = jpg && jpg.length < png.length * 0.6 ? await out.embedJpg(jpg) : await out.embedPng(png), k = w / c.width
  p.drawImage(im, { x: 0, y: 0, width: w, height: h })
  for (const t of e.texts) {
    const [a, b, , d] = t.quad, H = Math.hypot(d.x - a.x, d.y - a.y) * k, W = Math.hypot(b.x - a.x, b.y - a.y) * k, ang = Math.atan2(b.y - a.y, b.x - a.x)
    const size = Math.max(1, H * 0.95), text = Array.from(t.text).filter(ch => { try { font.encodeText(ch); return true } catch { return false } }).join('')
    if (!text.trim()) continue
    p.drawText(text, { x: d.x * k, y: h - d.y * k + H * 0.2, size: Math.max(1, Math.min(size, size * W / Math.max(1, font.widthOfTextAtSize(text, size)))), font, opacity: 0, rotate: degrees(-ang * 180 / Math.PI) })
  }
}

/** Changes the edited pages inside the original file, so bookmarks, links and form fields live on.
 *  Everything that is no longer used is thrown out at the end, or the old words would still be in there. */
async function rewrite(src: Uint8Array, edited: Edited[], total: number, password: string) {
  const L: Lib = await import('@cantoo/pdf-lib'), { PDFName, PDFDict, PDFArray, PDFRef, PDFStream, PDFNumber } = L
  const doc = await L.PDFDocument.load(src, { password }), cx = doc.context, N = (s: string) => PDFName.of(s), pages = doc.getPages()
  if (pages.length !== total) throw new Error('Pages do not add up')
  type Dict = import('@cantoo/pdf-lib').PDFDict; type Obj = import('@cantoo/pdf-lib').PDFObject
  const dict = (o: Obj | undefined) => { const d = cx.lookup(o); return d instanceof PDFDict ? d : undefined }, list = (o: Obj | undefined) => { const d = cx.lookup(o); return d instanceof PDFArray ? d : undefined }
  const only = (d: Dict, keys: string[]) => { for (const k of d.keys()) if (!keys.includes(k.decodeText())) d.delete(k) }

  // Pages can borrow things from a shared parent. Give each its own, so nothing old stays behind up there.
  for (const p of pages) for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) { const v = p.node.getInheritableAttribute(N(k)); if (v && !p.node.has(N(k))) p.node.set(N(k), v) }
  const tops = new Set<Dict>(); for (const p of pages) for (let d = dict(p.node.get(N('Parent'))); d && !tops.has(d); d = dict(d.get(N('Parent')))) { tops.add(d); only(d, ['Type', 'Parent', 'Kids', 'Count']) }

  const font = await doc.embedFont(L.StandardFonts.Helvetica), gone = new Set<Dict>()
  for (const e of edited) {
    const p = pages[e.index], o = upright(p), [w, h] = e.resized ? sizeOf(e, true) : [o.w, o.h], k = w / e.canvas.width, links: Obj[] = [], as = list(p.node.get(N('Annots')))
    for (let i = 0; as && i < as.size(); i++) {
      const a = dict(as.get(i)); if (!a) continue
      const at = list(a.get(N('Rect')))?.asArray().map(v => { const n = cx.lookup(v); return n instanceof PDFNumber ? n.asNumber() : NaN })
      // Links stay, unless the words they sit on were changed. Everything else is part of the picture now.
      if (e.resized || !e.touched || a.get(N('Subtype')) !== N('Link') || at?.length !== 4 || at.some(isNaN)) { gone.add(a); continue }
      const [ma, mb, mc, md, mx, my] = o.m, det = ma * md - mb * mc, un = (x: number, y: number) => [(md * (x - mx) - mc * (y - my)) / det, (ma * (y - my) - mb * (x - mx)) / det], [u0, v0] = un(at[0], at[1]), [u1, v1] = un(at[2], at[3])
      const x = Math.min(u0, u1) / k, r = Math.max(u0, u1) / k, y = (h - Math.max(v0, v1)) / k, b = (h - Math.min(v0, v1)) / k
      if (e.touched.some(t => t.x < r && x < t.x + t.w && t.y < b && y < t.y + t.h)) { gone.add(a); continue }
      only(a, ['Type', 'Subtype', 'Rect', 'A', 'Dest', 'H', 'QuadPoints', 'F']); a.set(N('Border'), cx.obj([0, 0, 0])); links.push(as.get(i))
    }
    only(p.node, ['Type', 'Parent', 'MediaBox', 'CropBox', 'Rotate', 'UserUnit']); p.node.set(N('Resources'), cx.obj({}))
    if (links.length) p.node.set(N('Annots'), cx.obj(links))
    if (e.resized) { only(p.node, ['Type', 'Parent']); p.node.set(N('Resources'), cx.obj({})); p.node.set(N('MediaBox'), cx.obj([0, 0, w, h])) }
    else p.pushOperators(L.concatTransformationMatrix(...o.m))
    await paint(doc, p, e, w, h, font)
  }

  // Form fields on edited pages are part of the picture, the others can still be filled in. A signature would no longer be true.
  only(doc.catalog, ['Type', 'Pages', 'Outlines', 'PageLabels', 'Dests', 'Names', 'AcroForm', 'Lang', 'ViewerPreferences', 'PageMode', 'PageLayout', 'OCProperties', 'Version'])
  const names = dict(doc.catalog.get(N('Names'))); if (names) only(names, ['Dests'])
  const form = dict(doc.catalog.get(N('AcroForm'))), seen = new Set<Dict>()
  if (form) {
    const keep = (o: Obj): boolean => {
      const f = dict(o); if (!f || seen.has(f) || gone.has(f) || f.get(N('FT')) === N('Sig')) return false; seen.add(f)
      const ks = list(f.get(N('Kids'))); if (!ks) return true
      const left = ks.asArray().filter(keep); f.set(N('Kids'), cx.obj(left)); return left.length > 0
    }
    const left = (list(form.get(N('Fields')))?.asArray() ?? []).filter(keep)
    if (left.length) { form.set(N('Fields'), cx.obj(left)); for (const k of ['XFA', 'SigFlags', 'CO']) form.delete(N(k)) } else doc.catalog.delete(N('AcroForm'))
  }
  delete cx.trailerInfo.Info

  await doc.flush()
  const used = new Set<string>(), go: Obj[] = [cx.trailerInfo.Root!]
  while (go.length) {
    const o = go.pop()!
    if (o instanceof PDFRef) { if (used.has(o.tag)) continue; const v = cx.lookup(o); if (!v) continue; const t = v instanceof PDFDict ? v.get(N('Type')) : null; if (t === N('StructElem') || t === N('StructTreeRoot')) continue; used.add(o.tag); go.push(v) }
    else if (o instanceof PDFArray) go.push(...o.asArray()); else if (o instanceof PDFStream) go.push(o.dict); else if (o instanceof PDFDict) go.push(...o.values())
  }
  for (const [r] of cx.enumerateIndirectObjects()) if (!used.has(r.tag)) cx.delete(r)
  return doc.save()
}
