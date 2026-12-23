import url from './core.wasm?url'

/** The Rust side, see core/src/lib.rs. */
interface Core {
  memory: WebAssembly.Memory
  out(): number; raw(n: number): number; floats(which: number, n: number): number; soft_ptr(k: number): number
  cover(slot: number, w: number, h: number, x0: number, y0: number, bw: number, bh: number, ss: number, ch: number): void
  soft(dst: number, src: number, gamma: number, sigma: number): void
  master(rw: number, x0: number, w: number, h: number): number; master_bytes(): number; drop_masters(): void
  blank(slot: number, w: number, h: number): void; stamp(slot: number, id: number, x: number, y: number, kx: number, ky: number): void
  stamp_turned(slot: number, id: number, x: number, y: number, u: number, v: number, a: number, b: number, c: number, d: number, hu: number, hv: number): void
  tiny(rw: number, x0: number, w: number, h: number): number; drop_tiny(): void; sway(k: number, n: number, rx: number, ry: number, give: number): void
  mix(to: number, from: number, t: number): void
  halo(slot: number, amount: number, sigma: number): void
  blur(w: number, h: number, gamma: number, sigma: number): void
  region(k: number, w: number, h: number, chans: number, n: number, back: number): void
  target(w: number, h: number): void; alike(k: number, reg: number, around: number): void
  ramp(reg: number, top: number, bot: number, co: number, si: number, gx: number, gy: number): void
  explain(reg: number, f0: number, f1: number, f2: number, outline: number, shadow: number, grad: number, to: number): number
  keep(): void; slope(k: number, d: number): void; normal(n: number): void
}
export let core: Core
let ready: Promise<void> | null = null
export const boot = () => ready ??= (async () => {
  const r = await fetch(new URL(url, self.location.href)); if (!r.ok) throw new Error('Could not load the matcher')
  core = (await WebAssembly.instantiate(await r.arrayBuffer())).instance.exports as unknown as Core
})().catch(e => { ready = null; throw e })

export const out = (n: number) => new Float64Array(core.memory.buffer, core.out(), n)
export function floats(which: 0 | 1, a: Float32Array) { const p = core.floats(which, a.length); new Float32Array(core.memory.buffer, p, a.length).set(a); return p }
export function raw(a: ImageData | Int32Array) { const d = a instanceof Int32Array ? a : new Int32Array(a.data.buffer), p = core.raw(d.length); new Int32Array(core.memory.buffer, p, d.length).set(d) }

/** Remembers what is in each slot. The slot used longest ago is given away first. */
export class Slots {
  private keys: string[]; private used: number[]; private now = 0
  constructor(n: number) { this.keys = new Array(n).fill(''); this.used = new Array(n).fill(0) }
  get(key: string): [slot: number, fresh: boolean] {
    let i = this.keys.indexOf(key); const fresh = i < 0
    if (fresh) { i = 0; for (let k = 1; k < this.used.length; k++) if (this.used[k] < this.used[i]) i = k; this.keys[i] = key }
    this.used[i] = ++this.now; return [i, fresh]
  }
  nameOf(i: number) { return this.keys[i] }
  clear() { this.keys.fill('') }
}
