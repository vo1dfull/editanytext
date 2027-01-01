import '@fontsource/instrument-sans/latin-400.css'
import '@fontsource/instrument-sans/latin-500.css'
import '@fontsource/instrument-sans/latin-600.css'
import { surface } from '../engine/surface'
import type { Pt } from '../engine/types'
import type { Edited } from '../pdf'
import { $, choice, dialog, h, hex, icon, rgb, stepper, toggle } from './dom'
import { type Item, type Page, type Rect, Doc, bounds, cover, crop, height, hits, sidOf, take, turn, uid, width } from './doc'
import { Editor } from './edit'
import { blobOf, load, loadImage, toCanvas } from './files'
import { eraser, ready, rub } from './eraser'
import { type Quad, type Run, engine, engineAt, read, root, small, start, sweep, wake } from './rpc'
import { Sizer } from './size'
import { ACC, DESK, INK, Stage } from './stage'
import { bar, fx } from './wait'

type Tool = 'text' | 'add' | 'erase' | 'hide' | 'crop'
const TOOLS: [Tool, string, string, string][] = [
  ['text', 'Text', 't', '<path d="M5.500 8V5.500h13V8M12 5.500v13M9.500 18.500h5"/>'],
  ['add', 'Add', 'a', '<path d="M12 5.500v13M5.500 12h13"/>'],
  ['erase', 'Erase', 'e', '<path d="m13.200 5.300 5.500 5.500a1.700 1.700 0 0 1 0 2.400l-5.300 5.300H9.200l-3.900-3.900a1.700 1.700 0 0 1 0-2.400l5.500-6.900a1.700 1.700 0 0 1 2.400 0ZM8.700 9.300l6.700 7M13 18.500h6"/>'],
  ['hide', 'Hide', 'h', '<path d="M4.500 4.500l15 15M9.800 6.300A9 9 0 0 1 12 6c5 0 8 4.300 8.700 6-.3.700-1 1.900-2.200 3M6.700 8C4.800 9.300 3.700 11.100 3.300 12c.7 1.700 3.700 6 8.700 6 1.600 0 3-.4 4.100-1M10 10.200a2.700 2.700 0 0 0 3.800 3.800"/>'],
  ['crop', 'Crop', 'c', '<path d="M7.500 3.500v13h13M3.500 7.500h13v13"/>'],
]
/** The name lives in index.html and everything takes it from there. */
const NAME = document.querySelector<HTMLMetaElement>('meta[name=application-name]')!.content, SAMPLE = 'kite derby.png'

const stage = new Stage($('stage'), $<HTMLCanvasElement>('pic'), $<HTMLCanvasElement>('over'))
const ed = new Editor(stage, $<HTMLInputElement>('type'))
let doc!: Doc, tool: Tool = 'text', saving = false, busyText = '', hover: Item | null = null, filter = ''
let boxing = false, drag: Rect | null = null, start0: Pt | null = null, asking: Quad | null = null, picking = false, words = false, lost = false
let caretOn = true, caretT = 0, grab: 'text' | 'move' | 'size' | null = null, grab0 = { x: 0, y: 0, dx: 0, dy: 0, i: 0 }
let brush = small ? 26 : 34, stroke: Pt[] = [], cleaning = false, pointer: Pt | null = null
let hideHow: 'blocks' | 'blur' | 'solid' = 'blocks', hideColor = INK
let frame: Rect | null = null, ratio = 0, handle = '', frame0: Rect | null = null
const touch = () => matchMedia('(pointer: coarse)').matches
const sizer = new Sizer(ed, stage, getComputedStyle(document.body).fontFamily, touch); ed.busy = () => sizer.on

// Messages -----------------------------------------------------------------------
document.documentElement.classList.toggle('touch', touch())
let sayT = 0
const say = (t: string, bad = false) => { const e = $('say'); clearTimeout(sayT); e.textContent = t; e.classList.toggle('bad', bad); e.classList.toggle('on', !!t); if (t) sayT = window.setTimeout(() => e.classList.remove('on'), bad ? 6500 : 3200) }
ed.say = say
const oops = (x: unknown, t?: string) => { console.error(x); say(t ?? ((x as Error).message || 'Something went wrong'), true) }

// Waiting: one line of words with a bar, above the tools, whenever something takes a moment ---
let wait = bar(), fit = bar(), working = '', shown = false // shown: the line is still up, if only to finish
function work(label: string, part: number | null = null) {
  if (label) {
    // A line only ever moves forward, so a new kind of work gets a new one.
    const on = shown && label === working; if (!on && !(working.startsWith('Changing') && label.startsWith('Changing'))) wait = bar()
    working = label; shown = true; wait.set(part, label); if (!on) panel()
  } else if (working) { const w = wait; working = ''; void w.done().then(() => { if (!working && wait === w) { shown = false; panel() } }) }
}
/** Back to whatever is still going on behind it. */
const rest = () => { if (stage.page?.state === 'reading' && !busyText) work(doc.kind === 'pdf' ? 'Reading this page' : 'Reading your photo'); else work('') }
ed.work = (t, part) => t ? work(t, part) : rest()
ed.onpart = (e, part) => { if (ed.cur === e) { fit.set(part, 'Matching the style'); fx.match(ed.box(), part); stage.redraw() } }
ed.onland = q => { fx.reveal(q); stage.redraw() }
const quadOf = (r: Rect): Quad => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }]
/** Marks on the picture belong to one page, so they start over with it. */
function calm(p?: Page | null) { fx.scan(p?.state === 'reading'); fx.match(null); fx.busy(null); stage.redraw() }

// Opening ------------------------------------------------------------------------
/** Finishes the last change, but doesn't wait for ever: one that is stuck can't stand in the way. False when it isn't in the picture. */
const kept = () => Promise.race([ed.finish().then(() => !ed.pending, () => false), new Promise<boolean>(r => setTimeout(r, 8000, false))])
let opening = 0 // counts the files that were asked for, only the last one gets to open
async function openFile(f: File | Blob, name = f instanceof File ? f.name : NAME + '.png') {
  const ok = await kept()
  if ((doc.unsaved || (!ok && !doc.sample)) && !await dialog({ title: 'Open this instead?', body: 'Your changes to the current file are not saved yet.', yes: 'Open it', no: 'Go back' })) return
  const n = ++opening; busyText = `Opening ${name}`; work(busyText); panel(); say(''); let gaveUp = false
  try {
    const l = await load(f, name, async again => { if (n !== opening) return null; const a = await dialog({ title: again ? 'That password didn’t work' : 'This PDF has a password', body: 'It is only used here, to unlock the file.', field: { type: 'password', label: 'Password' }, yes: 'Unlock' }); gaveUp = a === null; return a })
    if (n !== opening) { l.show?.close(); l.read?.close(); l.pdf?.close(); return }
    const d = new Doc(name, l.kind, l.pdf ?? null, l.pdf?.pages ?? 1); use(d)
    if (l.pdf) await turnTo(0); else { const p = d.add(0, l.w, l.h, l.px!, l.jpegQ, l.copy); busyText = ''; panel(); stage.show(p, true, l.show); chrome(); void readPage(p, l.read) }
    if (l.shrunk) say('That picture is huge, so it was scaled down a little to stay quick.')
  } catch (x) { if (n === opening && !gaveUp && !/destroy|terminat/i.test(String((x as Error).message))) oops(x, /password|encrypt/i.test(String(x)) ? 'That PDF could not be unlocked.' : /PDF/i.test((x as Error).name ?? '') || /Invalid PDF/i.test(String(x)) ? 'That PDF is damaged and could not be opened.' : undefined) }
  if (n !== opening) return
  busyText = ''; if (doc.page?.state !== 'reading') work(''); if (doc.page) panel(); else front()
}
/** Back to the front page. */
async function goHome() {
  if (busyText) return; const d = doc, ok = await kept()
  if ((doc.unsaved || (!ok && !doc.sample)) && !await dialog({ title: 'Close without saving?', body: 'Your changes will be lost.', yes: 'Close', no: 'Keep editing' })) return
  if (busyText || doc !== d) return; say(''); front() // unless another file came in meanwhile
}
/** The front page: nothing is open. An empty file stands in, so the rest never has to ask. */
function front() { use(new Doc('', 'png', null, 0, true)); stage.show(null); panel() }
function use(d: Doc) {
  doc?.close(); doc = d; ed.swap(d); sizer.clear(); cleaning = false; stroke = []; eraser.tell = () => {}; hover = null; saving = false; asking = null; frame = null; filter = ''; boxing = words = lost = false; tune = ''; whole = false; stage.scrolls = d.kind === 'pdf'
  d.onpaint = (p, r) => { if (stage.page === p) { stage.paint(r); stage.redraw() } }
  d.onchange = () => { chrome(); panel() }
  if (tool !== 'text') setTool('text'); document.title = d.name ? `${d.name} · ${NAME}` : TITLE; $('file').textContent = d.name; if (working && !busyText) work(''); calm(); chrome()
}
const TITLE = document.title

async function turnTo(i: number) {
  if (i < 0 || i >= doc.pages.length) return
  await ed.finish(); await ed.settled(); const d = doc; d.at = i; hover = null; frame = null; asking = null; const had = d.pages[i]; calm(had)
  if (had) { if (had.state !== 'reading' && working) work(''); else if (had.state === 'reading') work('Reading this page'); stage.show(had); chrome(); panel(); return }
  busyText = `Opening page ${i + 1}`; work(busyText); chrome(); panel()
  try {
    const r = await d.pdf!.page(i + 1, small ? 5e6 : 1.4e7); if (doc !== d) return
    const c = r.canvas, p = d.add(i, c.width, c.height, c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data, 0)
    c.width = 0; p.fonts = r.fonts
    p.ready = start().then(() => Promise.all(r.fonts.map(async f => { if (f.data) try { await engine.addFont(f.id, clean(f.name), f.data, 'pdf', f.map, f.space, f.kern) } catch { /* a broken embedded font just means looking further */ } })))
    p.items = r.texts.map(t => ({ id: uid(), quad: t.quad, orig: t.text, text: t.text, box: t.quad, ov: {}, under: null, after: null, font: t.font }))
    if (d.at === i) { busyText = ''; panel(); stage.show(p) }
    if (p.items.length < 3) void readPage(p); else p.state = 'ready'
    d.trim()
  } catch (x) { if (doc !== d) return; oops(x, `Page ${i + 1} could not be opened.`) }
  busyText = ''; if (doc === d && d.page?.state !== 'reading') work(''); chrome(); panel()
}
const clean = (n: string) => n.replace(/^[A-Z]{6}\+/, '').replace(/[-_,]/g, ' ').replace(/PSMT|MT$|PS$/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim() || 'The PDF’s own font'

const item = (r: Run): Item => ({ id: uid(), quad: r.quad, orig: r.text, text: r.text, box: r.quad, ov: {}, under: null, after: null })
const bitmap = async (p: Page) => typeof OffscreenCanvas === 'undefined' ? { px: p.px, w: p.w, h: p.h } : createImageBitmap(new ImageData(p.px as Uint8ClampedArray<ArrayBuffer>, p.w, p.h))
async function readPage(p: Page, bits?: ImageBitmap) {
  p.state = 'reading'; p.found = 0; p.why = ''; const d = doc, n = ++p.go, gone = () => d.pages[p.index] !== p || p.go !== n; sweep(); const mine = new Set<Item>(), seen = () => stage.page === p, label = doc.kind === 'pdf' ? 'Reading this page' : 'Reading your photo'; let got: Item[] = [], real = false
  if (seen()) { fx.scan(true); stage.redraw(); if (!busyText) work(label) }
  // Lines may sit close together, so only skip what the person has already changed or boxed.
  // Results go under whatever the person already changed while reading was still going.
  const add = (rs: Run[]) => { got = rs.map(item).filter(i => !p.items.some(o => !mine.has(o) && hits(bounds(o.box), inset(bounds(i.box))))); for (const i of got) mine.add(i); p.items = [...p.items, ...got].sort(order); if (stage.page === p) { stage.redraw(); if (!ed.cur && !saving && tool === 'text') panel() } }
  const far = (v: number) => { if (seen()) { fx.progress(v); work(label, v) } }
  for (let go = 0; go < 2; go++) try {
    const w = p.w, H = p.h
    const b = (!go && bits) || await bitmap(p); if (gone()) { if ('close' in b) b.close(); return }
    await read(b, { gone,
      load: v => { p.load = v; if (seen()) work(v < 1 ? 'Getting ready' : label, v < 1 ? v : null) },
      progress: v => { real = true; far(v) }, boxes: q => { if (seen() && p.w === w && p.h === H) { fx.boxes(q); stage.redraw() } },
      slow: () => { if (seen() && !busyText) say('Still working on it. A slow connection or a busy computer makes this take longer.') },
      found: n => { p.load = 1; p.found = n; if (seen() && !real) work(label, 0.05) }, runs: r => { if (p.w === w && p.h === H) { add(r); if (!real) far(p.found ? Math.min(1, got.length / p.found) : 0.1) } },
    })
    if (gone()) return; p.state = 'ready'; break
  } catch (x) { // the second go starts a fresh, more careful reader, so what the first one found makes way
    if (gone()) return; console.error(x); if (go) { p.state = 'failed'; p.why = String((x as Error).message ?? '').slice(0, 140) } else { p.items = p.items.filter(i => !mine.has(i) || ed.cur?.item === i); mine.clear(); p.found = 0 }
  }
  if (seen()) { fx.scan(false); stage.redraw(); if (!busyText) work('') } panelIdle()
}
const panelIdle = () => { if (!ed.cur && !saving && !asking) panel() }
const inset = (r: Rect): Rect => ({ x: r.x + r.w * 0.3, y: r.y + r.h * 0.3, w: r.w * 0.4, h: r.h * 0.4 })
const order = (a: Item, b: Item) => { const p = bounds(a.box), q = bounds(b.box), m = Math.min(p.h, q.h) * 0.5; return Math.abs(p.y + p.h / 2 - q.y - q.h / 2) > m ? p.y - q.y : p.x - q.x }

// Tools --------------------------------------------------------------------------
function setTool(t: Tool) {
  if (!doc?.page) return; void ed.finish(); tool = t; boxing = picking = words = lost = false; drag = null; asking = null; saving = false; hover = null; stroke = []
  frame = t === 'crop' ? { x: 0, y: 0, w: doc.page.w, h: doc.page.h } : null; ratio = 0
  if (t === 'erase' || t === 'hide') doc.prepare(doc.page); if (t === 'erase') ready()
  for (const b of $('tools').children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.t === t)); panel(); stage.redraw()
  if (frame) stage.fit() // the whole frame has to be in sight
}
const flat = (q: Quad, p: Pt) => { const [a, b, , d] = q, w = width(q) || 1, H = height(q) || 1; return { u: ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / w, v: ((p.x - a.x) * (d.x - a.x) + (p.y - a.y) * (d.y - a.y)) / H, w, H } }
const inside = (q: Quad, p: Pt, pad: number) => { const f = flat(q, p); return f.u > -pad && f.v > -pad && f.u < f.w + pad && f.v < f.H + pad }
function find(p: Pt, coarse = false): Item | null {
  const pad = (coarse ? 11 : 3) / stage.s; let best: Item | null = null, d = 1e18
  for (const i of doc.page?.items ?? []) if (inside(i.box, p, pad)) { const f = flat(i.box, p), e = inside(i.box, p, 0) ? width(i.box) * height(i.box) * 1e-6 : 1e6 + Math.hypot(Math.max(0, -f.u, f.u - f.w), Math.max(0, -f.v, f.v - f.H)); if (e < d) { d = e; best = i } }
  return best
}
/** The handle that moves the words: under the middle of the box, clear of the corners. On a long line it stays in sight. */
const grip = (): Pt | null => {
  if (!ed.cur?.ready) return null; const q = ed.box(), a = stage.at(q[3]), b = stage.at(q[2]), d = stage.at(q[0]), L = Math.hypot(b.x - a.x, b.y - a.y), H = Math.hypot(a.x - d.x, a.y - d.y) || 1, m = 20, lo = m - a.x, hi = stage.W - stage.pad.r - m - a.x, x = b.x - a.x
  const t = L > 60 && x > L * 0.5 ? Math.max(Math.min(0.12, 30 / L), Math.min(1 - Math.min(0.12, 30 / L), Math.max(lo / x, Math.min(hi / x, 0.5)))) : 0.5, off = sizer.pad(q) + 21
  return { x: a.x + x * t + (a.x - d.x) / H * off, y: a.y + (b.y - a.y) * t + (a.y - d.y) / H * off }
}
const onGrip = (p: Pt, e: PointerEvent) => { const g = grip(), s = stage.at(p); return !!g && Math.hypot(s.x - g.x, s.y - g.y) < (e.pointerType === 'touch' ? 23 : 14) }
const onEdge = (p: Pt, e: PointerEvent) => sizer.hit(p, e.pointerType === 'touch', q => find(q))
/** On the picture, or so close to it that it must be meant. */
const near = (p: Pt, px = 0) => { const g = doc.page, m = px / stage.s; return p.x >= -m && p.y >= -m && p.x <= g.w + m && p.y <= g.h + m }
const clampRect = (a: Pt, b: Pt, p: Page): Rect => { const x = Math.max(0, Math.round(Math.min(a.x, b.x))), y = Math.max(0, Math.round(Math.min(a.y, b.y))); return { x, y, w: Math.min(p.w, Math.round(Math.max(a.x, b.x))) - x, h: Math.min(p.h, Math.round(Math.max(a.y, b.y))) - y } }

function edit(i: Item, caret: 'all' | 'end' = 'all') {
  boxing = words = lost = false; asking = null; saving = false; hover = null; whole ||= touch() && stage.fitted; ed.begin(doc.page, i, { caret }); if (!ed.cur!.item.style) fx.match(i.box); stage.redraw()
  const n = ed.cur; setTimeout(() => { if (ed.cur === n && n) stage.reveal(ed.box(), touch() ? 30 : 13) }, touch() ? 320 : 0)
}
function addAt(p: Pt) {
  let near: Item | null = null, d = 1e18
  for (const i of doc.page.items) { if (!i.text) continue; const b = bounds(i.box), dx = Math.max(b.x - p.x, 0, p.x - b.x - b.w), dy = Math.max(b.y - p.y, 0, p.y - b.y - b.h), e = Math.hypot(dx, dy * 1.4); if (e < d) { d = e; near = i } }
  const H = near ? height(near.box) : 30, q: Quad = [{ x: p.x, y: p.y }, { x: p.x + H * 3, y: p.y }, { x: p.x + H * 3, y: p.y + H }, { x: p.x, y: p.y + H }]
  const box = q.map(v => ({ x: v.x, y: v.y - H / 2 })) as Quad
  ed.begin(doc.page, { id: uid(), quad: q, orig: '', text: '', box, ov: {}, under: null, after: null }, { fresh: true, from: near })
  const n = ed.cur; if (touch()) setTimeout(() => { if (ed.cur === n) stage.reveal(box, 24) }, 320)
}
async function boxed(r: Rect) {
  const d = doc, p = d.page; boxing = false; if (r.w < 4 || r.h < 4) return
  const m = Math.round(r.h * 0.35) + 4, area = clampRect({ x: r.x - m, y: r.y - m }, { x: r.x + r.w + m, y: r.y + r.h + m }, p); work('Reading that part'); fx.busy(quadOf(r)); stage.redraw()
  const got: Run[] = []; try { await read(await bitmap(p), { runs: q => got.push(...q), gone: () => d.pages[p.index] !== p }, area) } catch (x) { console.error(x) }
  if (doc?.page === p) { rest(); fx.busy(null) }
  const mine = got.filter(g => { const b = bounds(g.quad); return b.x + b.w / 2 > r.x && b.x + b.w / 2 < r.x + r.w && b.y + b.h / 2 > r.y && b.y + b.h / 2 < r.y + r.h }).map(item)
  if (!doc || doc.page !== p) return
  if (!mine.length) { asking = quadOf(r); panel(); stage.redraw(); return }
  p.items = [...p.items.filter(o => o.after || !mine.some(i => hits(inset(bounds(o.box)), bounds(i.box)))), ...mine].sort(order); say(`Found ${mine.length === 1 ? `“${mine[0].text}”` : mine.length + ' pieces of text'}`)
  if (mine.length === 1) edit(mine[0]); else { panel(); stage.redraw() }
}
/** The other words around the ones that go. */
const near2 = (l: Item[], more: Quad[], less: Quad[]) => { const m = more.map(bounds); return [...less, ...l.map(i => i.box).filter(q => { const b = bounds(q), c = b.x + b.w / 2, d = b.y + b.h / 2; return m.some(r => hits(b, r)) && !more.some(z => inside(z, { x: c, y: d }, 0) || inside(q, { x: (z[0].x + z[2].x) / 2, y: (z[0].y + z[2].y) / 2 }, 0)) })] }
/** A tap on a word is the same as rubbing over exactly that word. */
function wipe2(i: Item) {
  const q = i.box, was = brush, h = height(q), mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }); brush = h * stage.s; const done = clean2([mid(q[0], q[3]), mid(q[1], q[2])]); brush = was; return done
}
async function clean2(pts: Pt[]) {
  const own = doc, p = own.page, r = brush / stage.s / 2, xs = pts.map(q => q.x), ys = pts.map(q => q.y), at = (x: number, y: number) => { for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[i + 1] ?? a, u = b.x - a.x, v = b.y - a.y, t = Math.max(0, Math.min(1, ((x - a.x) * u + (y - a.y) * v) / (u * u + v * v || 1))); if (Math.hypot(a.x + u * t - x, a.y + v * t - y) <= r) return true } return false }
  // Nobody rubs exactly over a word. The words that were meant go from top to bottom, the ones that only got touched along the way stay whole.
  const more: Quad[] = [], less: Quad[] = [], core: Quad[] = [], X0 = Math.min(...xs) - r, Y0 = Math.min(...ys) - r, area = { x: X0, y: Y0, w: Math.max(...xs) + r - X0, h: Math.max(...ys) + r - Y0 }, near: { n: number; h: number; on(u: number, v: number): Pt; part: number[] }[] = []; let best = 0
  for (const i of p.items) {
    const q = i.box, h = height(q), n = Math.max(1, Math.round(width(q) / Math.max(3, h * 0.2))), on = (u: number, v: number) => ({ x: q[0].x + (q[1].x - q[0].x) * u + (q[3].x - q[0].x) * v, y: q[0].y + (q[1].y - q[0].y) * u + (q[3].y - q[0].y) * v })
    // A brush much smaller than the letters is meant for details, so it is taken as it is.
    if (!hits(bounds(q), area) || r * 2 < h * 0.25) continue
    const raw = Array.from({ length: n }, (_, k) => { let c = 0; for (let v = 0.1; v < 0.95; v += 0.1) { const s = on((k + 0.5) / n, v); if (at(s.x, s.y)) c++ } return c / 9 })
    const part = raw.map((v, k) => { if (!v) return 0; let c = 0, m = 0; for (let d = -3; d <= 3; d++) if (raw[k + d]) { c += raw[k + d]; m++ } return c / m }); best = Math.max(best, ...part); near.push({ n, h, on, part })
  }
  const enough = Math.max(0.12, Math.min(0.6, best * 0.7))
  if (best >= 0.15) for (const { n, h, on, part } of near) {
    if (!part.some(v => v) && ![0.02, 0.98].some(v => part.some((_, k) => { const s = on((k + 0.5) / n, v); return at(s.x, s.y) }))) continue
    // Ends fall between two letters: where there is the least going on.
    const cut = (u: number) => { if (u <= 0 || u >= 1) return u; const L = n * 0.2 * h, lum = (z: Pt) => { const i = (Math.max(0, Math.min(p.h - 1, Math.round(z.y))) * p.w + Math.max(0, Math.min(p.w - 1, Math.round(z.x)))) * 4; return p.px[i] * 0.3 + p.px[i + 1] * 0.59 + p.px[i + 2] * 0.11 }, d = Math.max(1, h * 0.05) / L; let at = u, low = 1e9; for (let s = -9; s <= 9; s++) { const z = u + s * d; if (z < 0 || z > 1) continue; let lo = 255, hi = 0; for (let v = 0.12; v < 0.9; v += 0.04) { const l = lum(on(z, v)); if (l < lo) lo = l; if (l > hi) hi = l } const e = hi - lo + Math.abs(s) * 3; if (e < low) { low = e; at = z } } return at }
    let from = 0; const u1 = 1 / (n * 0.2 * h), slab = (a: number, b: number, v0: number, v1: number) => [on(a, v0), on(b, v0), on(b, v1), on(a, v1)] as Quad
    for (let k = 0; k < n;) { if (part[k] < enough) { k++; continue } let e = k; while (e < n && part[e] >= enough) e++; const a = Math.max(from, cut(k / n)), b = Math.max(a, cut(e / n)); if (a > from) less.push(slab(from, a, 0, 1)); const s = slab(a > 0 ? a : -0.15 * h * u1, b < 1 ? b : 1 + 0.15 * h * u1, -0.08, 1.1); more.push(s); core.push(slab(a, b, 0, 1)); for (const z of s) { xs.push(z.x); ys.push(z.y) } from = b; k = e }
    if (from < 1) less.push(slab(from, 1, 0, 1))
  }
  const a = clampRect({ x: Math.min(...xs) - r - 1, y: Math.min(...ys) - r - 1 }, { x: Math.max(...xs) + r + 1, y: Math.max(...ys) + r + 1 }, p)
  if (a.w < 1 || a.h < 1) { stroke = []; return }
  cleaning = true; fx.busy(quadOf(a)); stage.redraw(); const say = () => eraser.state === 'loading' && eraser.part < 1 ? work('Getting the eraser ready', eraser.part) : work('Erasing'); say(); eraser.tell = say
  try {
    const c = surface(a.w, a.h), x = c.getContext('2d')!; line(x, pts.map(q => ({ x: q.x - a.x, y: q.y - a.y })), r * 2); const paint = (l: Quad[]) => { for (const q of l) { x.beginPath(); for (const z of q) x.lineTo(z.x - a.x, z.y - a.y); x.fill() } }; if (more.length) { x.globalCompositeOperation = 'destination-out'; paint(less); x.globalCompositeOperation = 'source-over'; paint(more); x.globalCompositeOperation = 'destination-out'; paint(near2(p.items, more, less)); x.globalCompositeOperation = 'source-over'; paint(core) }
    const d = x.getImageData(0, 0, a.w, a.h).data, m = new Uint8Array(a.w * a.h); for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 100 ? 1 : 0
    gaps(m, a.w, a.h, r, less.map(q => bounds(q.map(z => ({ x: z.x - a.x, y: z.y - a.y })) as Quad)))
    const patch = await rub(p.id, m, a.x, a.y, a.w, a.h, p.items.map(i => i.box))
    const gone = (i: Item) => { const b = bounds(i.box); let n = 0, k = 0; for (let v = 0.1; v < 1; v += 0.2) for (let u = 0.02; u < 1; u += 0.04) { const X = Math.floor(b.x + b.w * u - a.x), Y = Math.floor(b.y + b.h * v - a.y); n++; if (X >= 0 && Y >= 0 && X < a.w && Y < a.h && m[Y * a.w + X]) k++ } return k / n > 0.5 }
    if (patch.w && doc === own) doc.edit(p, [{ patch }], p.items.filter(i => !gone(i)))
  } catch (x) { if (doc === own) oops(x, 'That could not be cleaned up.') }
  if (doc !== own) return
  eraser.tell = () => {}; cleaning = false; stroke = []; fx.busy(null); rest(); stage.redraw()
}
/** Narrow slits left between two strokes of a scribble were meant to go as well. `less` are words that stay. */
function gaps(m: Uint8Array, w: number, h: number, r: number, less: Rect[]) {
  const z = Math.max(1, Math.ceil(r / 12)), W = Math.ceil(w / z), H = Math.ceil(h / z), R = Math.max(1, Math.round(r * 0.8 / z)), P = R + 1, A = W + 2 * P, B = H + 2 * P, k = new Uint8Array(A * B)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) k[(y + P) * A + x + P] = m[Math.min(h - 1, y * z) * w + Math.min(w - 1, x * z)]
  const wide = (s: Uint8Array) => { const o = new Uint8Array(A * B), d: number[] = []; for (let b = -R; b <= R; b++) { const s = Math.floor(Math.sqrt(R * R - b * b)); d.push(b, s) } for (let y = 0; y < B; y++) for (let x = 0; x < A; x++) if (s[y * A + x] && !(x && x < A - 1 && y && y < B - 1 && s[y * A + x - 1] && s[y * A + x + 1] && s[(y - 1) * A + x] && s[(y + 1) * A + x])) for (let q = 0; q < d.length; q += 2) { const Y = y + d[q]; if (Y >= 0 && Y < B) o.fill(1, Y * A + Math.max(0, x - d[q + 1]), Y * A + Math.min(A, x + d[q + 1] + 1)) } for (let i = 0; i < o.length; i++) if (s[i]) o[i] = 1; return o }
  const big = wide(k), back = wide(big.map(v => v ? 0 : 1)); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (((y / z) | 0) + P) * A + ((x / z) | 0) + P; if (!m[y * w + x] && big[i] && !back[i] && !less.some(q => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h)) m[y * w + x] = 1 }
}
function line(c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, pts: Pt[], w: number) {
  c.lineCap = c.lineJoin = 'round'; c.lineWidth = w; c.beginPath(); c.moveTo(pts[0].x, pts[0].y); for (const p of pts) c.lineTo(p.x, p.y); if (pts.length === 1) c.lineTo(pts[0].x + 0.01, pts[0].y); c.stroke()
}
function hideArea(r: Rect) {
  const p = doc.page; if (r.w < 3 || r.h < 3) return
  doc.edit(p, [{ patch: cover(p, r, hideHow, rgb(hideColor)) }], p.items.filter(i => !hits(inset(bounds(i.box)), r)))
}

// Crop frame
const HAND = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const spot = (f: Rect, k: string): Pt => ({ x: f.x + (k.includes('w') ? 0 : k.includes('e') ? f.w : f.w / 2), y: f.y + (k.includes('n') ? 0 : k.includes('s') ? f.h : f.h / 2) })
function shapeFrame(r: number) {
  ratio = r; const p = doc.page; if (r && frame) { let w = frame.w, H = w / r; if (H > p.h) { H = p.h; w = H * r } if (w > p.w) { w = p.w; H = w / r } const cx = frame.x + frame.w / 2, cy = frame.y + frame.h / 2; frame = { x: Math.max(0, Math.min(p.w - w, cx - w / 2)), y: Math.max(0, Math.min(p.h - H, cy - H / 2)), w, h: H } } panel(); stage.redraw()
}
/** What a drag from here would do to the frame. Nothing outside of it, so that moves the picture. */
function frameAt(p: Pt, coarse: boolean): string {
  const f = frame!, s = stage.at(p), a = stage.at(f), w = f.w * stage.s, H = f.h * stage.s, inn = s.x > a.x && s.x < a.x + w && s.y > a.y && s.y < a.y + H; let k = '', d = coarse ? 26 : 12; if (inn) d = Math.min(d, Math.max(6, Math.min(w, H) / 4))
  for (const n of HAND) { const q = stage.at(spot(f, n)), g = Math.hypot(q.x - s.x, q.y - s.y); if (g < d) { d = g; k = n } }
  return k || (!inn ? '' : f.w > doc.page.w - 1 && f.h > doc.page.h - 1 ? 'new' : 'move')
}
function dragFrame(p: Pt) {
  const pg = doc.page, f = frame0!, dx = p.x - start0!.x, dy = p.y - start0!.y
  if (handle === 'move') { frame = { ...f, x: Math.max(0, Math.min(pg.w - f.w, f.x + dx)), y: Math.max(0, Math.min(pg.h - f.h, f.y + dy)) }; return }
  let x0 = f.x, y0 = f.y, x1 = f.x + f.w, y1 = f.y + f.h; const min = Math.min(Math.max(8, 16 / stage.s), f.w, f.h)
  if (handle.includes('w')) x0 = Math.max(0, Math.min(x1 - min, x0 + dx)); if (handle.includes('e')) x1 = Math.min(pg.w, Math.max(x0 + min, x1 + dx))
  if (handle.includes('n')) y0 = Math.max(0, Math.min(y1 - min, y0 + dy)); if (handle.includes('s')) y1 = Math.min(pg.h, Math.max(y0 + min, y1 + dy))
  if (ratio) {
    let w = x1 - x0, H = y1 - y0; if (handle === 'n' || handle === 's') w = H * ratio; else if (handle === 'e' || handle === 'w') H = w / ratio; else if (w / H > ratio) w = H * ratio; else H = w / ratio
    const ax = handle.includes('w') ? x1 : x0, ay = handle.includes('n') ? y1 : y0, rw = handle.includes('w') ? ax : pg.w - ax, rh = handle.includes('n') ? ay : pg.h - ay, k = Math.min(1, rw / w, rh / H); w *= k; H *= k
    x0 = handle.includes('w') ? ax - w : ax; x1 = x0 + w; y0 = handle.includes('n') ? ay - H : ay; y1 = y0 + H
  }
  frame = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}
function applyCrop() {
  const p = doc.page; if (!frame || cleaning) return; const x = Math.round(frame.x), y = Math.round(frame.y), r = { x, y, w: Math.max(1, Math.min(p.w - x, Math.round(frame.w))), h: Math.max(1, Math.min(p.h - y, Math.round(frame.h))) }
  if (r.w === p.w && r.h === p.h) return setTool('text')
  doc.shape(p, s => crop(s, r)); stage.fit(false); setTool('text')
}
async function spin(how: 'left' | 'right' | 'flip' | 'flop') { const p = doc.page; doc.shape(p, s => turn(s, how)); stage.fit(false); frame = { x: 0, y: 0, w: p.w, h: p.h }; ratio = 0; panel(); if (how === 'left' || how === 'right') void readPage(p) }

stage.hands = {
  down(p, e) {
    if (saving) { saving = false; panel() }
    if (busyText || !doc.page || cleaning) return false
    start0 = p
    if (picking) return near(p)
    if (ed.cur) {
      if (onGrip(p, e)) { grab = 'move'; grab0 = { x: p.x, y: p.y, dx: ed.cur.ov.dx ?? 0, dy: ed.cur.ov.dy ?? 0, i: 0 }; return true }
      const g = onEdge(p, e); if (g) { grab = 'size'; sizer.down(g, p, e.pointerType === 'touch'); stage.el.style.cursor = sizer.cursor(g); return true }
      if (inside(ed.box(), p, 4 / stage.s)) { grab = 'text'; const i = ed.index(p); grab0.i = i; if (e.detail >= 3) ed.input.select(); else ed.input.setSelectionRange(i, i); ed.input.focus({ preventScroll: true }); blink(); return true }
    }
    if (tool === 'text') return near(p, boxing ? 14 : 4) && (boxing || (e.pointerType !== 'touch' && !find(p))) ? (drag = { x: p.x, y: p.y, w: 0, h: 0 }, true) : false
    if (tool === 'erase') { if (!near(p, brush / 2)) return false; ready(); stroke = [p]; pointer = p; stage.redraw(); return true }
    if (tool === 'hide') { if (!near(p, 14)) return false; drag = { x: p.x, y: p.y, w: 0, h: 0 }; return true }
    if (tool === 'crop' && frame) { handle = frameAt(p, e.pointerType === 'touch'); frame0 = { ...frame }; return !!handle }
    return false
  },
  move(p, e) {
    if (picking || !doc.page) return
    if (grab === 'size') { sizer.move(p, e.altKey); return }
    if (grab === 'move') { ed.set({ dx: grab0.dx + p.x - grab0.x, dy: grab0.dy + p.y - grab0.y }); return }
    if (grab === 'text') { const i = ed.index(p); ed.input.setSelectionRange(Math.min(i, grab0.i), Math.max(i, grab0.i), i < grab0.i ? 'backward' : 'forward'); stage.redraw(); return }
    if (tool === 'erase' && stroke.length) { for (const c of e.getCoalescedEvents?.() ?? []) stroke.push(stage.toPage(c)); stroke.push(p); pointer = p }
    else if (tool === 'crop' && handle) { if (handle === 'new') { const g = doc.page, r = clampRect(start0!, p, g), m = 24 / stage.s; if (r.w < Math.min(m, g.w / 2) || r.h < Math.min(m, g.h / 2)) frame = { ...frame0! }; else { if (ratio) { if (r.w / r.h > ratio) r.w = r.h * ratio; else r.h = r.w / ratio } frame = r } } else dragFrame(p)  } // too thin to be meant
    else if (drag) drag = clampRect(start0!, p, doc.page)
    stage.redraw()
  },
  up(p, e) {
    const g = grab; grab = null
    if (g === 'size' && !sizer.up() && ed.cur && sizer.twice(p, e.timeStamp)) sizer.nudge(0) // two taps on the border bring the old size back
    if (g) return
    if (picking) { picking = false; const pg = doc.page, x = Math.floor(p.x), y = Math.floor(p.y); if (x >= 0 && y >= 0 && x < pg.w && y < pg.h) { const i = (y * pg.w + x) * 4, c = [pg.px[i], pg.px[i + 1], pg.px[i + 2]] as [number, number, number]; if (ed.cur) ed.set({ fill: c }); else hideColor = hex(c) } panel(); if (ed.cur) ed.input.focus({ preventScroll: true }); return }
    if (tool === 'erase' && stroke.length) { const far = stroke.some(q => Math.hypot(q.x - stroke[0].x, q.y - stroke[0].y) * stage.s > 5), i = !far && find(p, e.pointerType === 'touch'); if (i) { stroke = []; cleaning = true; fx.busy(i.box); work('Erasing'); stage.redraw(); const d = doc; void (i.under || i.style || eraser.state === 'none' ? ed.wipe(doc.page, i) : ed.finish().then(() => { if (doc === d) return wipe2(i) })).then(() => { if (doc !== d) return; cleaning = false; fx.busy(null); rest(); stage.redraw() }) } else void clean2(stroke); return }
    if (tool === 'crop') { handle = ''; panel(); return }
    if (drag) { const r = drag; drag = null; if (tool === 'hide') hideArea(r); else if (Math.max(r.w, r.h) * stage.s > 8) { const d = doc; void ed.finish().then(() => { if (doc === d) void boxed(r) }) } else { this.tap(p, e) } stage.redraw() }
  },
  tap(p, e) {
    if (busyText || !doc.page) return
    if (picking) { picking = false; panel(); if (ed.cur) ed.input.focus({ preventScroll: true }); return }
    const on = p.x >= 0 && p.y >= 0 && p.x < doc.page.w && p.y < doc.page.h
    if (tool === 'text') { const i = find(p, e.pointerType === 'touch'); if (i) edit(i); else if (ed.cur) void ed.finish(); else if (boxing || tool !== 'text' || !on || doc.page.state !== 'ready' || home()) return; else { lost = true; panel() } }
    else if (tool === 'add' && on) { const i = find(p); if (i?.style) edit(i, 'end'); else if (ed.cur) void ed.finish(); else addAt(p) }
  },
  hover(p, e) {
    pointer = p && doc?.page && near(p, brush / 2) ? p : null; const el = stage.el; if (over !== !!p) { over = !!p; stage.redraw() } if (!p) sizer.hover(null)
    if (!p || !doc?.page || !e) { if (hover) { hover = null; stage.redraw() } if (tool === 'erase') stage.redraw(); return }
    let cur = '', edge: ReturnType<typeof onEdge> = null
    if (picking) cur = 'crosshair'
    else if (ed.cur && onGrip(p, e)) cur = 'move'
    else if (ed.cur && (edge = onEdge(p, e))) { cur = sizer.cursor(edge); hover = null }
    else if (ed.cur && inside(ed.box(), p, 4 / stage.s)) cur = 'text'
    else if (tool !== 'crop' && !near(p, tool === 'erase' ? brush / 2 : tool === 'hide' || boxing ? 14 : 4) && !find(p)) { cur = 'grab'; if (hover) { hover = null; stage.redraw() } }
    else if (tool === 'text' || tool === 'erase') { const i = find(p); if (i !== hover) { hover = i; clearTimeout(warmT); if (i && !ed.cur) warmT = window.setTimeout(() => { if (hover === i) ed.warm(doc.page, i) }, 110); stage.redraw() } cur = tool === 'erase' ? 'none' : i ? 'text' : 'crosshair' }
    else if (tool === 'crop' && frame) { const k = frameAt(p, false); cur = !k ? 'grab' : k === 'new' ? 'crosshair' : k === 'move' ? k : k + '-resize' }
    else cur = tool === 'add' ? 'text' : 'crosshair'
    sizer.hover(edge); el.style.cursor = cur; if (tool === 'erase') stage.redraw()
  },
  cancel() { if (grab === 'size') sizer.cancel(); if (handle && frame && frame0) frame = { ...frame0 }; grab = null; drag = null; stroke = []; handle = ''; stage.redraw() },
}
let warmT = 0, over = false

// Marks over the picture, never part of it ------------------------------------------
const FONT = getComputedStyle(document.body).fontFamily, calmly = matchMedia('(prefers-reduced-motion: reduce)')
const path = (c: CanvasRenderingContext2D, q: Quad) => { c.beginPath(); q.forEach((p, i) => { const s = stage.at(p); i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y) }); c.closePath() }
/** A soft box around a piece of text, at whatever angle it sits. */
function soft(c: CanvasRenderingContext2D, q: Quad, pad: number, r = 5) {
  const a = stage.at(q[0]), b = stage.at(q[1]), d = stage.at(q[3]), w = Math.hypot(b.x - a.x, b.y - a.y) || 1, H = Math.hypot(d.x - a.x, d.y - a.y) || 1, u = { x: (b.x - a.x) / w, y: (b.y - a.y) / w }, v = { x: (d.x - a.x) / H, y: (d.y - a.y) / H }
  const P = (x: number, y: number) => ({ x: a.x + u.x * x + v.x * y, y: a.y + u.y * x + v.y * y }), k = [P(-pad, -pad), P(w + pad, -pad), P(w + pad, H + pad), P(-pad, H + pad)], m = P(w / 2, -pad); r = Math.min(r, (H + 2 * pad) / 2, (w + 2 * pad) / 2)
  c.beginPath(); c.moveTo(m.x, m.y); for (const i of [1, 2, 3, 0]) c.arcTo(k[i].x, k[i].y, k[(i + 1) % 4].x, k[(i + 1) % 4].y, r); c.closePath()
}
const paint = (c: CanvasRenderingContext2D, fill: string, a: number) => { c.globalAlpha = a; c.fillStyle = fill; c.fill(); c.globalAlpha = 1 }, trace = (c: CanvasRenderingContext2D, col: string, w: number, a = 1) => { c.globalAlpha = a; c.strokeStyle = col; c.lineWidth = w; c.stroke(); c.globalAlpha = 1 }
function tag(c: CanvasRenderingContext2D, t: string, x: number, y: number, mid = false) { c.font = `500 13px ${FONT}`; if (t.length > 40) t = t.slice(0, 39) + '…'; const w = c.measureText(t).width + 18; if (mid) x -= w / 2; x = Math.max(4, Math.min(stage.W - w - 4, x)); c.beginPath(); c.roundRect(x, y, w, 26, 13); paint(c, INK, 0.86); c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.fillText(t, x + 9, y + 13.5) }
const under = (q: Quad) => { const l = q.map(stage.at); return { x: Math.min(...l.map(p => p.x)), y: Math.max(...l.map(p => p.y)) + 8 } }
stage.paintOver = c => {
  const p = stage.page; if (!p) return
  const W = p.w * stage.s, H2 = p.h * stage.s
  if (!stage.comparing && fx.draw(c, { at: stage.at, s: stage.s, x: stage.x, y: stage.y, w: W, h: H2 }, performance.now())) stage.redraw()
  c.strokeStyle = '#00000014'; c.lineWidth = 1; c.strokeRect(stage.x - 0.5, stage.y - 0.5, W + 1, H2 + 1)
  if (stage.comparing) return
  const e = ed.cur, all = touch() ? !e && !busyText : over && !e // on a computer they come out when the pointer does
  if ((tool === 'text' || tool === 'erase') && !saving) {
    if (all && tool === 'text') for (const i of p.items) { if (i === hover) continue; const a = stage.at(i.box[3]), b = stage.at(i.box[2]), L = Math.hypot(b.x - a.x, b.y - a.y) || 1, tall = height(i.box) * stage.s, k = Math.max(0.75, Math.min(1.75, tall * 0.09)), off = -tall * 0.05, nx = -(b.y - a.y) / L * off, ny = (b.x - a.x) / L * off; c.lineCap = 'round'; c.beginPath(); c.moveTo(a.x + nx, a.y + ny); c.lineTo(b.x + nx, b.y + ny); if (tall > 15 && L > 12) trace(c, '#fff', k + 1.3, 0.55); trace(c, ACC, k, tall > 11 ? 1 : 0.6) }
    if (hover && !(e && hover.id === e.item.id)) { soft(c, hover.box, 3); paint(c, ACC, 0.24); trace(c, ACC, 1.5) }
  }
  for (const w of ed.waiting) if (w.text.trim()) { const at = under(w.quad); tag(c, w.text, at.x, at.y) }
  if (e) {
    const q = ed.box()
    if (e.ready) {
      const { a, b } = ed.selection()
      if (sizer.on) { /* only the words while they change size */ }
      else if (a !== b) { const s = ed.span(a, b); if (s) { path(c, s); paint(c, '#4ba6ff', 0.4) } }
      else if (caretOn && document.activeElement === ed.input) { const s = ed.span(a, a); if (s) { const t = stage.at(s[0]), u = stage.at(s[3]); c.lineCap = 'round'; for (const [col, w] of [['#fff', 4], [ACC, 2]] as const) { c.beginPath(); c.moveTo(t.x, t.y - 1); c.lineTo(u.x, u.y + 1); trace(c, col, w) } } }
      sizer.draw(c, (q, pad, r) => soft(c, q, pad, r))
      if (!sizer.on) { const g = grip()!; c.beginPath(); c.arc(g.x, g.y, 12, 0, 7); c.fillStyle = ACC; c.fill(); trace(c, '#fff', 2); c.lineCap = c.lineJoin = 'round'; c.beginPath(); for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(g.x, g.y); c.lineTo(g.x + x * 6, g.y + y * 6); c.moveTo(g.x + x * 4 - y * 2, g.y + y * 4 - x * 2); c.lineTo(g.x + x * 6, g.y + y * 6); c.lineTo(g.x + x * 4 + y * 2, g.y + y * 4 + x * 2) } trace(c, '#fff', 1.4) }
      sizer.label(c)
    } else { if (e.fresh || e.item.style) { soft(c, q, 5, 7); trace(c, '#fff', 3.5, 0.6); trace(c, ACC, 1.5, 0.9) } if (e.text !== e.item.text && e.text.trim()) { const at = under(q); tag(c, e.text, at.x, at.y) } } // typed before it was ready, so it waits here
  }
  if (asking) { soft(c, asking, 0, 4); paint(c, ACC, 0.2); trace(c, ACC, 2) }
  if (drag && (drag.w || drag.h)) { soft(c, quadOf(drag), 0, 4); paint(c, tool === 'hide' ? INK : ACC, 0.22); trace(c, '#fff', 3.5, 0.7); trace(c, tool === 'hide' ? INK : ACC, 1.75) }
  if (tool === 'erase' && !saving) {
    if (stroke.length) { c.save(); c.globalAlpha = cleaning ? 0.2 : 0.4; c.strokeStyle = ACC; line(c, stroke.map(stage.at), brush); c.restore() }
    if (pointer && !cleaning && !touch()) { const s = stage.at(pointer); c.beginPath(); c.arc(s.x, s.y, brush / 2, 0, 7); trace(c, '#fff', 3.5, 0.9); trace(c, ACC, 1.5) }
  }
  if (tool === 'crop' && frame) {
    const a = stage.at(frame), w = frame.w * stage.s, H = frame.h * stage.s, o = stage.at({ x: 0, y: 0 })
    c.beginPath(); c.rect(o.x - 1, o.y - 1, W + 2, H2 + 2); c.rect(a.x, a.y, w, H); c.fillStyle = DESK; c.globalAlpha = 0.78; c.fill('evenodd'); c.globalAlpha = 1
    c.beginPath(); c.rect(a.x, a.y, w, H); trace(c, '#fff', 2.5, 0.9); trace(c, ACC, 1)
    if (handle) { c.beginPath(); for (const k of [1 / 3, 2 / 3]) { c.moveTo(a.x + w * k, a.y); c.lineTo(a.x + w * k, a.y + H); c.moveTo(a.x, a.y + H * k); c.lineTo(a.x + w, a.y + H * k) } trace(c, '#fff', 1, 0.8) }
    const L = Math.min(22, w / 3, H / 3); c.lineCap = c.lineJoin = 'round'; c.beginPath()
    for (const k of HAND) { const s = stage.at(spot(frame, k)), x = k.includes('w') ? 1 : k.includes('e') ? -1 : 0, y = k.includes('n') ? 1 : k.includes('s') ? -1 : 0; if (x && y) { c.moveTo(s.x + x * L, s.y); c.lineTo(s.x, s.y); c.lineTo(s.x, s.y + y * L) } else { c.moveTo(s.x - (y ? L / 2 : 0), s.y - (x ? L / 2 : 0)); c.lineTo(s.x + (y ? L / 2 : 0), s.y + (x ? L / 2 : 0)) } }
    trace(c, '#fff', 7); trace(c, ACC, 4)
    if (handle || frame.w < p.w || frame.h < p.h) tag(c, `${Math.round(frame.w)} × ${Math.round(frame.h)}`, a.x + w / 2, a.y + H - 38, true)
  }
}
const blink = () => { caretOn = true; clearInterval(caretT); caretT = window.setInterval(() => { if (!ed.cur) return clearInterval(caretT); caretOn = !caretOn; stage.redraw() }, 530); stage.redraw() }
document.addEventListener('selectionchange', () => { if (ed.cur) blink() }); ed.input.addEventListener('select', blink); ed.input.addEventListener('input', blink); ed.input.addEventListener('keyup', () => { if (ed.cur) blink() })

// Bars and sheets ---------------------------------------------------------------------
const WEIGHT: Record<number, string> = { 100: 'Thin', 200: 'Extra Light', 300: 'Light', 350: 'Semilight', 400: '', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black' }
const faceName = (f: { label: string; weight: number; italic: boolean }) => [f.label, WEIGHT[f.weight] ?? f.weight, f.italic && 'Italic'].filter(Boolean).join(' ')
const verdict = (m: number) => m >= 0.965 ? 'Exact match' : m >= 0.9 ? 'Very close match' : m >= 0.8 ? 'Close match' : 'Rough match'
let syncs: (() => void)[] = [], fontList: { key: string; label: string; weight: number; italic: boolean }[] | null = null, fontQ = '', tune: '' | 'style' | 'font' = '', deep = false, tuned: unknown = null
const sheet = $('sheet'), tray = $('tray'), body = document.body, page1 = $('front')
let whole = false // a phone zooms in on the word, and back out once it is done
ed.onsize = () => chrome()
ed.onsync = () => { for (const f of syncs) f(); stage.redraw() }
let lateT = 0
ed.onchange = () => {
  clearTimeout(lateT); if (ed.waiting.length) lateT = window.setTimeout(() => { const w = ed.waiting[0]; if (w) { fx.busy(w.quad); if (!working) work('Changing it'); stage.redraw() } }, 130); else if (!cleaning) fx.busy(null)
  if (!ed.cur || ed.cur.ready) fx.match(null); if (!ed.cur) sizer.clear()
  const back = !ed.cur && whole; if (back) { whole = false; stage.fitted = true }
  panel(); chrome(); blink(); if (back) stage.fit()
}
const tap = (t: string) => (touch() ? 'Tap' : 'Click') + t
const home = () => !doc?.page && !stage.page // while the first file is still opening too
/** The word as it really looks, cut out of the untouched picture. */
function cutOut(i: Item) {
  const c = document.createElement('canvas'), p = stage.page!, b = bounds(i.quad), m = Math.max(2, b.h * 0.12), x = Math.max(0, Math.floor(b.x - m)), y = Math.max(0, Math.floor(b.y - m)), w = Math.max(1, Math.min(p.w, Math.ceil(b.x + b.w + m)) - x), H = Math.max(1, Math.min(p.h, Math.ceil(b.y + b.h + m)) - y)
  c.className = 'cut'; c.width = w; c.height = H; c.setAttribute('aria-label', i.orig); c.getContext('2d')!.putImageData(new ImageData(take(p.orig, p.w, { x, y, w, h: H }).data as Uint8ClampedArray<ArrayBuffer>, w, H), 0, 0); return c
}

// Where the picture may sit: whatever the bars, the tools and an open sheet leave free.
const beside = matchMedia('(min-width: 1000px) and (min-height: 521px), (min-width: 560px) and (max-height: 520px)'), low = matchMedia('(min-width: 560px) and (max-height: 520px)'), desk = matchMedia('(min-width: 761px) and (min-height: 521px)')
const topOf = (e: HTMLElement | null) => { let y = 0; for (let n = e; n && n.id !== 'app'; n = n.offsetParent as HTMLElement | null) y += n.offsetTop; return y }
let lastRoom = ''
function layout() {
  if (body.dataset.mode === 'busy' || body.dataset.mode === 'home') return
  const H = stage.H, o = { t: 0, r: 0, b: 0, l: 0 }, seen = (id: string) => { const e = $(id); return e.offsetHeight ? e : null }
  {
    o.t = seen('bar')?.offsetHeight ?? 0; let b = H
    for (const id of ['tray', 'edit', low.matches ? '' : 'tools', beside.matches ? '' : 'sheet', desk.matches ? '' : 'foot']) { const e = id && seen(id); if (e) b = Math.min(b, topOf(e)) }
    o.b = H - b; if (beside.matches && seen('sheet')) o.r = stage.W - sheet.offsetLeft
  }
  const q = stage.pad, moved = q.t !== o.t || q.r !== o.r || q.b !== o.b || q.l !== o.l, room = stage.W + ' ' + stage.H, sized = !!ed.cur && ed.cur.past.length + ed.cur.future.length > 0; stage.pad = o; stage.hang = !!ed.cur
  if (sized && !moved && room === lastRoom) return; lastRoom = room // the view stays put while someone picks a size
  if (ed.cur && (touch() || !stage.fitted)) { stage.fitted = false; stage.reveal(ed.box(), sized ? 0 : touch() ? 30 : 13) } else if (!stage.fitted) stage.settle(); else if (moved) stage.fit()
}
stage.onsize = () => layout()

function panel() {
  $('boot')?.remove(); if (!doc && !busyText) return
  syncs = []; const e = ed.cur; if (tuned !== e) { tuned = e; tune = ''; fontQ = ''; deep = false }
  const mode = home() ? 'home' : busyText ? 'busy' : saving ? 'save' : e ? 'edit' : asking ? 'ask' : tool, was = body.dataset.mode
  body.dataset.mode = mode; body.dataset.read = doc?.page?.state ?? ''; body.dataset.found = String(doc?.page?.items.length ?? 0); body.dataset.ready = String(!!e?.ready); body.dataset.opening = String(mode === 'home' && !!busyText)
  if (mode === 'home' && busyText) page1.scrollTop = 0 // that is where it says so
  if (mode === 'home') $('going').replaceChildren(...(busyText ? [wait.el] : [])); film(mode === 'home', !!busyText)
  $('edit').hidden = mode !== 'edit'; if (e && mode === 'edit') editBar(e)
  // The line above the tools
  const T = mode === 'home' ? [] : mode === 'edit' ? editTray(e!) : shown && mode !== 'crop' ? [wait.el] : ({ text: textTray, add: addTray, erase: eraseTray, hide: hideTray, crop: cropTray } as Record<string, () => Node[]>)[mode]?.() ?? []
  if (T[0] !== tray.firstChild || !T.length) tray.replaceChildren(...T)
  // The sheet
  const kind = mode === 'edit' ? tune : mode === 'save' || mode === 'ask' ? mode : mode === 'text' && words ? 'words' : '', at = document.activeElement as HTMLElement | null, had = at && sheet.contains(at) ? at.dataset.k : undefined, keep = sheet.dataset.kind === kind ? sheet.scrollTop : 0
  sheet.hidden = !kind; sheet.dataset.kind = kind; sheet.replaceChildren(...(kind ? ({ style: styleSheet, font: fontSheet, save: saveSheet, ask: askSheet, words: wordSheet } as Record<string, () => Node[]>)[kind]() : [])); sheet.scrollTop = keep
  if (had) { const f = sheet.querySelector<HTMLElement>(`[data-k="${had}"]`); f?.focus({ preventScroll: true }); if (f instanceof HTMLInputElement && /text|search/.test(f.type)) f.setSelectionRange(f.value.length, f.value.length) }
  if (was !== mode) chrome(); layout()
}
const head = (t: string, close: () => void, back?: () => void) => h('div.head', null, back && h('button.back', { 'data-k': 'back', 'aria-label': 'Back', onclick: back }, icon('<path d="m14.500 5.500-6.500 6.500 6.500 6.500"/>')), h('h2', null, t), h('button.ic.shut', { 'data-k': 'shut', 'aria-label': 'Close', onclick: close }, icon('<path d="m7.500 7.500 9 9m0-9-9 9"/>')))
const hint = (t: string, small?: string) => h('p.hint', null, t, small && h('small', null, small))
const boxIt = (t = 'Draw a box') => h('button.soft', { onclick: () => { boxing = true; words = lost = false; panel() } }, t)
function textTray(): Node[] {
  const p = doc.page; if (!p) return []
  if (boxing) return [hint('Draw a box around the words'), h('button.soft', { onclick: () => { boxing = false; panel() } }, 'Cancel')]
  if (p.state === 'failed') return [hint('The words could not be read', `Check your connection and try again.${p.why ? ` (${p.why})` : ''}`), h('button.soft', { id: 'again', onclick: () => { void readPage(p); panel() } }, 'Try again')]
  if (lost) return [hint('No word found there'), boxIt('Draw a box around it')]
  if (!p.items.length) return [hint('No words found', 'If there are some, draw a box around them.'), boxIt()]
  return [hint(tap(' any word to change it')), h('button.soft', { id: 'words', 'aria-expanded': String(words), onclick: () => { words = !words; panel() } }, 'Find')]
}
function wordSheet(): Node[] {
  const p = doc.page, list = h('ol.found')
  const draw = () => { const q = filter.trim().toLowerCase(), l = q ? p.items.filter(i => i.text.toLowerCase().includes(q)) : p.items; list.replaceChildren(...(l.length ? l.slice(0, 400).map(i => h('li', null, h('button', { onclick: () => edit(i), onmouseenter: () => { hover = i; stage.redraw() }, onmouseleave: () => { hover = null; stage.redraw() } }, i.text))) : [h('li.none', null, 'Nothing like that here')])) }; draw()
  return [head('Words', () => { words = false; filter = ''; panel() }),
    h('input', { id: 'find', type: 'search', 'data-k': 'find', placeholder: 'Find a word', 'aria-label': 'Find a word', autocomplete: 'off', value: filter, oninput: (e: Event) => { filter = (e.target as HTMLInputElement).value; draw() } }), list,
    h('div.ends', null, boxIt('One is missing'), h('button.soft', { onclick: () => navigator.clipboard.writeText(p.items.map(i => i.text).join('\n')).then(() => say('Copied'), () => say('Copying was blocked by the browser', true)) }, 'Copy all'))]
}
function askSheet(): Node[] {
  const f = h<HTMLInputElement>('input', { type: 'text', 'data-k': 'says', 'aria-label': 'What it says', placeholder: 'Type what you see', autocomplete: 'off', spellcheck: false }), q = asking!, no = () => { asking = null; panel(); stage.redraw() }
  setTimeout(() => f.focus(), 0)
  return [head('What does it say?', no), h('p', null, 'This one is hard to read. Type exactly what is in the box.'), h('form', { onsubmit: (e: Event) => { e.preventDefault(); const t = f.value.trim(); if (!t) return; const i: Item = { id: uid(), quad: q, orig: t, text: t, box: q, ov: {}, under: null, after: null }; doc.page.items = [...doc.page.items, i].sort(order); asking = null; edit(i) } }, f, h('button.solid', { type: 'submit' }, 'Continue'))]
}

const sizeOf = () => { const e = ed.cur!; return e.match?.size ?? e.item.style?.geom.size ?? 20 }
const px1 = (v: number) => String(Math.round(v * 10) / 10)
/** A plain word for a colour. */
function colourName([r, g, b]: number[]) {
  const M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 510, s = M === m ? 0 : (M - m) / (255 - Math.abs(M + m - 255))
  if (l > 0.93) return 'White'; if (l < 0.09) return 'Black'; if (s < 0.13 || M - m < 16) return l > 0.68 ? 'Light grey' : l < 0.32 ? 'Dark grey' : 'Grey'
  const u = (M === r ? (g - b) / (M - m) + 6 : M === g ? (b - r) / (M - m) + 2 : (r - g) / (M - m) + 4) % 6 * 60, n = u < 14 || u > 345 ? 'red' : u < 42 ? (l < 0.38 ? 'brown' : 'orange') : u < 68 ? 'yellow' : u < 165 ? 'green' : u < 195 ? 'teal' : u < 250 ? 'blue' : u < 290 ? 'purple' : 'pink'
  const t = n === 'brown' ? n : l > 0.8 ? 'pale ' + n : l < 0.27 ? 'dark ' + n : n; return t[0].toUpperCase() + t.slice(1)
}
function faceNow(e = ed.cur!) { const m = e.match, key = e.ov.faceKey ?? m?.faceKey, cur = m?.options.find(x => x.key === key) ?? fontList?.find(x => x.key === key); return cur ? faceName(cur) : m ? faceName(m) : e.item.style?.face.label ?? 'A plain font' }
const openTune = (t: typeof tune) => { tune = t; if (t && touch()) ed.input.blur(); panel(); if (t) sheet.scrollTop = 0 }
/** Under the field: how the match is going, then how good it is. */
function editBar(e: NonNullable<typeof ed.cur>) {
  const f = $('fit'), m = e.match, s = $('style'); s.hidden = !e.ready; s.setAttribute('aria-expanded', String(!!tune)); ed.input.placeholder = e.fresh ? 'Type the new words' : e.item.text ? 'Leave empty to remove it' : 'Type here'
  if (!e.ready) { if (f.firstChild !== fit.el) { fit = bar(); fit.set(null, e.item.style || e.fresh ? 'Getting ready' : 'Matching the style'); f.replaceChildren(fit.el) } f.dataset.font = ''; return }
  const added = !!e.item.style, q = m?.match ?? 0, t = added ? m ? 'Copied from the words nearby' : 'Nothing nearby to copy' : e.ov.faceKey ? 'Your font' : verdict(q) + (e.more ? ', still looking' : '')
  f.dataset.font = `${faceNow(e)}, ${px1(sizeOf())} px`; f.replaceChildren(!added && !e.ov.faceKey && q < 0.9 ? h('button', { onclick: () => openTune('font') }, h('span', null, t), h('u', null, 'See others')) : h('span', null, t))
}
function editTray(e: NonNullable<typeof ed.cur>): Node[] { const n = e.ready ? ed.twins(e).length : 0; return n ? [toggle(`Change the other ${n === 1 ? 'one' : n} too`, e.all, v => { e.all = v })] : [] }
function styleSheet(): Node[] {
  const e = ed.cur!, m = e.match; if (!e.ready) return []
  const now = () => (ed.cur ?? e).ov, size = sizeOf(), px = (v: number) => (v > 0 ? '+' : '') + px1(v) + ' px', add = (r: { el: HTMLElement; sync: () => void }) => { syncs.push(r.sync); return r.el }
  const base = m?.fill ?? e.item.style?.fill ?? [0, 0, 0], c = h<HTMLInputElement>('input', { type: 'color', 'data-k': 'colour', 'aria-label': 'Colour', oninput: () => ed.set({ fill: rgb(c.value) }) }), hue = h('span.hue'), s = () => { const v = now().fill ?? base; c.value = hex(v); hue.textContent = colourName(v) }; s(); syncs.push(s)
  const more = () => {
    const orig = h<HTMLInputElement>('input', { type: 'text', value: e.item.orig, 'aria-label': 'What the picture says', autocomplete: 'off', spellcheck: false, onchange: () => { const t = orig.value.trim(); if (t && t !== e.item.orig) ed.rematch(t) }, onkeydown: (k: KeyboardEvent) => { if (k.key === 'Enter') { k.preventDefault(); orig.blur() } } })
    return [h('div.group', null,
        add(stepper('Blur', () => px(now().blurAdd ?? 0), d => ed.set({ blurAdd: Math.round(((now().blurAdd ?? 0) + d * 0.1) * 10) / 10 }), () => ed.set({ blurAdd: 0 }))),
        add(stepper('Spacing', () => px((now().trackAdd ?? 0) * size), d => ed.set({ trackAdd: Math.round(((now().trackAdd ?? 0) + d * 0.01) * 100) / 100 }), () => ed.set({ trackAdd: 0 }))),
        !e.item.style && add(choice('Grow from', [['left', 'Left'], ['center', 'Middle'], ['right', 'Right']], () => now().align ?? 'left', v => ed.set({ align: v }), true)),
        !e.item.style && toggle('Keep the old width', !!e.ov.fitWidth, v => ed.set({ fitWidth: v })),
        e.next.length > 0 && toggle('Move the words after it', e.along, v => { e.along = v; void ed.draw(e) })),
      !e.item.style && !e.item.after && h('div.group.says', null, h('span.lab', null, 'The picture says'), cutOut(e.item), orig, h('small', null, 'Fix this if it was read wrong. The match depends on it.'))]
  }
  return [head('Style', () => openTune('')), h('div.group', null,
      h('button.row.go', { 'data-k': 'font', onclick: () => openTune('font') }, h('span.lab', null, 'Font'), h('span.what', null, faceNow(e)), icon('<path d="m9.500 6 6 6-6 6"/>')),
      add(stepper('Size', () => `${px1(size * (now().sizeMul ?? 1))} px`, d => sizer.nudge(d), () => sizer.nudge(0))),
      h('div.row', null, h('span.lab', null, 'Colour'), hue, h('button.soft.pick', { 'data-k': 'pick', 'aria-label': 'Pick a colour from the picture', title: 'Pick from the picture', onclick: pickColour }, icon('<path d="M12.500 8.500 5.500 15.500v3h3l7-7M11 7l6 6M14 7.500l2.200-2.200a1.800 1.800 0 0 1 2.500 2.500L16.500 10"/>')), c)),
    ...(deep ? more() : [h('button.text.deep', { 'data-k': 'more', onclick: () => { deep = true; panel() } }, 'More')])].filter(Boolean) as Node[]
}
const pickColour = () => { picking = true; say(tap(' a colour in the picture')) }
/** The words as they would look in each font, cut from the picture. Drawn one by one while the list is open. */
let asked: { key: string; to: HTMLElement }[] = [], showing = false
const looks = new WeakMap<object, Map<string, HTMLCanvasElement>>(), lookId = (key: string) => `${key} ${ed.cur!.text} ${JSON.stringify({ ...ed.cur!.ov, faceKey: 0 })}`
function look(key: string) {
  const to = h('em', { 'aria-hidden': 'true' }), c = looks.get(ed.cur!)?.get(lookId(key)); if (c) to.append(c); else asked.push({ key, to }); return to
}
async function showLooks() {
  if (showing) return; showing = true
  try {
    for (let n; (n = asked.shift());) {
      const e = ed.cur, { key, to } = n; if (!e?.ready || tune !== 'font') { asked = []; break } if (!to.isConnected) await new Promise(r => setTimeout(r)); if (!to.isConnected || !e.text.trim()) continue
      try {
        const id = lookId(key), d = await ed.look(e, key); if (!d?.w) continue
        const c = document.createElement('canvas'); c.width = d.w; c.height = d.h; c.getContext('2d')!.putImageData(new ImageData(d.data as Uint8ClampedArray<ArrayBuffer>, d.w, d.h), 0, 0)
        let m = looks.get(e); if (!m) looks.set(e, m = new Map()); m.set(id, c); to.append(c)
      } catch { to.remove() }
    }
  } finally { showing = false }
}
function fontSheet(): Node[] {
  const e = ed.cur!, m = e.match; let o = (m?.options ?? []) as { key: string; label: string; weight: number; italic: boolean; match?: number }[]; const on = e.ov.faceKey ?? m?.faceKey; if (!e.ready) return []
  o = [...o].sort((p, q) => (q.match ?? 0) - (p.match ?? 0))
  const list = h('ul.fonts'), row = (f: typeof o[0]) => h('li', null, h('button', { 'aria-pressed': String(f.key === on), 'data-k': f.key, 'aria-label': faceName(f), onclick: () => void ed.font(f.key) }, h('span', null, h('b', null, faceName(f)), look(f.key)), f.match !== undefined && h('i', null, Math.round(f.match * 100) + '%')))
  const draw = () => { const q = fontQ.trim().toLowerCase(), l = q ? (fontList ?? []).filter(f => faceName(f).toLowerCase().includes(q)).slice(0, 40) : o; asked = []; list.replaceChildren(...(l.length ? l.map(row) : [h('li.none', null, q ? 'No font by that name' : 'Search for a font by name')])); void showLooks() }; draw()
  const s = h<HTMLInputElement>('input', { type: 'search', 'data-k': 'search', value: fontQ, placeholder: 'Search all fonts', 'aria-label': 'Search all fonts', autocomplete: 'off', oninput: async () => { fontQ = s.value; fontList ??= await engine.fonts(); draw() } })
  const file = h<HTMLInputElement>('input', { type: 'file', accept: '.ttf,.otf,.woff,.woff2', hidden: true, onchange: async () => { const f = file.files?.[0]; if (!f) return; try { const k = await engine.addFont(uid(), f.name.replace(/\.\w+$/, ''), await f.arrayBuffer(), 'user'); fontList = await engine.fonts(); await ed.font(k) } catch (x) { oops(x, 'That font file could not be read.') } } })
  const local = 'queryLocalFonts' in window && !touch() && h('button.soft', { onclick: async () => { try { const fs = await (window as any).queryLocalFonts() as { family: string }[], n = [...new Set(fs.map(f => f.family))]; await engine.addSystem(n); fontList = await engine.fonts(); say(`Added ${n.length} fonts from this computer`); ed.rematch() } catch (x) { say('The browser did not allow reading your fonts', true) } } }, 'Try my computer’s fonts')
  return [head('Font', () => openTune(''), () => openTune('style')), ...(!e.item.style && !e.item.after ? [h('div.group.real', null, h('span.lab', null, 'In the picture'), cutOut(e.item))] : []), s, list, h('div.ends', null, h('button.soft', { onclick: () => file.click() }, 'Use a font file'), local), file]
}

const addTray = () => [hint(tap(' where the new words go'))]
function eraseTray(): Node[] {
  const r = h<HTMLInputElement>('input', { type: 'range', min: 6, max: 140, value: brush, 'aria-label': 'Brush size', oninput: () => { brush = +r.value; stage.redraw() } }); syncs.push(() => { r.value = String(brush) })
  return [hint('Rub over anything to erase it'), h('div.size', null, h('i'), r, h('i'))]
}
function hideTray(): Node[] {
  const c = h<HTMLInputElement>('input', { type: 'color', value: hideColor, 'aria-label': 'Colour', oninput: () => { hideColor = c.value } })
  return [hint('Drag over what you want to hide', hideHow === 'solid' ? undefined : 'For passwords and card numbers use Solid. The others can be guessed back.'), h('div.line', null, choice('How', [['blocks', 'Blocks'], ['blur', 'Blur'], ['solid', 'Solid']], () => hideHow, v => { hideHow = v; panel() }).el,
    hideHow === 'solid' && h('button.soft.pick', { 'aria-label': 'Pick a colour from the picture', title: 'Pick from the picture', onclick: pickColour }, icon('<path d="M12.500 8.500 5.500 15.500v3h3l7-7M11 7l6 6M14 7.500l2.200-2.200a1.800 1.800 0 0 1 2.500 2.500L16.500 10"/>')), hideHow === 'solid' && c)]
}
function cropTray(): Node[] {
  const p = doc.page
  const R: [number, string][] = [[0, 'Free'], [p.w / p.h, 'Same'], [1, '1:1'], [4 / 5, '4:5'], [16 / 9, '16:9'], [9 / 16, '9:16']]
  const turns = [['left', 'Turn left', '<path d="M8 4.500 5 7.500l3 3M5.500 7.500H14a5 5 0 0 1 5 5V14"/><rect x="5" y="13" width="9" height="7" rx="1.500"/>'], ['right', 'Turn right', '<path d="m16 4.500 3 3-3 3M18.500 7.500H10a5 5 0 0 0-5 5V14"/><rect x="10" y="13" width="9" height="7" rx="1.500"/>'], ['flip', 'Mirror', '<path d="M12 4v16M9 7.500 4 17h5V7.500ZM15 7.500 20 17h-5V7.500Z"/>'], ['flop', 'Upside down', '<path d="M4 12h16M7.500 9 17 4v5H7.500ZM7.500 15 17 20v-5H7.500Z"/>']] as const
  return [h('div.seg', { role: 'group', 'aria-label': 'Shape' }, R.map(([v, t]) => h('button', { 'aria-pressed': String(Math.abs(ratio - v) < 1e-9), onclick: () => shapeFrame(v) }, t))),
    h('div.line', null, h('span.turns', { role: 'group', 'aria-label': 'Turn' }, turns.map(([k, l, i]) => h('button.ic', { title: l, 'aria-label': l, onclick: () => void spin(k) }, icon(i)))), h('button.text.end', { onclick: () => setTool('text') }, 'Cancel'), h('button.solid', { id: 'cropit', onclick: applyCrop }, 'Crop'))]
}

// Saving ---------------------------------------------------------------------------
type Kind = 'png' | 'jpg' | 'webp' | 'pdf'
let kind: Kind = 'png', quality = 92, scale = 1, name = ''
function saveSheet(): Node[] {
  const p = doc.page, changed = doc.pages.filter(q => q?.dirty).length
  const n = h<HTMLInputElement>('input', { type: 'text', value: name, 'data-k': 'name', 'aria-label': 'File name', autocomplete: 'off', spellcheck: false, oninput: () => { name = n.value } })
  const kinds: [Kind, string][] = doc.kind === 'pdf' ? [['pdf', 'PDF'], ['png', 'PNG'], ['jpg', 'JPG']] : [['png', 'PNG'], ['jpg', 'JPG'], ['webp', 'WebP'], ['pdf', 'PDF']]
  const note = kind === 'png' ? 'Every pixel you didn’t touch stays exactly the same.' : kind === 'pdf' ? doc.kind === 'pdf' ? changed ? `${changed} changed ${changed === 1 ? 'page becomes a sharp picture' : 'pages become sharp pictures'} with selectable text. The other pages are copied as they were.` : 'Nothing has changed yet, so this is a plain copy.' : 'One page, with selectable text.' : 'Smaller file, a little detail lost.'
  const q = h<HTMLInputElement>('input', { type: 'range', min: 40, max: 100, value: quality, 'aria-label': 'Quality', oninput: () => { quality = +q.value; qv.textContent = quality + '%' } }), qv = h('span.num', null, quality + '%')
  const share = touch() && 'canShare' in navigator
  const go = (t: string, how: 'file' | 'copy' | 'share', c: string) => h('button' + c, { 'data-k': how, onclick: () => void save(how) }, t)
  return [head('Save', () => { saving = false; panel(); stage.redraw() }), n,
    choice('Type', kinds, () => kind, v => { kind = v; panel() }).el,
    (kind !== 'pdf' || null) && h('div.group', null,
      (kind === 'jpg' || kind === 'webp') && h('label.row', null, h('span.lab', null, 'Quality'), q, qv),
      choice('Size', [['0.5', 'Half'], ['1', 'Same'], ['2', 'Double']] as [string, string][], () => String(scale), v => { scale = +v; panel() }, true).el),
    h('small', null, kind !== 'pdf' && `${Math.round(p.w * scale)} × ${Math.round(p.h * scale)} px${doc.pages.length > 1 ? ', this page only' : ''}. `, note),
    h('div.last', null, go('Save file', 'file', '.solid'), h('div.two', null, share && go('Share', 'share', '.soft'), go('Copy picture', 'copy', '.soft'))),
  ].filter(Boolean) as Node[]
}
const canv = (p: Page, k = 1, back?: string) => toCanvas(p.px, p.w, p.h, k, back)
async function make(k: Kind): Promise<Blob> {
  const p = doc.page
  if (k !== 'pdf') { if (p.w * p.h * scale * scale > (small ? 1.6e7 : 1.2e8)) throw new Error('That size is too big for this browser. Try Same.'); return blobOf(canv(p, scale, k === 'jpg' ? '#fff' : undefined), k === 'jpg' ? 'image/jpeg' : 'image/' + k, k === 'png' ? undefined : quality / 100) }
  const ps = doc.pages.filter((q): q is Page => !!q && (doc.kind !== 'pdf' || q.dirty > 0))
  if (doc.pdf && !ps.length) return new Blob([doc.pdf.bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
  const list: Edited[] = ps.map(q => ({ index: q.index, canvas: canv(q, 1, '#fff'), texts: q.items.map(i => ({ quad: i.box, text: i.text })), resized: q.resized, touched: q.touched }))
  return new Blob([await (await import('../pdf')).writePdf(doc.pdf?.bytes ?? null, list, doc.pages.length, doc.pdf?.password) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
}
async function save(how: 'file' | 'copy' | 'share') {
  let ended = () => {}
  try {
    const d = doc, count = d.count, k: Kind = how === 'copy' ? 'png' : kind; const late = setTimeout(() => work(k === 'pdf' ? 'Putting the PDF together' : 'Saving'), 120); ended = () => { clearTimeout(late); rest() }
    if (how === 'copy') { const s = scale; scale = 1; const b = make('png'); scale = s; await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); say('Copied, paste it anywhere'); return }
    const b = await make(k); ended(); if (k === 'webp' && b.type !== 'image/webp') throw new Error('This browser can’t save WebP. PNG or JPG will work.')
    const file = `${name.trim() || NAME}.${k}`
    if (how === 'share') { const f = new File([b], file, { type: b.type }); if (!navigator.canShare({ files: [f] })) throw new Error('This browser can’t share that file. Save it instead.'); await navigator.share({ files: [f] }) }
    else { const u = URL.createObjectURL(b); h<HTMLAnchorElement>('a', { href: u, download: file }).click(); setTimeout(() => URL.revokeObjectURL(u), 60000) }
    d.saved = count; say(how === 'share' ? 'Shared' : `Saved ${file}`); if (how === 'file') { saving = false; panel(); stage.redraw() }
  } catch (x) { if ((x as Error).name !== 'AbortError') oops(x) }
  ended()
}
async function openSave() {
  if (!doc.page || busyText) return; const late = setTimeout(() => work('Finishing the last change'), 130); await ed.finish(); await ed.settled(); clearTimeout(late); rest()
  if (tool !== 'text') setTool('text')
  if (!saving) { kind = doc.kind; name = doc.name.replace(/\.\w{2,5}$/, '') + (doc.count && doc.name !== NAME + '.png' ? ' edited' : ''); if (doc.page.jpegQ) quality = Math.max(80, Math.min(98, Math.round(doc.page.jpegQ * 100))); scale = 1 }
  saving = true; asking = null; words = false; panel(); stage.redraw()
}

// Strip along the top and the foot of the board -----------------------------------------
function chrome() {
  if (!doc) return
  $<HTMLButtonElement>('undo').disabled = !doc.past.length && !ed.pending && !ed.cur?.past.length; $<HTMLButtonElement>('redo').disabled = !doc.next.length && !ed.cur?.future.length; $<HTMLButtonElement>('compare').disabled = !doc.page?.dirty && !ed.pending; $<HTMLButtonElement>('save').disabled = !doc.page
  foot()
}
const pages = h('span.pages.pill'), zoomv = h('button.num', { title: 'Fit (0)', onclick: () => stage.fit() })
$('foot').append(pages, h('span.zoom.pill', null, h('button', { 'aria-label': 'Zoom out', onclick: () => stage.zoom(1 / 1.35, undefined, undefined, true) }, '−'), zoomv, h('button', { 'aria-label': 'Zoom in', onclick: () => stage.zoom(1.35, undefined, undefined, true) }, '+')))
let pageKey = ''
function foot() {
  const k = doc ? doc.at + '/' + doc.pages.length : ''; if (k !== pageKey) { pageKey = k; pages.replaceChildren(...(doc.pages.length > 1 ? [h('button', { 'aria-label': 'Previous page', disabled: !doc.at, onclick: () => void turnTo(doc.at - 1) }, icon('<path d="m14.500 5.500-6.500 6.500 6.500 6.500"/>')), h('span.num', { 'aria-label': `Page ${doc.at + 1} of ${doc.pages.length}` }, `${doc.at + 1} of ${doc.pages.length}`), h('button', { 'aria-label': 'Next page', disabled: doc.at === doc.pages.length - 1, onclick: () => void turnTo(doc.at + 1) }, icon('<path d="m9.500 5.500 6.500 6.500-6.500 6.500"/>'))] : [])) }
  const p = stage.page, z = Math.round(stage.s * 100) + '%'; if (zoomv.textContent !== z) { zoomv.textContent = z; zoomv.setAttribute('aria-label', `Zoom ${z.slice(0, -1)} percent, fit to window`) } $('foot').hidden = !p; body.dataset.pages = String(doc?.pages.length ?? 0)
}
stage.onview = foot
const peek = (on: boolean) => { stage.compare(on); $('compare').classList.toggle('on', on) }
async function step(back: boolean) {
  if (cleaning || sizer.on || ed.unsize(!back)) return; if (ed.cur) { ed.cancel(); if (back) { await ed.settled(); return } } await ed.settled()
  const p = back ? doc.undo() : doc.redo(); if (!p) return
  hover = null; if (tool === 'crop') frame = { x: 0, y: 0, w: p.w, h: p.h }
  if (doc.at !== p.index) await turnTo(p.index); else { stage.redraw(); chrome(); panel() }
}

$('done').onclick = () => void ed.finish(); $('nope').onclick = () => ed.cancel(); $('style').onclick = () => openTune(tune ? '' : 'style')
// A click on a button doesn't leave it in focus, or the space bar would press it again instead of moving the picture.
document.addEventListener('mousedown', e => { if (!ed.cur && (e.target as HTMLElement).closest?.('#bar button, #tray button, #tools button, #foot button')) { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur() } })
// Pressing something in the panel leaves the typing where it is.
$('deck').addEventListener('mousedown', e => { if (ed.cur && !touch() && (e.target as HTMLElement).closest('button')) e.preventDefault() })
$('undo').onclick = () => void step(true); $('redo').onclick = () => void step(false); $('first').onclick = () => $('pick').click(); $('shoot').onclick = () => $('cam').click(); $('close').onclick = () => void goHome()
// Someone reaching for a file will need the text reader in a moment, so it starts now.
document.addEventListener('pointerover', e => { if ((e.target as HTMLElement).closest?.('#choose button')) wake() }); $('first').addEventListener('focus', wake)
$('save').onclick = () => void openSave()
$('mark').onclick = () => void dialog({ title: NAME, body: 'Changes the words in a photo or PDF and keeps the same font, size, colour and blur. It all happens on this device. Your files are never sent anywhere.', small: `${about()}`, yes: 'OK', no: false })
/** What this browser can do, handy when something goes wrong on a phone. */
const about = () => [engineAt() === 'page' ? 'drawing in the page' : engineAt() ? 'drawing in the background' : 'still starting', self.crossOriginIsolated ? 'reader on several cores' : 'reader on one core', doc?.page?.why].filter(Boolean).join(', ') + '.'
const cmp = $('compare'); cmp.onpointerdown = e => { cmp.setPointerCapture(e.pointerId); peek(true) }; cmp.onpointerup = cmp.onpointercancel = cmp.onblur = () => peek(false); cmp.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); peek(true) } }; cmp.onkeyup = () => peek(false); cmp.oncontextmenu = e => e.preventDefault()
for (const [t, n, k, i] of TOOLS) $('tools').append(h('button', { 'data-t': t, 'aria-pressed': String(t === tool), 'aria-keyshortcuts': k, title: `${n} (${k.toUpperCase()})`, onclick: () => setTool(t) }, icon(i), h('span', null, n)))
for (const id of ['pick', 'cam']) $<HTMLInputElement>(id).onchange = e => { const f = (e.target as HTMLInputElement).files?.[0]; (e.target as HTMLInputElement).value = ''; if (f) void openFile(f) }

window.addEventListener('keydown', e => {
  const t = e.target as HTMLElement, typing = t === ed.input, field = !typing && t.matches('input:not([type=range]):not([type=checkbox]):not([type=color]), textarea'), mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
  if (document.querySelector('dialog[open]')) return
  if (mod && k === 's' && home()) { e.preventDefault(); return }
  if (mod && k === 's') { e.preventDefault(); void openSave(); return }
  if (mod && k === 'o') { e.preventDefault(); $('pick').click(); return }
  if (home()) { if (document.activeElement === body) page1.focus({ preventScroll: true }); return } // so the arrows and the space bar scroll it
  if (sizer.on) { if (e.key === 'Escape') { e.preventDefault(); stage.hands.cancel() } else if (!/^(Alt|Shift|Control|Meta)$/.test(e.key)) e.preventDefault(); return } // the hand comes first
  const bump = ed.cur && !field && (e.altKey && !mod && !/Mac|iP/.test(navigator.platform) ? { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1 }[e.code] : mod && e.shiftKey && !e.altKey ? { Period: 1, Comma: -1 }[e.code] : 0) as 0 | 1 | -1
  if (bump) { e.preventDefault(); sizer.nudge(bump); return }
  if (typing) {
    if (e.isComposing) return
    const cur = ed.cur!; if (!cur) return
    if (mod && !e.altKey && (k === 'z' || k === 'y') && ed.unsize(k === 'y' || e.shiftKey)) { e.preventDefault(); return }
    if (e.key === 'Enter') { e.preventDefault(); void ed.finish() }
    else if (e.key === 'Escape') { e.preventDefault(); picking ? picking = false : ed.cancel() }
    else if (e.key === 'Tab' && tool === 'text') { e.preventDefault(); const l = doc.page.items, i = l.findIndex(q => q.id === cur.item.id), n = l[(i + (e.shiftKey ? -1 : 1) + l.length) % l.length]; if (n && n.id !== cur.item.id) { const id = n.id; void ed.finish().then(() => { const m = doc.page.items.find(q => q.id === id); if (m && !ed.cur) edit(m) }) } }
    else if (e.altKey && e.key.startsWith('Arrow')) { e.preventDefault(); const s = e.shiftKey ? 10 : 1; ed.set({ dx: (cur.ov.dx ?? 0) + (e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0), dy: (cur.ov.dy ?? 0) + (e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0) }) }
    return
  }
  if (field) return
  if (mod && k === 'z') { e.preventDefault(); void step(!e.shiftKey); return }
  if (mod && k === 'y') { e.preventDefault(); void step(false); return }
  if (mod && k === 'c' && !getSelection()?.toString()) { e.preventDefault(); void save('copy'); return }
  if (mod && !e.shiftKey && !e.altKey && k === '0' && stage.page) { e.preventDefault(); stage.fit(); return }
  if (mod || e.altKey) return
  if (e.key === 'Escape') { if (picking) picking = false; else if (saving) saving = false; else if (asking) asking = null; else if (boxing) boxing = false; else if (words) words = false; else if (lost) lost = false; else if (ed.cur) ed.cancel(); else if (tool !== 'text') setTool('text'); stage.hands.cancel(); panel(); return }
  if (e.key === 'Enter' && !t.closest('button, summary, a')) { if (ed.cur) void ed.finish(); else if (tool === 'crop') applyCrop(); return }
  if (e.key === ' ' && !t.closest('button, summary, input:not([type=range])')) { e.preventDefault(); stage.space = true; stage.el.classList.add('hand'); return }
  if (t.matches('input[type=range]') && e.key.startsWith('Arrow')) return
  const tl = TOOLS.find(q => q[2] === k)
  if (tl) setTool(tl[0]); else if (k === '+' || k === '=') stage.zoom(1.35, undefined, undefined, true); else if (k === '-') stage.zoom(1 / 1.35, undefined, undefined, true); else if (k === '0') stage.fit(); else if (k === '1') stage.zoom(1 / stage.goal / (devicePixelRatio || 1), undefined, undefined, true)
  else if (k === '\\') peek(true); else if (k === '[' || k === ']') { brush = Math.max(6, Math.min(140, brush + (k === ']' ? 6 : -6))); ed.onsync() }
  else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); void turnTo(doc.at + (e.key === 'PageDown' ? 1 : -1)) }
})
window.addEventListener('keyup', e => { if (e.key === ' ') { stage.space = false; stage.el.classList.remove('hand') } if (e.key === '\\') peek(false) })
window.addEventListener('blur', () => { stage.space = false; stage.el.classList.remove('hand'); peek(false) })
window.addEventListener('paste', e => { const f = [...e.clipboardData?.files ?? []].find(f => /^image\/|pdf$/.test(f.type)); if (f) { e.preventDefault(); void openFile(f, f.name && f.name !== 'image.png' ? f.name : NAME + '.png') } })
let depth = 0; const isFile = (e: DragEvent) => [...e.dataTransfer?.types ?? []].includes('Files')
window.addEventListener('dragenter', e => { if (isFile(e)) { e.preventDefault(); depth++; $('drop').hidden = false; wake() } }); window.addEventListener('dragover', e => { if (isFile(e)) e.preventDefault() })
window.addEventListener('dragleave', e => { if (isFile(e) && --depth <= 0) { depth = 0; $('drop').hidden = true } }); window.addEventListener('drop', e => { depth = 0; $('drop').hidden = true; if (!isFile(e)) return; e.preventDefault(); const f = e.dataTransfer!.files[0]; if (f) void openFile(f) })
window.addEventListener('beforeunload', e => { if (doc?.unsaved || (ed.cur && !doc.sample && ed.changed(ed.cur))) e.preventDefault() })

// The phone keyboard shrinks the visible area; follow it instead of hiding under it.
const vv = visualViewport, tallest = new Map<number, number>()
const fitApp = () => {
  stage.stir()
  if (!vv || vv.scale > 1.02) return // zoomed in with two fingers, not a keyboard
  const w = Math.round(vv.width), full = Math.max(tallest.get(w) ?? 0, vv.height), up = touch() && vv.height < full * 0.78, a = document.activeElement; tallest.set(w, full)
  document.documentElement.style.setProperty('--h', vv.height + 'px'); document.documentElement.style.setProperty('--top', vv.offsetTop + 'px')
  body.classList.toggle('kb', up && a === ed.input); body.classList.toggle('kbs', up && !!a && sheet.contains(a)); layout()
}
ed.input.addEventListener('focus', fitApp); ed.input.addEventListener('blur', () => setTimeout(fitApp, 60)); sheet.addEventListener('focusin', fitApp); sheet.addEventListener('focusout', () => setTimeout(fitApp, 60))
vv?.addEventListener('resize', fitApp); vv?.addEventListener('scroll', fitApp); fitApp()

// The front page: a moving picture of what this does. It comes in after the page is up and nothing waits for it.
type Film = ReturnType<typeof import('./hero').hero>
let reel: Film | null = null, reelIn: Promise<void> | null = null
function film(on: boolean, still: boolean) {
  if (!on) { reel?.stop(); reel?.el.remove(); return }
  reelIn ??= new Promise(r => requestAnimationFrame(() => setTimeout(r))).then(() => import('./hero')).then(m => { reel = m.hero(); $<HTMLButtonElement>('try').disabled = false; if (home()) film(true, !!busyText) }).catch(x => { console.warn(x) })
  if (!reel) return
  if (!reel.el.isConnected) $('film').append(reel.el)
  if (still || calmly.matches) reel.stop(); else reel.play()
}
page1.addEventListener('scroll', () => $('app').classList.toggle('down', page1.scrollTop > 8), { passive: true })
$('next').onclick = () => $('more').scrollIntoView({ behavior: calmly.matches ? 'auto' : 'smooth' }); $('again').onclick = () => $('first').click()
$('try').onclick = $('film').onclick = async () => {
  if (!reel || busyText) return; const u = reel.photo, n = opening; busyText = 'Getting the photo'; work(busyText); wake()
  try { const r = await fetch(u); if (!r.ok) throw Error(String(r.status)); const b = await r.blob(); if (n !== opening) return; busyText = ''; await openFile(b, /pdf/.test(b.type) ? 'lift notice.pdf' : 'sample photo.' + (/png|webp/.exec(b.type)?.[0] ?? 'jpg')) }
  catch (x) { if (n !== opening) return; busyText = ''; work(''); panel(); oops(x, 'The photo did not load, but you can still choose your own.') }
}
/** The old sample, already read, for the tests: open the page with ?sample. */
async function sample() {
  const [b, runs] = await Promise.all([fetch(root + 'sample.png').then(r => r.blob()), fetch(root + 'sample.json').then(r => r.json() as Promise<Run[]>)]), l = await loadImage(b, SAMPLE), d = new Doc(SAMPLE, 'png', null, 1, true)
  use(d); const p = d.add(0, l.w, l.h, l.px!, 0); p.items = runs.map(item).sort(order); p.state = 'ready'; stage.show(p); panel(); stage.fit(false); chrome()
}
front(); if (new URLSearchParams(location.search).has('sample')) void sample().catch(oops)
// Everything that takes a while to load starts quietly once the page is up, so the first tap is quick.
const idle = (f: () => void) => 'requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 1500 }) : setTimeout(f, 400)
// A tab nobody is looking at waits until someone does, and one on a small machine until a photo is on its way.
const looked = new Promise<void>(r => { const f = () => { if (document.hidden) return; document.removeEventListener('visibilitychange', f); r() }; document.addEventListener('visibilitychange', f); f() }), modest = ((navigator as any).deviceMemory ?? 8) < 3
void Promise.all([document.fonts.ready, looked]).then(() => idle(() => { if (!modest) wake(); start().catch(x => oops(x, 'The fonts did not load. Check your connection and reload.')) }))
// After an update an old tab asks for parts that are gone.
addEventListener('vite:preloadError', () => say('The site was just updated. Reload the page.', true))
// A file that was picked before all this was here.
for (const id of ['pick', 'cam']) if ($<HTMLInputElement>(id).files?.length) { $(id).dispatchEvent(new Event('change')); break }
if (import.meta.env.DEV) Object.assign(window, { pasteup: { get doc() { return doc }, ed, stage, sizer, grip, openFile, sidOf, rubAt: (pts: Pt[], w: number) => { brush = w * stage.s; return clean2(pts) }, tapAt: (i: Item, old: number) => old ? ed.wipe(doc.page, i) : wipe2(i) } })
