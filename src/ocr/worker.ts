import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import mjsUrl from './ort/ort-wasm-simd-threaded.mjs?url'
import type { Pt, Quad } from '../engine/types'
import { type Box, along, boxes } from './lines'
import { type Pixels, sample } from './pixels'
import { splitRuns, type Line } from './runs'
import { unpack } from './unpack'

ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(mjsUrl, self.location.href).href }
// The reader sets aside room for 4 GB when it starts. Phones refuse that, so ask for less until the answer is yes.
const phone = /iPhone|iPad|Android|Mobile/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
for (const maximum of phone ? [16384, 8192, 4096] : [65536, 32768, 16384, 8192]) try { (self as any).__room = new WebAssembly.Memory({ initial: 256, maximum, shared: true }); break } catch { /* less, then */ }
// Safari's engine, which every iPhone browser runs on, kills the whole page about every other time when this uses several cores.
// One core never did that in testing, so it gets one.
const safari = /AppleWebKit/.test(navigator.userAgent) && !/Chrome\/|Chromium\//.test(navigator.userAgent)
ort.env.wasm.numThreads = self.crossOriginIsolated && !safari ? Math.min(phone ? 4 : 6, Math.max(1, (navigator.hardwareConcurrency || 4) - (phone ? 1 : 2))) : 1
ort.env.logLevel = 'error'

let root = '', lite = false
let det: ort.InferenceSession, rec: ort.InferenceSession, dict: string[]
let ready: Promise<void> | null = null

const load = () => ready ??= (async () => {
  const s = lite ? '-tiny' : '', o: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }
  // Sizes are known in advance, because a squeezed download doesn't say how big it really is. The engine squeezes to a quarter, the packs hardly at all.
  const size: Record<string, number> = { 'det.pack': 2615973, 'rec.pack': 5602105, 'det-tiny.pack': 545874, 'rec-tiny.pack': 1240161, wasm: 14848852 }, names = [`det${s}.pack`, `rec${s}.pack`, 'wasm'], heft = (n: string) => n === 'wasm' ? 0.25 : 0.8, total = names.reduce((n, k) => n + size[k] * heft(k), 0); let got = 0, told = 0
  const get = async (n: string) => {
    const r = await fetch(n === 'wasm' ? new URL(wasmUrl, self.location.href) : root + 'models/' + n); if (!r.ok || !r.body) throw new Error('Could not load the text reader')
    const parts: Uint8Array[] = [], from = r.body.getReader(); let len = 0
    for (;;) { const { done, value } = await from.read(); if (done) break; parts.push(value); len += value.length; got += value.length * heft(n); const now = performance.now(); if (now - told > 120) { told = now; self.postMessage({ t: 'load', part: Math.min(0.99, got / total) }) } }
    const o = new Uint8Array(len); let at = 0; for (const p of parts) { o.set(p, at); at += p.length } return o
  }
  const [d, r, w, k] = await Promise.all([...names.map(get), fetch(root + `models/dict${s}.json`).then(r => r.json())]) as [Uint8Array, Uint8Array, Uint8Array, any]
  self.postMessage({ t: 'load', part: 1 }); ort.env.wasm.wasmBinary = w.buffer as ArrayBuffer
  det = await ort.InferenceSession.create(unpack(d), o); rec = await ort.InferenceSession.create(unpack(r), o)
  dict = ['', ...(k.characters ?? k), ' ']
})().catch(e => { ready = null; throw e })

/** Readings nobody waits for any more. */
const off = new Set<number>()
/** Lets a stop come through, and ends a reading that got one. */
const still = async (id: number) => { await new Promise<void>(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r() }; c.port2.postMessage(0) }); if (off.has(id)) throw new Error('stopped') }

const canvas = (w: number, h: number) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', { willReadFrequently: true })!] as const }

type Source = OffscreenCanvas | Pixels
/** The picture, turned by quarter turns so the words stand upright. */
interface View { src: Source; r: 0 | 1 | 2 | 3; w: number; h: number }
const sizeOf = (s: Source) => 'px' in s ? [s.w, s.h] : [s.width, s.height]
const viewOf = (src: Source, r: View['r']): View => { const [w, h] = sizeOf(src); return { src, r, w: r % 2 ? h : w, h: r % 2 ? w : h } }
/** From the upright view back to the picture: x' = a x + c y + e, y' = b x + d y + f. */
const back = (v: View): [number, number, number, number, number, number] => v.r === 1 ? [0, -1, 1, 0, 0, v.w] : v.r === 2 ? [-1, 0, 0, -1, v.w, v.h] : v.r === 3 ? [0, 1, -1, 0, v.h, 0] : [1, 0, 0, 1, 0, 0]
const inPicture = (v: View, p: Pt): Pt => { const m = back(v); return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] } }
/** The other way: a place in the picture as seen in the upright view. */
const inView = (v: View, s: Pt): Pt => { const a = back(v); return { x: a[0] * (s.x - a[4]) + a[1] * (s.y - a[5]), y: a[2] * (s.x - a[4]) + a[3] * (s.y - a[5]) } }
const areaIn = (v: View, a: Area): Area => { const p = inView(v, a), q = inView(v, { x: a.x + a.w, y: a.y + a.h }); return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) } }
const drawView = (x: OffscreenCanvasRenderingContext2D, v: View) => { if (v.r) { const [a, b, c, d, e, f] = back(v); x.transform(a, c, b, d, -(a * e + b * f), -(c * e + d * f)) } x.drawImage(v.src as OffscreenCanvas, 0, 0) }
/** Looks things up in the view by way of the picture. */
const viaPicture = (v: View, m: [number, number, number, number, number, number]): [number, number, number, number, number, number] => { const b = back(v), t = (x: number, y: number) => [b[0] * x + b[2] * y, b[1] * x + b[3] * y], [ax, ay] = t(m[0], m[1]), [cx, cy] = t(m[2], m[3]), [ex, ey] = t(m[4], m[5]); return [ax, ay, cx, cy, ex + b[4], ey + b[5]] }

function part(v: View, rx: number, ry: number, rw: number, rh: number, W: number, H: number) {
  if ('px' in v.src) return sample(v.src, W, H, viaPicture(v, [rw / W, 0, 0, rh / H, rx, ry])).px
  const [, x] = canvas(W, H); x.imageSmoothingQuality = 'high'; x.fillStyle = '#fff'; x.fillRect(0, 0, W, H)
  if (!v.r) x.drawImage(v.src, rx, ry, rw, rh, 0, 0, W, H); else { x.setTransform(W / rw, 0, 0, H / rh, -rx * W / rw, -ry * H / rh); drawView(x, v) } return x.getImageData(0, 0, W, H).data
}
/** One line of text, straightened out, `W` wide and `H` high. (ox, oy) is its top left corner. */
function level(v: View, ox: number, oy: number, a: number, kx: number, ky: number, W: number, H: number): ImageData {
  if ('px' in v.src) { const co = Math.cos(a), si = Math.sin(a), s = sample(v.src, W, H, viaPicture(v, [co / kx, si / kx, -si / ky, co / ky, ox, oy])); return new ImageData(s.px as Uint8ClampedArray<ArrayBuffer>, W, H) }
  const [, x] = canvas(W, H); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.imageSmoothingQuality = 'high'
  x.setTransform(kx, 0, 0, ky, 0, 0); x.rotate(-a); x.translate(-ox, -oy); drawView(x, v); return x.getImageData(0, 0, W, H)
}
/** Where the middle of a bent line runs, and how high it is there, in box heights. */
const midOf = (b: Box, t: number) => b.bend ? along(b.bend, t) : 0, tallOf = (b: Box, t: number) => Math.max(0.4, b.size[0] + b.size[1] * t)
function strip(v: View, b: Box, w: number, h: number, W: number): ImageData {
  const q = b.q, a = Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x), k = 48 / h
  if (!b.bend) return level(v, q[0].x, q[0].y, a, W / w, k, W, 48)
  let lo = 0, hi = 0; for (let i = 0; i <= 40; i++) { const t = i / 40, m = midOf(b, t), z = tallOf(b, t) / 2; lo = Math.min(lo, m - z + 0.5); hi = Math.max(hi, m + z - 0.5) }
  // Take a taller piece, then slide every column to where the line runs.
  const up = Math.ceil(-lo * 48) + 1, H = 48 + up + Math.ceil(hi * 48) + 1, T = level(v, q[0].x + Math.sin(a) * up / k, q[0].y - Math.cos(a) * up / k, a, W / w, k, W, H), o = new ImageData(W, 48), s = T.data, d = o.data
  for (let x = 0; x < W; x++) {
    const t = (x + 0.5) / W, m = midOf(b, t), z = tallOf(b, t)
    for (let y = 0; y < 48; y++) { const Y = Math.max(0, Math.min(H - 1.001, (0.5 + m + ((y + 0.5) / 48 - 0.5) * z) * 48 + up - 0.5)), y0 = Y | 0, f = Y - y0, i = (y0 * W + x) * 4, j = i + W * 4, n = (y * W + x) * 4; for (let c = 0; c < 3; c++) d[n + c] = s[i + c] * (1 - f) + s[j + c] * f; d[n + 3] = 255 }
  }
  return o
}

interface Area { x: number; y: number; w: number; h: number }
const ceil32 = (v: number) => Math.max(32, Math.ceil(v / 32) * 32)
/** Marks where there is text. Large pictures go through in overlapping tiles, put together to one map again, so no line is ever cut. */
async function findText(v: View, R: Area, scale: number, cap: number, tell: (part: number) => void, go: () => Promise<void>) {
  const W = ceil32(R.w * scale), H = ceil32(R.h * scale), over = 128, m = [0.485, 0.456, 0.406], sd = [0.229, 0.224, 0.225], sx = R.w / W, sy = R.h / H
  const cuts = (n: number) => { if (n <= cap) return [[0, n, 0, n]]; const k = Math.ceil((n - over) / (cap - over)), t = Math.min(cap, ceil32((n + over * (k - 1)) / k)), at = Array.from({ length: k }, (_, i) => Math.round(i * (n - t) / (k - 1))); return at.map((a, i) => [a, t, i ? (a + at[i - 1] + t) >> 1 : 0, i < k - 1 ? (at[i + 1] + a + t) >> 1 : n]) }
  const X = cuts(W), Y = cuts(H), one = X.length * Y.length === 1; let map: Float32Array | null = one ? null : new Float32Array(W * H), done = 0
  for (const [y0, h, ya, yb] of Y) for (const [x0, w, xa, xb] of X) {
    await go()
    const d = part(v, R.x + x0 * sx, R.y + y0 * sy, w * sx, h * sy, w, h), N = w * h, t = new Float32Array(N * 3)
    for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) t[c * N + i] = (d[i * 4 + 2 - c] / 255 - m[c]) / sd[c]
    const p = (await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, h, w]) }))[det.outputNames[0]].data as Float32Array
    if (one) map = p; else for (let y = ya; y < yb; y++) map!.set(p.subarray((y - y0) * w + xa - x0, (y - y0) * w + xb - x0), y * W + xa)
    tell(++done / (X.length * Y.length))
  }
  return { map: map!, W, H }
}
const linesOf = (f: { map: Float32Array; W: number; H: number }, R: Area) => boxes(f.map, f.W, f.H, (x, y) => ({ x: R.x + x * R.w / f.W, y: R.y + y * R.h / f.H }))

const len = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

/** Is there ink right at the end of the strip? Then the box may have cut a letter. */
function cut(im: ImageData, end: 0 | 1) {
  const d = im.data, W = im.width, g = (x: number, y: number) => { const i = (y * W + x) * 4; return d[i] + d[i + 1] * 2 + d[i + 2] }; let lo = 1e9, hi = 0, a = 1e9, z = 0, n = 0
  for (let y = 8; y < 40; y += 2) for (let x = 0; x < W; x += 3) { const v = g(x, y); if (v < lo) lo = v; if (v > hi) hi = v }
  const X = end ? W - 2 : 1; for (let y = 6; y < 42; y++) { const v = (g(X - 1, y) + g(X, y) + g(X + 1, y)) / 3; if (v < a) a = v; if (v > z) z = v } if (z - a < (hi - lo) * 0.4 || hi - lo < 120) return false
  const half = (a + z) / 2; for (let y = 6; y < 42; y++) if ((g(X, y) > half) !== (g(X, 7) > half)) n++; return n > 2 && n < 34
}
/** Reads a line, and once more a little wider if a letter at either end was cut and that makes it whole. */
async function readWhole(v: View, b: Box): Promise<Line | null> {
  const l = await read(v, b); if (!l || b.bend) return l
  const s = cut(l.strip, 0), e = cut(l.strip, 1); if (!s && !e) return l
  const q = b.q, w = len(q[0], q[1]), h = len(q[0], q[3]), x = (q[1].x - q[0].x) / w * h * 0.5, y = (q[1].y - q[0].y) / w * h * 0.5, L = (p: Pt) => s ? { x: p.x - x, y: p.y - y } : p, R = (p: Pt) => e ? { x: p.x + x, y: p.y + y } : p
  const m = await read(v, { ...b, q: [L(q[0]), R(q[1]), R(q[2]), L(q[3])] }); if (!m || m.conf < l.conf - 0.02) return l
  const A = l.chars.map(c => c.c), B = m.chars.map(c => c.c), core = A.slice(s ? 1 : 0, A.length - (e ? 1 : 0)).join(''), all = B.join(''), at = all.indexOf(core); if (at < 0 || B.length < A.length || B.length > A.length + 2) return l
  return /^[\p{L}\p{N}\p{Sc}]*$/u.test(all.slice(0, at).trim()) && /^[\p{L}\p{N}.,!?%:;)]*$/u.test(all.slice(at + core.length).trim()) ? m : l
}
/** Reads one line. Returns the text plus where each letter sits along the line (0..1). */
async function read(v: View, b: Box): Promise<Line | null> {
  const q = b.q, w = len(q[0], q[1]), h = len(q[0], q[3]); if (h < 4 || w < 3) return null
  const k = 48 / h, W = Math.min(3200, Math.max(16, Math.ceil(w * k)))
  const im = strip(v, b, w, h, W), T = Math.max(320, Math.ceil(W / 32) * 32), N = T * 48, t = new Float32Array(N * 3)
  for (let c = 0; c < 3; c++) for (let y = 0; y < 48; y++) for (let X = 0; X < W; X++) t[c * N + y * T + X] = im.data[(y * W + X) * 4 + 2 - c] / 127.5 - 1
  const o = (await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, 48, T]) }))[rec.outputNames[0]], [, S, C] = o.dims as number[], p = o.data as Float32Array
  const chars: { c: string; at: number }[] = []; let last = 0, conf = 0
  for (let s = 0; s < S; s++) {
    let b = 0, bv = -1; for (let c = 0; c < C; c++) { const v = p[s * C + c]; if (v > bv) { bv = v; b = c } }
    if (b && b !== last) { chars.push({ c: dict[b] ?? '', at: Math.min(1, (s + 0.5) / S * T / W) }); conf += bv }
    last = b
  }
  if (!chars.length) return null
  const [o0, r, , d] = q, to = (u: number, y: number) => { const n = b.bend ? 0.5 + midOf(b, u) + (y - 0.5) * tallOf(b, u) : y; return inPicture(v, { x: o0.x + (r.x - o0.x) * u + (d.x - o0.x) * n, y: o0.y + (r.y - o0.y) * u + (d.y - o0.y) * n }) }
  return { chars, conf: conf / chars.length, strip: im, to, sag: b.bend ? (p, q) => { const m = midOf(b, p), n = midOf(b, q); let d = 0; for (let i = 1; i < 12; i++) d = Math.max(d, Math.abs(midOf(b, p + (q - p) * i / 12) - m - (n - m) * i / 12)); return d } : undefined }
}

/** The lines most worth asking about: long ones, but not endless. */
const longest = (all: Box[]) => all.slice().sort((a, b) => Math.min(20, len(b.q[0], b.q[1]) / len(b.q[0], b.q[3])) - Math.min(20, len(a.q[0], a.q[1]) / len(a.q[0], a.q[3]))).slice(0, 3)
/** Do the lines run up and down? Only the ones long enough to have a direction get a say. */
function lying(all: Box[]) {
  let tall = 0, wide = 0; for (const { q } of all) { const xs = q.map(p => p.x), ys = q.map(p => p.y), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), a = len(q[0], q[1]), b = len(q[0], q[3]), l = Math.max(a, b); if (l < Math.min(a, b) * 1.8) continue; if (h > w) tall += l; else wide += l }
  return tall > wide * 2
}
/** Puts the corners in reading order for a box whose long side should lie flat. */
function upright(b: Box): Box { const q = b.q; let i = 0; for (let k = 1; k < 4; k++) { const e = (n: number) => { const p = q[n], r = q[(n + 1) % 4]; return (r.x - p.x) - Math.abs(r.y - p.y) }; if (e(k) > e(i)) i = k } return { ...b, bend: null, size: [1, 0], q: [q[i], q[(i + 1) % 4], q[(i + 2) % 4], q[(i + 3) % 4]] } }
/** The corners of a line in the picture, for showing where it is. */
const outline = (v: View, b: Box): Quad => { const [o, r, , d] = b.q, P = (u: number, y: number) => { const n = b.bend ? 0.5 + midOf(b, u) + (y - 0.5) * tallOf(b, u) : y; return inPicture(v, { x: o.x + (r.x - o.x) * u + (d.x - o.x) * n, y: o.y + (r.y - o.y) * u + (d.y - o.y) * n }) }; return [P(0, 0), P(1, 0), P(1, 1), P(0, 1)] }

let line: Promise<void> = Promise.resolve()
self.onmessage = (e: MessageEvent) => { const m = e.data; if (m.t === 'stop') off.add(m.id); else if (m.t === 'read') line = line.then(() => work(m)); else void work(m) }

async function work(m: any) {
  let own: OffscreenCanvas | null = null; const go = () => still(m.id)
  try {
    if (m.t === 'init') { root = m.root; lite = m.lite; if (m.careful) ort.env.wasm.numThreads = 1; await load(); self.postMessage({ t: 'ready' }); return }
    if (m.t === 'read') {
      await load(); await go()
      const bm = m.bitmap as ImageBitmap | Pixels; let c: Source
      if ('px' in bm) c = bm; else { const [k, x] = canvas(bm.width, bm.height); x.fillStyle = '#fff'; x.fillRect(0, 0, bm.width, bm.height); x.drawImage(bm, 0, 0); bm.close(); c = own = k }
      const [fw, fh] = sizeOf(c), A: Area = m.area ?? { x: 0, y: 0, w: fw, h: fh }, big = Math.max(A.w, A.h), cap = lite ? 1280 : 1536
      let told = 0; const tell = (p: number) => { if (p > told + 0.004) { told = p; self.postMessage({ t: 'progress', id: m.id, part: Math.min(1, p) }) } }
      // Small pictures are enlarged a little, large ones shrunk only so far that tiny text survives.
      const scale = big < 640 ? Math.min(2, 960 / big) : Math.max(0.45, Math.min(1, cap * 1.6 / big)), FIND = 0.35
      let v = viewOf(c, 0), R = A, f = await findText(v, R, scale, cap, p => tell(p * FIND), go), all = linesOf(f, R), known = new Map<Box, Line | null>()
      const turned = async () => { const n = new Map<Box, Line | null>(); let sure = 0, all2 = 0; for (const b of longest(all)) { const l = await readWhole(v, b); n.set(b, l); const w = l?.chars.length ?? 1; sure += (l?.conf ?? 0) * w; all2 += w } known = n; return sure / Math.max(1, all2) }
      if (all.length) {
        // A page lying on its side has nearly all its lines standing up. Which way is up only shows when reading.
        const side = lying(all)
        if (side) {
          const flat = viewOf(c, 0), few = longest(all), quarter = async (r: View['r']) => { v = viewOf(c, r); all = few.map(b => upright({ ...b, q: b.q.map(p => inView(v, inPicture(flat, p))) as Quad })); return turned() }
          const a = await quarter(1), b = await quarter(3), r = a > b ? 1 : 3; v = viewOf(c, r); R = areaIn(v, A); known.clear()
          f = await findText(v, R, scale, cap, p => tell(FIND + p * 0.15), go); all = linesOf(f, R)
        } else {
          const up = await turned()
          if (up < 0.86) {
            const [v0, all0, known0] = [v, all, known]
            v = viewOf(c, 2); all = linesOf({ ...f, map: f.map.slice().reverse() }, areaIn(v, A)); const down = await turned(); if (down < up + 0.08 || down < 0.75) { v = v0; all = all0; known = known0 }
          }
        }
      }
      all.sort((a, b) => a.q[0].y - b.q[0].y || a.q[0].x - b.q[0].x)
      self.postMessage({ t: 'boxes', id: m.id, quads: all.map(b => outline(v, b)) }); self.postMessage({ t: 'found', id: m.id, n: all.length })
      let batch: ReturnType<typeof splitRuns> = [], t0 = performance.now(), got = 0; const cost = (b: Box) => Math.max(320, len(b.q[0], b.q[1]) / Math.max(1, len(b.q[0], b.q[3])) * 48), total = all.reduce((n, b) => n + cost(b), 0) || 1, from = told
      for (const d of all) {
        await go()
        const l = known.has(d) ? known.get(d)! : await readWhole(v, d); if (l && l.conf > (l.chars.length < 2 && !/\w/.test(l.chars[0].c) ? 0.75 : 0.5)) batch.push(...splitRuns(l))
        got += cost(d); tell(from + (1 - from) * got / total)
        if (performance.now() - t0 > 150) { self.postMessage({ t: 'runs', id: m.id, runs: batch }); batch = []; t0 = performance.now() }
      }
      self.postMessage({ t: 'runs', id: m.id, runs: batch, done: true })
    }
  } catch (err) { if (!off.has(m.id)) self.postMessage({ t: 'error', id: m.id, message: String((err as Error).message ?? err) }) }
  finally { off.delete(m.id); if (m.bitmap && 'close' in m.bitmap) m.bitmap.close(); if (own) own.width = own.height = 0 } // a big photo takes 160 MB, so it isn't left lying around
}
