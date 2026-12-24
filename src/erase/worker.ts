import * as ort from 'onnxruntime-web/webgpu'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import mjsUrl from './ort/ort-wasm-simd-threaded.asyncify.mjs?url'

/** Paints the inside of a hole so it goes with what is around it. Runs LaMa (Apache 2.0) on the graphics chip, or on the processor of a strong computer. Pictures never leave the device. */

const phone = /iPhone|iPad|Android|Mobile/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const safari = /AppleWebKit/.test(navigator.userAgent) && !/Chrome\/|Chromium\//.test(navigator.userAgent)
for (const maximum of phone ? [16384, 8192, 4096] : [65536, 32768, 16384, 8192]) try { (self as any).__room = new WebAssembly.Memory({ initial: 256, maximum, shared: true }); break } catch { /* less, then */ }
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(mjsUrl, self.location.href).href }
ort.env.logLevel = 'error'

const MODEL = 34053820, WASM = 28747738, N = 512
let net: ort.InferenceSession | null = null, root = '', ready: Promise<boolean> | null = null

async function chip() { try { return !!await (navigator as any).gpu?.requestAdapter() } catch { return false } }
const load = () => ready ??= (async () => {
  const gpu = await chip(), cores = navigator.hardwareConcurrency || 4
  if (!gpu && (phone || safari || !self.crossOriginIsolated || cores < 6)) return false // it would take minutes
  ort.env.wasm.numThreads = gpu || safari || !self.crossOriginIsolated ? 1 : Math.min(8, cores - 2)
  let got = 0, told = 0
  // Kept on the device after the first time, because browsers soon throw files this big out of their own cache.
  const shelf = await self.caches?.open('eraser').catch(() => null), get = async (url: string) => {
    const old = await shelf?.match(url).catch(() => null); if (old) { const o = new Uint8Array(await old.arrayBuffer()); got += o.length; self.postMessage({ part: Math.min(0.96, got / (MODEL + WASM)) }); return o }
    const r = await fetch(url); if (!r.ok || !r.body) throw new Error('Could not load the eraser'); const parts: Uint8Array[] = [], from = r.body.getReader(); let len = 0
    for (;;) { const { done, value } = await from.read(); if (done) break; parts.push(value); len += value.length; got += value.length; const now = performance.now(); if (now - told > 120) { told = now; self.postMessage({ part: Math.min(0.96, got / (MODEL + WASM)) }) } }
    const o = new Uint8Array(len); let at = 0; for (const p of parts) { o.set(p, at); at += p.length }
    if (o.length > 5e6) void shelf?.put(url, new Response(new Blob([o as BlobPart]))).catch(() => {}) // no room is fine too
    return o
  }
  const want = [new URL(root + 'models/eraser.onnx?v=' + MODEL, self.location.href).href, new URL(wasmUrl, self.location.href).href], [m, w] = await Promise.all(want.map(get));
  void shelf?.keys().then(ks => ks.forEach(k => { if (!want.includes(k.url)) void shelf.delete(k) })).catch(() => {})
  ort.env.wasm.wasmBinary = w.buffer as ArrayBuffer
  // The weights are stored small. The chip unpacks them as it goes, which costs no time and keeps 600 MB of memory free. A processor is faster when they are unpacked once, at the start.
  const o = (ep: string): ort.InferenceSession.SessionOptions => ({ executionProviders: [ep], graphOptimizationLevel: ep === 'webgpu' ? 'disabled' : 'all', extra: { session: { disable_quant_qdq: '1' } } })
  net = await ort.InferenceSession.create(m, o(gpu ? 'webgpu' : 'wasm'))
  // The first go sets everything up on the chip, so it is done before anybody waits for it.
  if (gpu) await paint(new Float32Array(N * N * 3), new Float32Array(N * N))
  self.postMessage({ part: 1 }); return true
})()

async function paint(image: Float32Array, mask: Float32Array) {
  const a = new ort.Tensor('float32', image, [1, 3, N, N]), b = new ort.Tensor('float32', mask, [1, 1, N, N]), r = await net!.run({ image: a, mask: b }), t = r[net!.outputNames[0]], d = (t.data as Float32Array).slice(); for (const x of [a, b, t]) x.dispose()
  for (let i = 0; i < d.length; i += 997) if (!Number.isFinite(d[i])) throw new Error('The eraser painted nothing'); return d
}

let line: Promise<unknown> = Promise.resolve()
self.onmessage = e => {
  const m = e.data; if (m.root) root = m.root
  line = line.then(async () => {
    try { const ok = await load(); if (!m.image) return void self.postMessage({ id: m.id, ok }); const out = ok ? await paint(m.image, m.mask) : null; self.postMessage({ id: m.id, ok, out }, { transfer: out ? [out.buffer] : [] }) }
    catch (x) { if (!net) ready = null; self.postMessage({ id: m.id, ok: false, out: null, why: String((x as Error).message ?? x) }) }
  })
}
