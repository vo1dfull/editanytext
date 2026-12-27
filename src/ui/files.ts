import type { PdfFile } from '../pdf'
import { small } from './rpc'

const MAX = small ? 1.2e7 : 4e7

/** How hard a JPEG was squeezed, read from its own tables. 0 when it is not a JPEG. */
export function jpegQuality(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 0
  const std = [16, 11, 12, 14, 12, 10, 16, 14, 13, 14, 18, 17, 16, 19, 24, 40, 26, 24, 22, 22, 24, 49, 35, 37, 29, 40, 58, 51, 61, 60, 57, 51, 56, 55, 64, 72, 92, 78, 64, 68, 87, 69, 55, 56, 80, 109, 81, 87, 95, 98, 103, 104, 103, 62, 77, 113, 121, 112, 100, 120, 92, 101, 103, 99]
  for (let i = 2; i + 4 < b.length && b[i] === 0xff;) {
    const m = b[i + 1], n = (b[i + 2] << 8) | b[i + 3]
    if (m === 0xda) break
    if (m === 0xdb && (b[i + 4] & 15) === 0) {
      const wide = b[i + 4] >> 4; let s = 0, k = 0
      for (let j = 0; j < 64; j++) { const v = wide ? (b[i + 5 + j * 2] << 8) | b[i + 6 + j * 2] : b[i + 5 + j]; if (v > 1 && v < 255) { s += v / std[j] * 100; k++ } }
      if (k < 8) return 0.98
      const f = s / k; return Math.max(0.2, Math.min(0.98, (f <= 100 ? (200 - f) / 2 : 5000 / f) / 100))
    }
    i += 2 + n
  }
  return 0.9
}

export interface Loaded { name: string; kind: 'png' | 'jpg' | 'webp' | 'pdf'; pdf?: PdfFile; w: number; h: number; px?: Uint8ClampedArray; copy?: ArrayBuffer; show?: ImageBitmap; read?: ImageBitmap; jpegQ: number; shrunk: boolean }

const decode = (src: ImageBitmap, w: number, h: number) => new Promise<{ px: Uint8ClampedArray; copy: ArrayBuffer; show: ImageBitmap; read: ImageBitmap }>((ok, no) => {
  const k = new Worker(new URL('./decode.ts', import.meta.url), { type: 'module' }), end = () => { clearTimeout(late); k.terminate() }, late = setTimeout(() => { end(); no(new Error('Too slow')) }, 25000)
  k.onmessage = e => { end(); e.data.e ? no(new Error(e.data.e)) : ok(e.data) }; k.onerror = e => { end(); no(new Error(e.message)) }; k.postMessage({ src, w, h }, [src])
})

export async function loadImage(b: Blob, name: string): Promise<Loaded> {
  const head = new Uint8Array(await b.slice(0, 400000).arrayBuffer())
  let src: ImageBitmap | HTMLImageElement, w = 0, h = 0
  try { src = await createImageBitmap(b); w = src.width; h = src.height } catch {
    const im = new Image(), u = URL.createObjectURL(b)
    try { im.src = u; await im.decode() } catch { throw new Error(/\.hei[cf]$/i.test(name) || /hei[cf]/.test(b.type) ? 'This browser can’t open iPhone HEIC photos. Save it as a JPG first, or use Safari.' : `“${name}” doesn’t look like a picture or a PDF.`) } finally { setTimeout(() => URL.revokeObjectURL(u), 5000) }
    src = im; w = im.naturalWidth || 1200; h = im.naturalHeight || 900
    if (/svg/.test(b.type) && Math.max(w, h) < 1200) { const k = 1200 / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k) }
  }
  const k = Math.min(1, Math.sqrt(MAX / (w * h)), 16000 / Math.max(w, h)), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k))
  let px: Uint8ClampedArray | undefined, copy: ArrayBuffer | undefined, show: ImageBitmap | undefined, read: ImageBitmap | undefined
  if ('close' in src && W * H > 1e6) try { ({ px, copy, show, read } = await decode(src, W, H)) } catch { src = await createImageBitmap(b) } // small ones are quicker right here
  if (!px) {
    const c = document.createElement('canvas'); c.width = W; c.height = H
    const x = c.getContext('2d', { willReadFrequently: true })!; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, W, H)
    px = x.getImageData(0, 0, W, H).data; c.width = 0; if ('close' in src) src.close()
  }
  const q = k < 1 ? 0 : jpegQuality(head)
  return { name, kind: head[0] === 0xff && head[1] === 0xd8 ? 'jpg' : /webp/.test(b.type) ? 'webp' : 'png', w: W, h: H, px, copy, show, read, jpegQ: q, shrunk: k < 1 }
}

export async function load(f: File | Blob, name: string, ask: (again: boolean) => Promise<string | null>): Promise<Loaded> {
  const head = new Uint8Array(await f.slice(0, 1024).arrayBuffer())
  if (new TextDecoder('latin1').decode(head).includes('%PDF-')) return { name, kind: 'pdf', pdf: await (await import('../pdf')).PdfFile.open(new Uint8Array(await f.arrayBuffer()), ask), w: 0, h: 0, jpegQ: 0, shrunk: false }
  return loadImage(f, name)
}

export function toCanvas(px: Uint8ClampedArray, w: number, h: number, scale = 1, back?: string) {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const x = c.getContext('2d')!; x.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0)
  if (scale === 1 && !back) return c
  const o = document.createElement('canvas'); o.width = Math.max(1, Math.round(w * scale)); o.height = Math.max(1, Math.round(h * scale))
  const y = o.getContext('2d')!; y.imageSmoothingQuality = 'high'; if (back) { y.fillStyle = back; y.fillRect(0, 0, o.width, o.height) }
  y.drawImage(c, 0, 0, o.width, o.height); return o
}
export const blobOf = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob>((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('This browser could not save that format')), type, q))
