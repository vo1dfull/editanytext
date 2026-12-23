import { api } from './api'

self.onmessage = async (e: MessageEvent) => {
  const { id, m, a } = e.data
  try {
    if (m === 'open') { let told = 0, had = 0; a[6] = (part: number, stage: string) => { const now = performance.now(); if (part <= had || (now - told < 30 && part - had < 0.05)) return; told = now; had = part; self.postMessage({ p: id, part, stage }) } }
    const r = await (api as any)[m](...a), t: Transferable[] = r && r.data instanceof Uint8ClampedArray ? [r.data.buffer] : r && 'ask' in Object(r) ? [r.image.buffer, r.mask.buffer] : []
    ;(self as any).postMessage({ id, r }, t)
  } catch (err) { self.postMessage({ id, e: String((err as Error).message ?? err) }) }
}
