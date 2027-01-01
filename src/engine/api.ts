import { FontBook } from './fonts'
import { works } from './surface'
import { erase, painted } from './erase'
import { Session, pageStyle, renderNew, type Page } from './session'
import type { Face, FitResult, Overrides, Patch, Quad, Style } from './types'

let book: FontBook
const pages = new Map<string, Page>(), sessions = new Map<string, Session>()
const recent: Face[] = [] // fonts that matched before, tried first next time
let busy = 0 // matches going on right now
let drawn = 0 // when something was last drawn for somebody
let wanted = '' // only the newest request keeps running

export interface Match { faceKey: string; label: string; weight: number; italic: boolean; size: number; fill: number[]; match: number; textured: boolean; effects: string[]; options: { key: string; label: string; weight: number; italic: boolean; match: number }[]
  hurried?: boolean // there was no time to try everything, see `better`
  room?: Quad } // the inner edge of the sign or label the words stand in, in page pixels, only when it is sure
const sum = (r: FitResult, room?: Quad | null, hurried = false): Match => {
  const s = r.style, seen = new Set<string>(), options: Match['options'] = []
  for (const a of [{ face: s.face, match: r.match }, ...r.alternatives]) { const id = a.face.label + a.face.weight + a.face.italic; if (seen.has(id)) continue; seen.add(id); options.push({ key: a.face.key, label: a.face.label, weight: a.face.weight, italic: a.face.italic, match: a.match }) }
  return { faceKey: s.face.key, label: s.face.label, weight: s.face.weight, italic: s.face.italic, size: s.geom.size, fill: s.fill.map(Math.round), match: r.match, textured: r.textured, effects: [s.outline && 'outline', s.shadow && 'shadow', s.fill2 && 'gradient', s.geom.sigma > 0.6 && 'blur'].filter(Boolean) as string[], options: options.slice(0, 9), ...(room && { room }), ...(hurried && { hurried }) }
}
const put = (p: Page, a: Patch) => { for (let y = 0; y < a.h; y++) p.data.set(a.data.subarray(y * a.w * 4, (y + 1) * a.w * 4), ((a.y + y) * p.w + a.x) * 4) }
/** A second copy of one page to try things on, put back afterwards. Copying a whole big page for every letter typed is slow. */
let spare: { page: Page; id: string; busy: boolean } | null = null
const page = (id: string) => { const p = pages.get(id); if (!p) throw new Error('No such page'); return p }

export const api = {
  works,
  async init(root: string) { book = new FontBook(root + 'fonts/'); await book.init() },
  /** Gets the fonts warm while nobody is waiting, the common ones first, and steps aside whenever somebody is. */
  async more() { const rest = async () => { do await new Promise<void>(r => setTimeout(r, 4)); while (busy) }; await book.letters(rest); await book.warm(rest); await rest(); await book.everything(); await book.letters(rest); await book.warm(rest) },
  setPage(id: string, w: number, h: number, buf: ArrayBuffer, jpegQ: number) { if (spare?.id === id) spare = null; pages.set(id, { w, h, data: new Uint8ClampedArray(buf), jpegQ }) },
  dropPage(id: string) { if (spare?.id === id) spare = null; pages.delete(id) },
  put(id: string, p: Patch) { if (!p.w) return; put(page(id), p); if (spare?.id === id) { if (spare.busy) spare = null; else put(spare.page, p) } },
  want(sid: string) { wanted = sid },
  async open(sid: string, pid: string, quad: Quad, text: string, fonts: string[], names: string[], report?: (part: number, stage: string) => void): Promise<Match> {
    let far = -1; const tell = (part: number, stage: string) => { if (part > far) { far = part; report?.(Math.min(1, part), stage) } }
    const old = sessions.get(sid); if (old && old.text === text) { tell(1, 'done'); return sum(old.main, old.room, old.hurried) }
    tell(0, 'look')
    await book.init(); wanted = sid
    const tick = async () => { await new Promise<void>(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0) }); if (wanted !== sid) throw new Error('stale') }
    await tick()
    const own = fonts.map(k => book.faces.get(k)).filter(f => !!f) as Face[], named = names.flatMap(n => book.byName(n))
    await Promise.all(named.map(f => book.ensure(f).catch(() => {})))
    if (wanted !== sid) throw new Error('stale')
    const s = new Session(page(pid), quad, text, book)
    const kin = recent.slice(0, 1).flatMap(f => book.family(f)).filter(f => !f.italic && f.weight >= 300).slice(0, 8)
    await Promise.all(kin.map(f => book.ensure(f).catch(() => {})))
    if (wanted !== sid) throw new Error('stale')
    busy++; try { await s.open([...new Set([...own, ...named, ...recent, ...kin])], tick, tell); await s.widen() } finally { busy-- }
    sessions.set(sid, s)
    const f = s.main.style.face; if (s.main.match > 0.93 && f.src !== 'pdf') { const i = recent.indexOf(f); if (i >= 0) recent.splice(i, 1); recent.unshift(f); recent.length = Math.min(recent.length, 5) }
    tell(1, 'done'); return sum(s.main, s.room, s.hurried)
  },
  /** Looks again without the hurry, while the first match is already on screen, and steps aside whenever somebody types. Gives nothing when it found nothing closer. */
  async better(sid: string): Promise<Match | null> {
    const old = sessions.get(sid); if (!old?.hurried) return null
    wanted = sid; const tick = async () => { do await new Promise<void>(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0) }); while (performance.now() - drawn < 500 && wanted === sid && await new Promise<boolean>(r => setTimeout(() => r(true), 40))); if (wanted !== sid || sessions.get(sid) !== old) throw new Error('stale') }
    busy++; try { await tick(); const s = old.again(); await s.open([old.main.style.face], tick, undefined, 20000); await s.widen(); await tick(); old.hurried = false; if (s.main.match <= old.main.match + 0.02) return null; sessions.set(sid, s); return sum(s.main, s.room) } catch { return null } finally { busy-- }
  },
  has(sid: string) { return sessions.has(sid) },
  close(sid: string) { sessions.delete(sid) },
  async refit(sid: string, key: string) { const f = book.faces.get(key), s = sessions.get(sid)!; return sum(await s.refit(f!), s.room) },
  render(sid: string, text: string, o: Overrides) { drawn = performance.now(); return sessions.get(sid)!.render(text, o) },
  /** Same, but the texts right after it on the line move along when it gets longer or shorter. */
  async push(sid: string, pid: string, text: string, o: Overrides, after: string[]) {
    drawn = performance.now()
    const s = sessions.get(sid)!, fs = after.map(k => sessions.get(k)).filter(f => !!f) as Session[], first = await s.render(text, o), dx = Math.round(first.grow + (o.dx ?? 0)), p = page(pid)
    if (!fs.length || !dx) return { ...first, grow: 0 }
    if (!spare || spare.id !== pid || spare.busy) spare = { page: { ...p, data: p.data.slice() }, id: pid, busy: false }
    const mine = spare, t = mine.page; mine.busy = true; let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0
    const lay = (a: Patch) => { if (!a.w) return; put(t, a); x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, a.x + a.w); y1 = Math.max(y1, a.y + a.h) }
    try {
    for (const f of fs) lay(await f.render('', {}, { page: t }))
    const m = await s.render(text, o, { page: t }); lay(m)
    for (const f of fs) lay(await f.render(f.text, { dx }, { page: t, add: true }))
    const w = Math.max(0, x1 - x0), h = Math.max(0, y1 - y0), data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) { const i = ((y0 + y) * p.w + x0) * 4; data.set(t.data.subarray(i, i + w * 4), y * w * 4) }
    return { ...m, x: x0, y: y0, w, h, data, grow: dx }
    } finally { for (let y = y0; y < y1; y++) { const i = (y * p.w + x0) * 4; t.data.set(p.data.subarray(i, i + (x1 - x0) * 4), i) } mine.busy = false }
  },
  style(sid: string): Style { return pageStyle(sessions.get(sid)!) },
  /** A sensible look for new text when there is nothing in the picture to copy. */
  plain(pid: string, x: number, y: number): Style {
    const p = page(pid), i = (Math.min(p.h - 1, Math.max(0, Math.round(y))) * p.w + Math.min(p.w - 1, Math.max(0, Math.round(x)))) * 4, dark = p.data[i] * 0.3 + p.data[i + 1] * 0.59 + p.data[i + 2] * 0.11 < 128
    const face = book.faces.get('sys:Arial:400') ?? book.faces.get('lib:arimo:400')!
    return { face, geom: { x, y, angle: 0, size: Math.max(14, Math.round(p.h * 0.045)), sx: 1, skew: 0, track: 0, gap: 0, sigma: 0, gamma: 1 }, fill: dark ? [255, 255, 255] : [20, 20, 20], fill2: null, outline: null, shadow: null, lcd: 0, native: false }
  },
  async renderNew(pid: string, s: Style, text: string, o: Overrides) {
    const face = book.faces.get(o.faceKey ?? s.face.key) ?? s.face; await book.ensure(face)
    return renderNew(page(pid), { ...s, face, native: s.native && !o.faceKey }, text, o)
  },
  async fonts() { await book.init(); return [...book.faces.values()].filter(f => f.src !== 'pdf').map(f => ({ key: f.key, label: f.label, weight: f.weight, italic: f.italic })) },
  /** Takes away what is under the mask. When it needs the net it asks for it, and `healed` goes on with the answer. */
  heal(pid: string, mask: Uint8Array, x: number, y: number, w: number, h: number, words: Quad[] = []) { return erase(page(pid), mask, { x, y, w, h }, words) },
  healed(id: number, out: Float32Array | null) { return painted(id, out) },
  async addFont(id: string, label: string, buf: ArrayBuffer, src: 'pdf' | 'user', map?: Record<string, string>, space?: number, kern?: Record<string, number>) { return (await book.addFile(id, label, buf, src, map, space, kern)).key },
  addSystem(names: string[]) { for (const n of names) book.addSystem(n); return names.length },
}
export type Api = typeof api
