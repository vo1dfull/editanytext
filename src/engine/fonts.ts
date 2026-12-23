import type { Face } from './types'
import { boot } from './core'
import { clearLayouts, ready, touch } from './raster'
import { fontSet as set, surface } from './surface'

const fontSet = set!

interface LibFace { w: number; i: number; f: string; p?: [number, number]; q?: [number, number]; d?: string }
interface LibFont { id: string; name: string; tier: number; faces: LibFace[] }

// Fonts that come with Windows, macOS, iOS, Android and Office. They are only used when this device has them.
const SYSTEM = ['Segoe UI', 'Segoe UI Variable', 'Arial', 'Helvetica Neue', 'Helvetica', 'Calibri', 'Cambria', 'Candara', 'Consolas', 'Constantia', 'Corbel', 'Tahoma', 'Verdana', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Comic Sans MS', 'Impact', 'Franklin Gothic Medium', 'Bahnschrift', 'Aptos', 'Century Gothic', 'Garamond', 'Bookman Old Style', 'Book Antiqua', 'Palatino Linotype', 'Lucida Console', 'Lucida Sans Unicode', 'MS Sans Serif', 'Microsoft Sans Serif', 'Nirmala UI', 'Sitka Text', 'Cascadia Code', 'Cascadia Mono', 'Arial Black', 'Arial Narrow', 'Gill Sans MT', 'Rockwell', 'Tw Cen MT', 'Agency FB', 'Bodoni MT', 'Century', 'Century Schoolbook', 'Avenir', 'Avenir Next', 'Futura', 'Optima', 'Menlo', 'Monaco', 'SF Pro Text', 'SF Pro Display', 'SF Pro', 'Gill Sans', 'Baskerville', 'Didot', 'American Typewriter', 'Copperplate', 'Marker Felt', 'Chalkboard SE', 'Noteworthy', 'Roboto', 'Google Sans']
const LIGHT: Record<string, number[]> = { 'Segoe UI': [300, 350, 400, 600, 700, 900], 'Segoe UI Variable': [300, 400, 600, 700], Calibri: [300, 400, 700], Bahnschrift: [300, 400, 600, 700], Aptos: [300, 400, 600, 700, 800], 'Helvetica Neue': [300, 400, 500, 700], 'Avenir Next': [400, 500, 600, 700, 800], 'SF Pro': [400, 500, 600, 700, 800], 'SF Pro Text': [400, 500, 600, 700], 'SF Pro Display': [400, 500, 600, 700], 'Cascadia Code': [400, 600, 700], 'Cascadia Mono': [400, 600, 700] }
const ONE = new Set(['Impact', 'Arial Black', 'Franklin Gothic Medium', 'Lucida Console', 'Lucida Sans Unicode', 'Microsoft Sans Serif', 'MS Sans Serif', 'Marker Felt', 'Century', 'Agency FB'])


/** Changes whenever the font files do, so a browser never mixes an old index with a new pack. */
declare const __FONTS__: string

/** Free fonts drawn to replace well-known ones, letter for letter. */
const TWINS = [['Arial', 'Arimo', 'Helvetica', 'Liberation Sans'], ['Times New Roman', 'Tinos', 'Liberation Serif'], ['Courier New', 'Cousine', 'Liberation Mono'], ['Calibri', 'Carlito'], ['Cambria', 'Caladea'], ['Georgia', 'Gelasio'], ['Gill Sans MT', 'Gill Sans'], ['Century Schoolbook', 'Century'], ['Segoe UI', 'Segoe UI Variable']]
export class FontBook {
  faces = new Map<string, Face>()
  private src = new Map<string, () => Promise<ArrayBuffer>>()
  private loading = new Map<string, Promise<void>>()
  private loaded = new Set<string>()
  private base: Face[] = []
  private ready: Promise<void> | null = null
  constructor(private root: string) {}

  init() { return this.ready ??= this.load() }

  private async load() {
    const [list, pack] = await Promise.all([
      fetch(this.root + 'fonts.json?v=' + __FONTS__).then(r => r.json() as Promise<LibFont[]>),
      fetch(this.root + 'base.pack?v=' + __FONTS__).then(r => r.arrayBuffer()),
      boot(),
    ])
    const jobs: Promise<void>[] = []
    for (const f of list) for (const a of f.faces) {
      const face: Face = { key: `lib:${f.id}:${a.w}${a.i ? 'i' : ''}`, family: 'L ' + f.name, weight: a.w, italic: !!a.i, label: f.name, src: 'lib', tier: f.tier }
      this.faces.set(face.key, face)
      this.src.set(face.key, async () => a.p ? pack.slice(a.p[0], a.p[0] + a.p[1]) : a.q ? (await this.rest()).slice(a.q[0], a.q[0] + a.q[1]) : fetch(this.root + a.f).then(r => { if (!r.ok) throw new Error('font ' + a.f); return r.arrayBuffer() }))
      if (a.d) this.extra.set(face.key, this.root + a.d)
      if (a.p) jobs.push(this.ensure(face).then(() => { this.base.push(face) }, e => { console.warn(face.key, e) })) // one bad font must not stop the rest
    }
    this.system()
    await Promise.all(jobs); const at = new Map([...this.faces.keys()].map((k, i) => [k, i])); this.base.sort((a, b) => at.get(a.key)! - at.get(b.key)!)
    if (!this.base.some(f => f.src === 'lib')) throw new Error('The fonts could not be loaded')
  }
  private restP: Promise<ArrayBuffer> | null = null
  private rest() { return this.restP ??= fetch(this.root + 'rest.pack?v=' + __FONTS__).then(r => r.arrayBuffer()).catch(e => { this.restP = null; throw e }) }
  private all: Promise<void> | null = null
  /** The in-between weights. Fetched after the common ones so the first edit is not held up. */
  everything() {
    return this.all ??= (async () => {
      await this.init(); await this.rest()
      const add = [...this.faces.values()].filter(f => f.src === 'lib' && !f.italic && !this.base.includes(f))
      await Promise.all(add.map(f => this.ensure(f).then(() => { this.base.push(f) }, () => {})))
    })()
  }
  /** The first look at a font is slow, so take it while nobody is waiting. Stops for a moment after every few fonts. */
  async warm(rest: () => Promise<void>) { let t = performance.now(); for (const f of [...this.base]) { touch(f); if (performance.now() - t > 6) { await rest(); t = performance.now() } } }
  private drawn = new Set<string>()
  /** Has the letters of every font at hand before a photo is touched. */
  async letters(rest: () => Promise<void>) { let t = performance.now(); for (const f of this.bases(false)) { if (this.drawn.has(f.key)) continue; this.drawn.add(f.key); ready(f); if (performance.now() - t > 6) { await rest(); t = performance.now() } } }
  private extra = new Map<string, string>()

  private system() {
    const c = surface(4, 4).getContext('2d')!, probe = 'mmmmWgQiIl10@&'
    const base = (['monospace', 'serif'] as const).map(b => { c.font = `72px ${b}`; return [b, c.measureText(probe).width] as const })
    for (const n of SYSTEM) {
      const has = base.some(([b, w]) => { c.font = `72px "${n}", ${b}`; return Math.abs(c.measureText(probe).width - w) > 0.01 })
      if (has) this.addSystem(n, LIGHT[n] ?? (ONE.has(n) ? [400] : [400, 700]))
    }
  }

  addSystem(name: string, weights = [400, 700]) {
    if (this.faces.has(`sys:${name}:400`)) return
    for (const w of weights) for (const i of w === 400 || w === 700 ? [0, 1] : [0]) {
      const face: Face = { key: `sys:${name}:${w}${i ? 'i' : ''}`, family: name, weight: w, italic: !!i, label: name, src: 'sys', tier: 0 }
      this.faces.set(face.key, face); this.loaded.add(face.key)
      if ((w === 400 || w === 700 || w === 600) && (!i || w === 400)) this.base.push(face)
    }
    clearLayouts()
  }

  async addFile(id: string, label: string, data: ArrayBuffer, src: 'pdf' | 'user', map?: Record<string, string>, space?: number, kern?: Record<string, number>) {
    const face: Face = { key: `${src}:${id}`, family: `U ${id}`, weight: 400, italic: false, label, src, tier: 0, map, space, kern }
    const old = this.faces.get(face.key)
    if (old) { if (map) old.map = { ...old.map, ...map }; clearLayouts(); return old }
    const ff = new FontFace(face.family, data); await ff.load(); fontSet.add(ff)
    this.faces.set(face.key, face); this.loaded.add(face.key)
    if (src === 'user') this.base.push(face)
    return face
  }

  ensure(face: Face): Promise<void> {
    if (this.loaded.has(face.key)) return Promise.resolve()
    let p = this.loading.get(face.key)
    if (!p) {
      p = (async () => {
        const d = { weight: String(face.weight), style: face.italic ? 'italic' : 'normal' }
        const ff = new FontFace(face.family, await this.src.get(face.key)!(), d); await ff.load(); fontSet.add(ff)
        this.loaded.add(face.key)
      })()
      p.catch(() => this.loading.delete(face.key))
      this.loading.set(face.key, p)
    }
    return p
  }
  /** Hindi letters live in separate files. They are only fetched when the text needs them. */
  async ensureScript(face: Face) {
    const u = this.extra.get(face.key); if (!u) return
    this.extra.delete(face.key)
    const ff = new FontFace(face.family, await fetch(u).then(r => r.arrayBuffer()), { weight: String(face.weight), style: 'normal', unicodeRange: 'U+0900-097F, U+1CD0-1CF9, U+200C-200D, U+20A8, U+20B9, U+25CC, U+A830-A839, U+A8E0-A8FF' })
    await ff.load(); fontSet.add(ff); clearLayouts()
  }
  hasScript = (f: Face) => this.extra.has(f.key) || /devanagari|hind|mukta|poppins|baloo|kalam|nirmala/i.test(f.label)

  /** Nirmala repeats Segoe's Latin letters, so it only takes part for Indian scripts. */
  bases(complex = false) { return complex ? this.base : this.base.filter(f => f.label !== 'Nirmala UI' && f.label !== 'Noto Sans Devanagari') }
  /** The same design under another name, as close in weight as there is. */
  twins(face: Face): Face[] { const out: Face[] = []; for (const g of TWINS) if (g.includes(face.label)) for (const n of g) { if (n === face.label) continue; let b: Face | null = null; for (const f of this.faces.values()) if (f.label === n && f.italic === face.italic && f.src !== 'pdf' && (!b || Math.abs(f.weight - face.weight) < Math.abs(b.weight - face.weight))) b = f; if (b && Math.abs(b.weight - face.weight) <= 200) out.push(b) } return out }
  family(face: Face) { return [...this.faces.values()].filter(f => f.family === face.family && f.src === face.src) }
  /** Finds fonts by a name written in a PDF, such as ABCDEF+Calibri-Bold. */
  byName(n: string): Face[] {
    const s = n.replace(/^[A-Z]{6}\+/, ''), flat = s.toLowerCase().replace(/[^a-z0-9]/g, '')
    const bold = /bold|black|heavy|semibd|demi/i.test(s), it = /ital|obli/i.test(s)
    const same: Record<string, string> = { arial: 'arimo', helvetica: 'arimo', times: 'tinos', courier: 'cousine', calibri: 'carlito', cambria: 'caladea', georgia: 'gelasio' }
    const hit = [...this.faces.values()].filter(f => f.src !== 'pdf').filter(f => { const l = f.label.toLowerCase().replace(/[^a-z0-9]/g, ''); return l.length > 2 && (flat.startsWith(l) || Object.entries(same).some(([a, b]) => flat.startsWith(a) && l === b)) && f.italic === it && (f.weight >= 600) === bold })
    const longest = Math.max(0, ...hit.map(f => f.label.length)); return hit.filter(f => f.src === 'sys' || f.label.length >= longest - 6)
  }
}
