import type { Ask } from '../engine/erase'
import type { Patch, Quad } from '../engine/types'
import { engine, root } from './rpc'

/** Talks to the net that paints over things. It is only fetched once somebody takes the eraser. */
type Answer = { ok: boolean; out: Float32Array | null }
let w: Worker | null = null, n = 0, bad = 0
const wait = new Map<number, (a: Answer) => void>(), none: Answer = { ok: false, out: null }
export const eraser = { part: 0, state: 'off' as 'off' | 'loading' | 'on' | 'none', tell: () => {} }

/** It takes a lot of memory, so it is let go when nobody has erased anything for a while. Coming back takes a moment, not a download. */
let idle = 0
const relax = () => { clearTimeout(idle); idle = window.setTimeout(() => { if (wait.size || !w) return; w.terminate(); w = null; if (eraser.state !== 'none') eraser.state = 'off' }, 45000) }

function ask(m: object, move: Transferable[] = []): Promise<Answer> {
  if (!w) {
    w = new Worker(new URL('../erase/worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = e => { const m = e.data; if ('part' in m) { eraser.part = m.part; eraser.tell(); return } if (m.why) console.warn('Eraser:', m.why); wait.get(m.id)?.(m); wait.delete(m.id); relax() }
    w.onerror = () => { bad++; w?.terminate(); w = null; eraser.state = 'none'; for (const f of wait.values()) f(none); wait.clear() }
  }
  return new Promise(ok => { const id = ++n; wait.set(id, ok); w!.postMessage({ ...m, id, root }, move) })
}
/** Gets it ready while the brush is being picked. */
export function ready() {
  if (eraser.state === 'loading' || eraser.state === 'on' || bad > 1) return; eraser.state = 'loading'; eraser.part = 0
  void ask({}).then(a => { eraser.state = a.ok ? 'on' : 'none'; eraser.tell() })
}
export async function rub(pid: string, mask: Uint8Array, x: number, y: number, W: number, H: number, words: Quad[]): Promise<Patch> {
  let r: Patch | Ask = await engine.heal(pid, mask, x, y, W, H, words)
  while ('ask' in r) { const id: number = r.ask, a: Answer = bad > 1 ? none : await ask({ image: r.image, mask: r.mask }, [r.image.buffer, r.mask.buffer]); if (a.ok) eraser.state = 'on'; r = await engine.healed(id, a.out) }
  return r
}
