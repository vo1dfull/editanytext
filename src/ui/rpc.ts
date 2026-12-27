import type { Api, Match } from '../engine/api'
import type { Overrides, Patch, Quad, Style } from '../engine/types'

type Fn = (...a: any[]) => any
type Remote = { [K in keyof Api]: (...a: Parameters<Extract<Api[K], Fn>>) => Promise<Awaited<ReturnType<Extract<Api[K], Fn>>>> }

/** Asset folder, always relative to the page so the site can live anywhere. */
export const root = new URL('./', document.baseURI).href

type Call = (m: string, a: any[]) => Promise<any>
const quick = (ms: number) => new Promise<never>((_, no) => setTimeout(() => no(new Error('slow')), ms))

/** The engine away from the page, so nothing it does can make the page stutter. */
function away(): { call: Call; stop: () => void } {
  const w = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' }), wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; sid?: string }>(); let n = 0
  w.onmessage = e => { if ('p' in e.data) { const j = wait.get(e.data.p); if (j?.sid) heard(j.sid, e.data.part, e.data.stage); return } const p = wait.get(e.data.id); if (!p) return; wait.delete(e.data.id); 'e' in e.data ? p.no(new Error(e.data.e)) : p.ok(e.data.r) }
  w.onerror = e => { const err = new Error(e.message || 'The editor stopped working. Reload the page.'); for (const p of wait.values()) p.no(err); wait.clear() }
  return { stop: () => w.terminate(), call: (m, a) => new Promise((ok, no) => { const id = ++n; wait.set(id, { ok, no, sid: m === 'open' ? a[0] : undefined }); w.postMessage({ id, m, a }, a.filter(v => v instanceof ArrayBuffer)) }) }
}
/** The same engine inside the page, for browsers that can't draw anywhere else or that say they can and then draw nothing. */
async function here(): Promise<Call> { const { api } = await import('../engine/api'); return async (m, a) => { if (m === 'open') a[6] = (part: number, stage: string) => heard(a[0], part, stage); return (api as any)[m](...a) } }

let mode = ''
const call: Promise<Call> = (async () => {
  let w: ReturnType<typeof away> | null = null
  if (typeof OffscreenCanvas !== 'undefined') try { w = away(); if (await Promise.race([w.call('works', [root]), quick(20000)])) { mode = 'worker'; return w.call } } catch { /* then here */ }
  w?.stop() // or a slow one would go on next to the one in the page
  mode = 'page'; return here()
})()
export const engineAt = () => mode

export const engine = new Proxy({} as Remote, { get: (_, m: string) => async (...a: any[]) => {
  if (m !== 'open') { if (m === 'close') works.delete(a[0]); return (await call)(m, a) }
  const w = work(a[0]); if (w.over) { w.over = false; w.part = 0; w.from = performance.now() }
  w.going = true; const f = await call, t = performance.now()
  try { const r = await f(m, a), ms = performance.now() - t; if (ms > 60) usual += (Math.min(ms, 15000) - usual) * 0.3; w.part = 1; w.stage = 'done'; return r }
  finally { w.over = true; w.going = false; for (const g of w.on) g(); if (!w.on.size) works.delete(a[0]) }
} })

// How far a match has come -----------------------------------------------------------

interface Work { from: number; part: number; real: boolean; stage: string; over: boolean; going: boolean; on: Set<() => void> }
const works = new Map<string, Work>(); let usual = 1500 // ms a match tends to take on this device
const work = (sid: string) => { let w = works.get(sid); if (!w) works.set(sid, w = { from: performance.now(), part: 0, real: false, stage: '', over: false, going: false, on: new Set() }); return w }
const heard = (sid: string, part: number, stage: string) => { const w = works.get(sid); if (!w || w.over) return; w.real = true; w.part = Math.max(w.part, Math.min(0.98, part)); w.stage = stage; for (const g of w.on) g() }
/** Tells how a match is getting on, 0 to 1. When the engine says nothing, the usual time stands in for it, and that never reaches the end on its own. */
export function watch(sid: string, tell: (part: number, stage: string) => void): () => void {
  const w = work(sid); let told = -1
  const say = () => {
    if (!w.over && !w.real) w.part = Math.max(w.part, 0.97 * (1 - 1 / (1 + 1.5 * (performance.now() - w.from) / usual)))
    if (w.part > told) tell(told = w.part, w.stage); if (w.over) stop()
  }
  const t = setInterval(say, 60), stop = () => { clearInterval(t); w.on.delete(say); if (!w.going && !w.on.size && works.get(sid) === w) works.delete(sid) }
  w.on.add(say); say(); return stop
}

let begun: Promise<void> | null = null
/** The text reader is in. The rarer fonts wait for it, because reading comes first and both are big. */
let canRead = () => {}; const readable = new Promise<void>(r => canRead = r)
export const start = () => begun ??= engine.init(root).then(() => { void Promise.race([readable, new Promise(r => setTimeout(r, 30000))]).then(() => setTimeout(() => engine.more().catch(() => {}), 1500)) }).catch(e => { begun = null; throw e })

export type { Drawn } from '../engine/session'
export type { Match, Overrides, Patch, Quad, Style }

// Reading text ------------------------------------------------------------------

export interface Run { quad: Quad; text: string; conf: number }
/** Plain pixels, for browsers that can't draw a picture away from the page. */
export interface Pixels { px: Uint8ClampedArray; w: number; h: number }
type Job = { load?: (part: number) => void; progress?: (part: number) => void; boxes?: (q: Quad[]) => void; part: number; base: number; key: string; found?: (n: number) => void; slow?: () => void; runs: (r: Run[]) => void; gone?: () => boolean; ok: () => void; no: (e: Error) => void }
/** How far a reader got before it broke. The next one carries on from there, so the number never drops. */
let before = { key: '', part: 0, at: 0 }
let reader: Worker | null = null, jobs = new Map<number, Job>(), jn = 0, careful = false, quiet = 0, still = 0
/** A reader that failed doesn't get better, so the next one starts fresh and asks for as little as it can. */
function drop(e: Error) { clearTimeout(quiet); clearTimeout(still); reader?.terminate(); reader = null; careful = true; const l = [...jobs.values()]; jobs.clear(); for (const j of l) before = { key: j.key, part: j.part, at: performance.now() }; for (const j of l) j.no(e) }
/** Says so when it goes quiet, which a busy computer does too. Starts over after two minutes, and gives the careful one, which is slower, five. */
const listen = () => { clearTimeout(quiet); clearTimeout(still); if (!jobs.size) return; still = window.setTimeout(() => { for (const j of jobs.values()) j.slow?.() }, 12000); quiet = window.setTimeout(() => drop(new Error('The text reader stopped answering')), careful ? 300000 : 120000) }
export const small = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820

/** Gets the text reader going, so it is ready by the time there is something to read. */
export function wake() {
  if (reader) return
  reader = new Worker(new URL('../ocr/worker.ts', import.meta.url), { type: 'module' })
  reader.onmessage = e => {
    const m = e.data, j = jobs.get(m.id)
    listen(); if (m.t === 'error') return drop(new Error(m.message))
    if (m.t === 'ready') canRead()
    if (m.t === 'load') { for (const q of jobs.values()) q.load?.(m.part); return }
    if (!j) return
    if (m.t === 'progress') { const v = j.base + (1 - j.base) * Math.min(1, m.part); if (v > j.part) j.progress?.(j.part = v) }
    if (m.t === 'boxes') j.boxes?.(m.quads)
    if (m.t === 'found') j.found?.(m.n)
    if (m.t === 'runs') { j.runs(m.runs); if (m.done) { if (j.part < 1) j.progress?.(j.part = 1); jobs.delete(m.id); listen(); j.ok() } }
  }
  reader.onerror = e => drop(new Error(e.message || 'The text reader could not start'))
  reader.postMessage({ t: 'init', root, lite: small, careful })
}

/** Ends the reading of pages that are closed. The reader itself stays, because loading it again takes longer than what it still had to do. */
export function sweep() { for (const [id, j] of jobs) if (j.gone?.()) { jobs.delete(id); reader?.postMessage({ t: 'stop', id }); j.ok() } if (!jobs.size) listen() }

export function read(bitmap: ImageBitmap | Pixels, on: { load?: (part: number) => void; progress?: (part: number) => void; boxes?: (q: Quad[]) => void; found?: (n: number) => void; slow?: () => void; runs: (r: Run[]) => void; gone?: () => boolean }, area?: { x: number; y: number; w: number; h: number }): Promise<void> {
  wake()
  return new Promise((ok, no) => { const id = ++jn, key = [...('px' in bitmap ? [bitmap.w, bitmap.h] : [bitmap.width, bitmap.height]), ...(area ? [area.x, area.y, area.w, area.h] : [])].join(), base = before.key === key && performance.now() - before.at < 3000 ? before.part : 0; before.key = ''; jobs.set(id, { ...on, ok, no, part: base, base, key }); reader!.postMessage({ t: 'read', id, bitmap, area }, 'px' in bitmap ? [] : [bitmap]); listen() })
}
