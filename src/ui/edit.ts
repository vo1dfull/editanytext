import { units } from '../engine/raster'
import type { Pt } from '../engine/types'
import { type Doc, type Item, type Page, after, bounds, height, reach, sidOf, take, uid, width } from './doc'
import { type Drawn, type Match, type Overrides, type Patch, type Quad, engine, start, watch, engineAt } from './rpc'
import { type Lifted, type Shape, type Step, LEAST, MOST, axes, beside, lift, room, spot } from './size'
import type { Stage } from './stage'

/** `by` is the part of dx and dy that comes from resizing, so the rest is what the person moved. `hand` means they chose the size themselves. */
export type Ov = Overrides & { by?: Pt; hand?: boolean }
const none: Pt = { x: 0, y: 0 }

export interface Edit {
  page: Page; item: Item; text: string; ov: Ov
  ready: boolean; match: Match | null; drawn: Drawn | null
  next: Item[]; along: boolean; linked: Promise<unknown> | null // texts right after it that move when it grows
  all: boolean // also change the same words elsewhere
  fresh: boolean // newly added text
  more: Promise<void> | null // still looking for a closer match
  dead: boolean; busy: Promise<void> | null; dirty: boolean
  go: Promise<void>
  put: { k: number; by: Pt; dx: number; dy: number } // how `drawn` was asked for
  live: { box: Quad; carets: number[]; k: number; by: Pt } | null // where it is while the size changes, until that is drawn for real
  bare: { list: Patch[]; rise: number; next: number } | null; lifting: Promise<void> | null // the picture without it
  tall?: number // the box in its own size
  tied: boolean // the texts after it are matched too
  up: Lifted | null; hold: { at: Pt; u: number; v: number; n: number } | null
  past: (Step & { how?: string; t: number })[]; future: Step[]
}
const same = (a: Overrides, b: Overrides) => { const f = (o: Overrides) => JSON.stringify(Object.entries(o).filter(([k, v]) => k !== 'by' && k !== 'hand' && v !== undefined && v !== 0 && v !== false && !(k === 'sizeMul' && v === 1) && !(k === 'align' && v === 'left')).sort()); return f(a) === f(b) }

export class Editor {
  cur: Edit | null = null
  doc!: Doc
  pending = 0 // changes that are kept but not finished yet
  private chain: Promise<unknown> = Promise.resolve()
  private opening = new Map<string, Promise<Match>>()
  private late = new Set<Edit>() // kept, but not in the picture yet
  onchange: () => void = () => {} // panel needs a rebuild
  onsync: () => void = () => {} // only values changed
  say: (t: string, bad?: boolean) => void = () => {}
  onpart: (e: Edit, part: number) => void = () => {} // how far a match is
  work: (t: string, part?: number | null) => void = () => {} // something that takes a moment, '' when it is over
  onland: (q: Quad) => void = () => {} // a change is now part of the picture
  waiting: { quad: Quad; text: string }[] = [] // kept, but still being matched or drawn
  constructor(private stage: Stage, readonly input: HTMLInputElement) {
    input.addEventListener('input', () => { const e = this.cur; if (!e) return; e.text = input.value; this.draw(e); this.onsync() })
  }

  /** Another file takes over. What the last one was still waiting for is dropped, so it can't end up in this one or hold it up. */
  swap(d: Doc) {
    const e = this.cur; if (e) { e.dead = true; this.cur = null; this.input.blur() } for (const l of this.late) l.dead = true
    if (this.opening.size) void engine.want('')
    this.late.clear(); this.waiting = []; this.pending = 0; this.chain = Promise.resolve(); this.doc = d
  }

  /** Matches a piece of text. Safe to call early (on hover) and again later. */
  private async open(p: Page, i: Item, needed: () => boolean): Promise<Match> {
    const sid = sidOf(p, i), doc = this.doc
    for (;;) {
      let j = this.opening.get(sid)
      if (!j) {
        j = (async () => { await Promise.all([p.ready, start()]); const f = p.fonts.find(q => q.id === i.font), mark = doc.count; const m = await engine.open(sid, p.id, i.quad, i.orig, f ? ['pdf:' + f.id] : [], f?.name ? [f.name] : []); if (doc.count !== mark) { void engine.close(sid); throw new Error('stale') } return m })()
        this.opening.set(sid, j); j.then(() => this.opening.delete(sid), () => this.opening.delete(sid))
      }
      try {
        const m = await j; doc.opened.delete(sid); doc.opened.set(sid, { page: p.id, area: reach(i.quad) })
        const keep = this.cur && sidOf(this.cur.page, this.cur.item)
        for (const k of [...doc.opened.keys()]) if (doc.opened.size > 16 && k !== sid && k !== keep) { doc.opened.delete(k); void engine.close(k) }
        return m
      } catch (e) { if ((e as Error).message === 'stale' && needed()) continue; throw e }
    }
  }
  /** Starts matching while the pointer rests on a word, so it is ready sooner. */
  warm(p: Page, i: Item) { if (this.cur || i.style || i.under || !i.orig) return; this.open(p, i, () => false).catch(() => {}) }

  begin(page: Page, item: Item, o: { fresh?: boolean; from?: Item | null; caret?: 'all' | 'end' } = {}) {
    this.finish()
    const e: Edit = { page, item, text: item.text, ov: { ...item.ov }, ready: false, match: item.match ?? null, drawn: null, all: false, next: item.style || o.fresh ? [] : item.moved?.map(m => m.was) ?? (item.under ? [] : after(page, item)), along: !item.under || !!item.moved, linked: null, fresh: !!o.fresh, dead: false, more: null, busy: null, dirty: false, go: Promise.resolve(), put: { k: 1, by: none, dx: 0, dy: 0 }, live: null, bare: null, lifting: null, up: null, tied: false, hold: null, past: [], future: [] }
    this.cur = e; this.doc.prepare(page); const quiet = !item.style && !e.fresh ? watch(sidOf(page, item), part => { if (!e.dead && !e.ready) this.onpart(e, part) }) : () => {}
    const f = this.input; f.value = e.text; this.onchange(); f.focus({ preventScroll: true }); if (o.caret === 'end') f.setSelectionRange(f.value.length, f.value.length); else f.select()
    e.go = this.chain.then(async () => {
      if (e.dead) return
      if (item.style) { if (item.under) this.doc.write(page, item.under) }
      else if (e.fresh) {
        const at = item.quad[0]; let st = null
        if (o.from) { const n = o.from; try { if (n.style) { st = n.style; e.match = n.match ?? null } else { const under = n.under; if (under) this.doc.write(page, under); try { e.match = await this.open(page, n, () => !e.dead); st = await engine.style(sidOf(page, n)) } finally { if (under && n.after) this.doc.write(page, n.after) } } } catch (x) { if (e.dead) return; if ((x as Error).message !== 'stale') st = null } }
        else await start()
        st ??= await engine.plain(page.id, at.x, at.y)
        const k = n1(o.from?.ov.sizeMul), g = st.geom, S = g.size * k, co = Math.cos(g.angle), si = Math.sin(g.angle)
        e.item = { ...item, style: { ...st, fill: o.from?.ov.fill ?? st.fill, fill2: o.from?.ov.fill ? null : st.fill2, geom: { ...g, size: S, x: at.x - S * 0.33 * si, y: at.y + S * 0.33 * co } }, match: e.match ?? undefined }
        if (o.from?.ov.faceKey) e.ov.faceKey = o.from.ov.faceKey
      } else {
        if (item.under) this.doc.write(page, item.under)
        e.match = await this.open(page, item, () => !e.dead)
        if (e.dead) return
        if (e.ov.faceKey) await engine.refit(sidOf(page, item), e.ov.faceKey)
      }
      if (e.dead) return
      e.ready = true; await this.draw(e); if (e.dead) return
      if (this.cur === e) this.onchange()
      setTimeout(() => { if (this.cur === e) void this.lift() }, 160) // ready before anyone reaches for the border
      if (e.next.length) { // get the neighbours ready without holding up the typing
        e.linked = this.link(page, e.next, () => !e.dead).then(ok => { e.next = ok; e.linked = null; e.tied = true; if (ok.length && !e.dead) return this.draw(e).then(() => { if (this.cur === e) void this.lift() }) })
        e.linked.catch(() => {})
      }
      if (!item.style && !e.fresh && e.match?.hurried && engineAt() === 'worker') { e.more = this.closer(e).catch(x => console.error(x)).finally(() => { e.more = null; if (this.cur === e) this.onchange() }); this.onchange() }
    })
    e.go.then(quiet, quiet); e.go.catch(x => { if (e.dead) return; this.say((x as Error).message === 'stale' ? 'That changed while it was being matched. Try again.' : 'Could not match this text. Try boxing it again.', true); console.error(x); if (this.cur === e) this.cancel() })
  }

  private async link(p: Page, l: Item[], needed: () => boolean) { const ok: Item[] = []; for (const n of l) { try { await this.open(p, n, needed) } catch { break } if (!needed()) break; ok.push(n) } return ok }
  private async paint(p: Page, i: Item, text: string, { by = none, hand, ...ov }: Ov, next: Item[]): Promise<Drawn> {
    const x = ov.dx ?? 0, y = ov.dy ?? 0, sid = sidOf(p, i), alone = () => engine.render(sid, text, ov), push = () => engine.push(sid, p.id, text, ov, next.map(n => sidOf(p, n)))
    if (!next.length || Math.abs(x - by.x) > 0.75 || Math.abs(y - by.y) > 0.75) return { ...await alone(), grow: 0 } // moved by hand, so the others stay
    if (Math.abs(x) < 0.5) return push()
    // Resized from the left: the right side stays, and what comes after it only moves if it had to before.
    const d = await alone(); return Math.abs(d.grow + x) < 1 ? { ...d, grow: 0 } : push()
  }
  private pushed(l: Item[], dx: number) { const m = (q: Quad) => q.map(v => ({ x: v.x + dx, y: v.y })) as Quad; return dx ? l.map(n => ({ was: n, now: { ...n, id: uid(), quad: m(n.quad), box: m(n.quad), match: undefined } as Item })) : [] }

  /** The first match ran out of time. It is on screen already, so the rest of the fonts get their turn now, and the words are drawn again if one is closer. */
  private async closer(e: Edit) {
    const sid = sidOf(e.page, e.item); await e.linked?.catch(() => {}); if (e.dead) return
    const m = await engine.better(sid); if (!m || e.dead) return
    if (e.ov.faceKey) await engine.refit(sid, e.ov.faceKey)
    while (e.live && this.cur === e) await new Promise(r => setTimeout(r, 100)) // not under a moving hand
    if (e.dead) return; e.match = m; e.bare = null; e.up = null; await this.draw(e); if (this.cur === e) void this.lift()
  }
  /** Redraws with the latest text. Only one drawing runs at a time and it always ends on the newest text. */
  draw(e: Edit): Promise<void> {
    e.dirty = true
    if (!e.ready) return Promise.resolve()
    let tries = 0, last = '', quick = false
    return e.busy ??= (async () => {
      while (e.dirty && !e.dead) {
        e.dirty = false
        // Letters in their own size only move by whole pixels, so they stay the real ones. Sharp pictures keep their lines on whole pixels too.
        const at = e.ov, text = e.text, k = n1(at.sizeMul), own = k === 1, ov = { ...at, dx: own ? Math.round(at.dx ?? 0) : at.dx ?? 0, dy: own || !e.page.jpegQ ? Math.round(at.dy ?? 0) : at.dy ?? 0 }
        let d = e.item.style ? await engine.renderNew(e.page.id, e.item.style, text, plain(ov)) : await this.paint(e.page, e.item, text, ov, e.along && !e.linked ? e.next : [])
        if (e.dead) return
        e.drawn = await this.mend(e, d, k, ov); e.put = { k, by: at.by ?? none, dx: ov.dx, dy: ov.dy }; d = e.drawn
        if (text !== last) { quick = tries > 0; tries = 0; last = text }
        // While someone types quickly every word is shown, even when it needs another go to fit exactly.
        const again = await this.squeeze(e, tries), show = again && quick; if (e.dead) return
        if (again) { tries++; quick = false; e.dirty = true; if (!show) continue }
        // Only what is still wanted is shown. While a size is being chosen the letters on screen are ahead of this.
        const now = e.ov, mine = n1(now.sizeMul) === k && (!e.live || (now.dx === at.dx && now.dy === at.dy)); if (!mine && !show) continue
        if (e.hold && e.live && text === e.text) { // on a curved line the far end may land a little off
          // Letters that grow along a leaning line don't get wider in step with their size, so the size gives way and the box stays where the hand left it.
          const p = spot(d.box, e.hold.u, e.hold.v), x = p.x - e.hold.at.x, y = p.y - e.hold.at.y, w = width(e.live.box) / (width(d.box) || 1), z = this.stage.s, wide = k !== 1 && Math.abs(w - 1) < 0.2 && Math.abs(w - 1) * width(d.box) * z > 0.7
          if ((wide || Math.hypot(x, y) > 0.8) && e.hold.n++ < 3) { const by = e.ov.by ?? none; e.ov = { ...e.ov, sizeMul: wide ? Math.max(LEAST, Math.min(MOST, k * w)) : e.ov.sizeMul, dx: (e.ov.dx ?? 0) - x, dy: (e.ov.dy ?? 0) - y, by: { x: by.x - x, y: by.y - y } }; e.dirty = true; continue }
        }
        e.live = null; if (!this.busy()) e.up = null
        if (this.cur === e) { this.stage.try(d); this.stage.redraw(); this.onsync() }
      }
    })().finally(() => { e.busy = null })
  }
  set(ov: Overrides) { const e = this.cur; if (!e) return; if (e.live) { const x = (ov.dx ?? e.ov.dx ?? 0) - (e.ov.dx ?? 0), y = (ov.dy ?? e.ov.dy ?? 0) - (e.ov.dy ?? 0); e.live.box = e.live.box.map(p => ({ x: p.x + x, y: p.y + y })) as Quad } e.hold = null; e.ov = { ...e.ov, ...ov }; void this.draw(e); this.onsync() }
  // Size -------------------------------------------------------------------------
  busy: () => boolean = () => false // a hand is on the border
  onsize: () => void = () => {}
  /** Where the words are now, and how big. */
  shape(e: Edit): Shape { return e.live ?? { box: e.drawn!.box, k: e.put.k, by: e.put.by } }
  /** How far down the box the line is that the words stand on. */
  rise(e: Edit) { return e.item.style ? 0.78 : e.bare?.rise ?? 0.78 }
  /** Gets the picture without the words, so they can be scaled over it. */
  lift(from?: { box: Quad; dx: number; dy: number }): Promise<void> {
    const e = this.cur; if (!e?.ready || !e.drawn) return Promise.resolve()
    const next = this.trail(e); if (e.bare && e.bare.next === next.length) return Promise.resolve()
    return e.lifting ??= (async () => {
      const list: Patch[] = []; let rise = 0.78
      if (!e.item.style) {
        const b = await engine.render(sidOf(e.page, e.item), '', { faceKey: e.ov.faceKey, sizeMul: 1e-6 }), d = from ?? { box: e.drawn!.box, dx: e.put.dx, dy: e.put.dy }, a = axes(d.box); list.push(b) // with no size left, its box is where the line begins
        rise = Math.max(0.4, Math.min(1, ((b.box[0].x + d.dx - a.o.x) * a.e2.x + (b.box[0].y + d.dy - a.o.y) * a.e2.y) / a.h))
        for (const n of next) list.push(await engine.render(sidOf(e.page, n), '', {}))
      }
      e.bare = { list, rise, next: next.length }; e.up = null; if (e.live) this.float(e)
    })().catch(x => console.error(x)).finally(() => { e.lifting = null })
  }
  /** Sharp text that is drawn at another size comes back with a box that is far too tall (its letters count in other units). This puts the right one round it, and does nothing when the box is fine. */
  private async mend(e: Edit, d: Drawn, k: number, ov: Overrides): Promise<Drawn> {
    const S = e.match?.size, a = axes(d.box); if (!S || e.item.style) return d
    if (a.h < S * k * 2.5) { e.tall = a.h / k; return d }
    const w = e.item, old = w.ov.sizeMul && w.after ? height(w.box) / w.ov.sizeMul : 0
    if (!e.bare && this.cur === e) { e.drawn ??= d; await this.lift({ box: old ? w.box : d.box, dx: ov.dx ?? 0, dy: ov.dy ?? 0 }) }
    return { ...d, box: refit(d.box, (e.tall ?? (old || S * 0.95)) * k, this.rise(e)) }
  }
  /** Shows the letters at the size they are being given, before the engine has drawn them. */
  private float(e: Edit) {
    if (this.cur !== e || !e.bare || !e.live) return
    if (e.bare.next !== this.trail(e).length) { void this.lift(); return } // the words after it have joined since
    if (!e.up || e.up.text !== e.text || (e.live.k > e.up.from.k * 1.3 && e.put.k > e.up.from.k * 1.1)) { const d = e.drawn!, t = this.together(e); e.up = lift(e, { box: d.box, k: e.put.k, by: e.put.by }, e.bare.list, t, d.grow) }
    const u = e.up, st = this.stage
    st.try(u.base, c => {
      const l = e.live; if (!l) return; const f = l.k / u.from.k, a = u.from.box[0], b = l.box[0], put = (s: typeof u.word, k: number, dx: number, dy: number) => { if (!s) return; const p = st.at({ x: dx, y: dy }); c.imageSmoothingEnabled = st.s * k * (devicePixelRatio || 1) < 3; c.imageSmoothingQuality = 'high'; c.drawImage(s.img, p.x, p.y, s.w * st.s * k, s.h * st.s * k) }
      if (u.rest) put(u.rest, 1, u.rest.x + l.box[1].x - u.from.box[1].x, u.rest.y)
      if (u.word) put(u.word, f, b.x + (u.word.x - a.x) * f, b.y + (u.word.y - a.y) * f)
    }); st.redraw()
  }
  /** The words after it that can move along. */
  private trail(e: Edit) { return e.along && e.tied && !e.item.style ? e.next : [] }
  /** The words that move along with this one right now. */
  private together(e: Edit) { const by = e.ov.by ?? none; return e.bare?.next && Math.hypot((e.ov.dx ?? 0) - by.x, (e.ov.dy ?? 0) - by.y) < 1 ? e.next : [] }
  /** Puts the words at another size. Everything is worked out from `s`, so a long drag never drifts. `at` stays where it is. */
  resize(s: Shape, k: number, at: Pt | null, hold: Pt | null) {
    const e = this.cur; if (!e) return; if (Math.abs(k - 1) < 0.0015) k = 1
    const o = spot(s.box, side(e.ov), this.rise(e)), f = k / s.k; this.lay(e, s, k, at ? { x: s.by.x + (1 - f) * (at.x - o.x), y: s.by.y + (1 - f) * (at.y - o.y) } : s.by); e.ov.hand = true
    e.hold = at && hold ? { at, u: hold.x, v: hold.y, n: 0 } : null
  }
  /** Back to the size and the place it had. */
  reset() { const e = this.cur; if (!e) return; this.lay(e, this.shape(e), 1, none); e.ov.hand = true; e.hold = null }
  private lay(e: Edit, s: Shape, k: number, by: Pt) {
    const o = spot(s.box, side(e.ov), this.rise(e)), f = k / s.k, was = e.ov.by ?? none, x = by.x - s.by.x, y = by.y - s.by.y, now = this.now(e), g = k / (e.live?.k ?? e.put.k), loose = e.ov.fitWidth
    e.live = { box: s.box.map(p => ({ x: o.x + (p.x - o.x) * f + x, y: o.y + (p.y - o.y) * f + y })) as Quad, carets: now.carets.map(c => c * g), k, by }
    e.ov = { ...e.ov, sizeMul: k === 1 ? undefined : k, dx: (e.ov.dx ?? 0) - was.x + by.x, dy: (e.ov.dy ?? 0) - was.y + by.y, by, fitWidth: undefined }
    if (loose) this.onchange(); if (e.bare) this.float(e); else void this.lift(); this.stage.redraw()
  }
  step(e: Edit): Step { const s = this.shape(e); return { text: e.text, k: s.k, by: s.by, hand: !!e.ov.hand } }
  /** Remembers a size, so one undo brings it back. */
  keep(s: Step, how?: string) { const e = this.cur; if (!e) return; const l = e.past[e.past.length - 1], t = performance.now(); e.future = []; if (how && l?.how === how && l.text === s.text && t - l.t < 900) l.t = t; else e.past.push({ ...s, how, t }); this.onsize() }
  back(s: Step) {
    const e = this.cur; if (!e) return; this.lay(e, this.shape(e), s.k, s.by); e.ov.hand = s.hand; e.hold = null
    if (e.drawn && e.put.k === s.k && Math.abs(e.put.dx - (e.ov.dx ?? 0)) < 0.51 && Math.abs(e.put.dy - (e.ov.dy ?? 0)) < 0.51 && !e.busy) { e.live = null; e.up = null; this.stage.try(e.drawn) } else void this.draw(e)
    this.stage.redraw()
  }
  /** Takes back the last change of size, when nothing was typed since. Typing is taken back by the field itself. */
  unsize(redo = false): boolean {
    const e = this.cur; if (!e) return false; const from = redo ? e.future : e.past, s = from[from.length - 1]; if (!s || s.text !== e.text) return false
    from.pop(); const now = this.step(e); if (redo) e.past.push({ ...now, t: 0 }); else e.future.push(now); this.back(s); this.onsize(); this.onsync(); return true
  }
  /** Words that became too long for their sign or label are made smaller until they fit. Only when the engine knows how much room there is, and never after someone chose a size. */
  private async squeeze(e: Edit, tries: number): Promise<boolean> {
    if (tries > 2 || e.live || e.ov.hand || e.ov.fitWidth || !e.text.trim() || (e.text === e.item.orig && e.put.k === 1)) return false
    const m = room(e), by = e.put.by; if (!m || Math.hypot(e.put.dx - by.x, e.put.dy - by.y) > 1) return false
    if (!e.bare && this.cur === e) await this.lift(); if (e.dead || !e.drawn) return false
    const a = axes(e.drawn.box), r = this.rise(e), al = side(e.ov), o = spot(e.drawn.box, al, r), u = (o.x - by.x) * a.e1.x + (o.y - by.y) * a.e1.y, L = u - m.l - m.mx, R = m.r - m.mx - u
    const k0 = Math.max(LEAST, Math.min(1, (al === 0 ? R : al === 1 ? L : 2 * Math.min(L, R)) * e.put.k / a.w)), k = k0 > 0.995 ? 1 : k0; if (Math.abs(k - e.put.k) < 0.004) return false
    const rise = beside(e) ? 0 : (1 - k) * r / 2 * a.h / e.put.k, to = { x: -a.e2.x * rise, y: -a.e2.y * rise }; e.ov = { ...e.ov, sizeMul: k === 1 ? undefined : k, dx: to.x, dy: to.y, by: to }; return true
  }

  async font(key: string) {
    const e = this.cur; if (!e) return
    try { if (!e.item.style) await engine.refit(sidOf(e.page, e.item), key); if (this.cur === e) { e.bare = null; e.up = null; this.set({ faceKey: key === e.match?.faceKey ? undefined : key }); this.onchange() } } catch (x) { console.error(x); this.say('That font could not be loaded.', true) }
  }
  /** The same words in another font, only to look at. */
  async look(e: Edit, key: string): Promise<Patch | null> {
    const ov = { ...e.ov, faceKey: key, dx: 0, dy: 0, redraw: true }; if (e.item.style) return engine.renderNew(e.page.id, e.item.style, e.text, plain(ov))
    const sid = sidOf(e.page, e.item); await engine.refit(sid, key); return e.dead ? null : engine.render(sid, e.text, plain(ov))
  }
  /** The picture was misread, or there are new fonts to try. */
  rematch(orig?: string) {
    const e = this.cur; if (!e || e.item.style) return
    const old = e.item.orig, item = { ...e.item, orig: orig ?? old }, typed = e.text === old ? item.orig : e.text
    void engine.close(sidOf(e.page, e.item)); this.doc.opened.delete(sidOf(e.page, e.item))
    const p = e.page; if (e.item.after) this.doc.write(p, e.item.after)
    e.dead = true; this.cur = null; this.stage.try(null); if (e.item.after) this.doc.onpaint(p, e.item.after)
    p.items = p.items.map(i => i.id === item.id ? item : i)
    this.begin(p, item); const n = this.cur as Edit | null; if (n && typed !== n.text) { n.text = typed; n.ov = { ...e.ov, faceKey: undefined }; this.input.value = typed }
  }

  twins(e: Edit) { return e.item.style || !e.item.text ? [] : e.page.items.filter(i => i.id !== e.item.id && i.text === e.item.text && !i.style && !i.after) }
  changed(e: Edit) { return e.fresh ? e.text.trim() !== '' : e.text !== e.item.text || !same(e.ov, e.item.ov) }

  /** Keeps the edit. The next one can start right away, saving happens behind it. */
  finish(): Promise<unknown> {
    const e = this.cur; if (!e) return this.chain
    if (!this.changed(e)) { this.cancel(); return this.chain }
    if (e.live) void this.draw(e)
    const w = { quad: e.live?.box ?? e.drawn?.box ?? e.item.box, text: e.text }; this.waiting.push(w); this.late.add(e)
    this.pending++; this.cur = null; this.input.blur(); this.onchange()
    
    return this.chain = this.chain.then(async () => {
      try {
        await e.go; if (e.along && e.linked) await e.linked; if (e.more) { await Promise.race([e.more, new Promise(r => setTimeout(r, 5000))]); if (e.more) { void engine.want(''); await e.more } } await e.busy; if (e.dirty) await this.draw(e)
        if (e.dead || !e.drawn) return
        const { page, item } = e, d = e.drawn, doc = this.doc, clean = !item.style && e.text === item.orig && same(e.ov, {})
        const patch: Patch = { x: d.x, y: d.y, w: d.w, h: d.h, data: d.data }, under = d.w ? take(page.px, page.w, patch) : null
        const next: Item = { ...item, text: e.text, ov: e.ov, box: clean ? item.quad : d.box, under: clean ? null : under, after: clean || !d.w ? null : patch, match: e.match ?? undefined, moved: undefined }
        // Neighbours that moved keep a note of where they were, so editing this word again starts from the original.
        const shove = (n: Item, l: Item[], dx: number, old: Item) => { const m = this.pushed(l, dx); if (m.length) n.moved = m.map(q => ({ id: q.now.id, was: q.was })); for (const o of l) { const back = old.moved?.find(v => v.was.id === o.id); swap.set(back?.id ?? o.id, m.find(q => q.was === o)?.now ?? o) } }
        const list: { patch: Patch; was?: Patch | null }[] = [{ patch, was: item.after }], swap = new Map<string, Item | null>([[item.id, e.text.trim() ? next : null]])
        if (!item.style) shove(next, e.next, d.grow, item)
        if (e.all) {
          const twins = this.twins(e); let n = 0
          for (const t of twins) {
            if (e.dead) return
            this.work(`Changing ${++n} of ${twins.length} more`, (n - 1) / twins.length)
            const q = e.ov.by ?? none, r1 = height(t.quad) / (height(item.quad) || 1), by = { x: q.x * r1, y: q.y * r1 }, ov: Ov = { ...e.ov, dx: by.x, dy: by.y, by } // moved only as far as its new size asks for
            try {
              await this.open(page, t, () => !e.dead); if (ov.faceKey) await engine.refit(sidOf(page, t), ov.faceKey)
              const near = e.along ? await this.link(page, after(page, t), () => !e.dead) : [], r = await this.paint(page, t, e.text, ov, near), q: Patch = { x: r.x, y: r.y, w: r.w, h: r.h, data: r.data }
              if (q.w) { const to: Item = { ...t, text: e.text, ov, box: axes(r.box).h > height(d.box) * r1 * 2.5 ? refit(r.box, height(d.box) * r1, this.rise(e)) : r.box, under: take(page.px, page.w, q), after: q }; list.push({ patch: q }); shove(to, near, r.grow, t); swap.set(t.id, e.text.trim() ? to : null) }
            } catch (x) { if (e.dead) return; console.error(x); this.say('One of them could not be matched, it was left alone.', true) }
          }
          if (e.dead) return
          if (n) this.say(`Changed ${list.length} places`)
        } else this.say('')
        let items = page.items.flatMap(i => swap.has(i.id) ? swap.get(i.id) ?? [] : [i]); if (e.fresh && e.text.trim()) items = [...items, next]
        this.stage.try(null)
        doc.edit(page, list, items, [...swap.keys()], item.style ? undefined : sidOf(page, item)); if (e.text.trim()) this.onland(next.box)
      } catch (x) { if (e.dead) return; console.error(x); this.stage.try(null); if (e.item.after) { this.doc.write(e.page, e.item.after); this.doc.onpaint(e.page, e.item.after) } this.say('That change could not be finished.', true) }
    }).finally(() => { if (e.dead) return; this.late.delete(e); this.pending--; this.waiting = this.waiting.filter(q => q !== w); this.work(''); this.onchange() })
  }

  cancel() {
    const e = this.cur; if (!e) return
    e.dead = true; this.cur = null; this.input.blur(); if (!e.ready || e.more) void engine.want('')
    if (e.item.after) this.chain = this.chain.then(() => { this.doc.write(e.page, e.item.after!); this.stage.try(null); this.doc.onpaint(e.page, e.item.after) }); else this.stage.try(null)
    this.onchange()
  }
  settled() { return this.chain }

  /** Clears a whole piece of text, using its letter shapes so only the letters go. */
  async wipe(p: Page, i: Item) {
    const doc = this.doc; await this.finish(); if (this.doc !== doc) return
    this.chain = this.chain.then(async () => {
      if (this.doc !== doc || !p.items.includes(i)) return
      const rest = p.items.filter(q => q !== i), was = i.after
      try {
        if (i.under) this.doc.write(p, i.under)
        if (i.style) { if (i.under) this.doc.edit(p, [{ patch: i.under, was }], rest, [i.id]); return }
        await this.open(p, i, () => this.doc === doc); const r = await engine.render(sidOf(p, i), '', {}); if (this.doc !== doc) return
        this.doc.edit(p, [{ patch: { x: r.x, y: r.y, w: r.w, h: r.h, data: r.data }, was }], rest, [i.id])
      } catch (x) { if (this.doc !== doc) return; if (was) this.doc.write(p, was); throw x }
    }).catch(x => { console.error(x); this.say('That could not be removed.', true) })
    return this.chain
  }

  // Caret and selection, drawn from the real letter positions ---------------------
  private marks() { const u = units(this.cur!.text), at = [0]; for (const s of u) at.push(at[at.length - 1] + s.length); return at }
  private unit(i: number) { const m = this.marks(); let k = 0; while (k < m.length - 1 && m[k + 1] <= i) k++; return k }
  selection(): { a: number; b: number } { return { a: this.unit(this.input.selectionStart ?? 0), b: this.unit(this.input.selectionEnd ?? 0) } }
  /** Corners of a stretch of the edited text, in page pixels. */
  span(a: number, b: number): Quad | null {
    if (!this.cur?.drawn) return null; const d = this.now(this.cur)
    const [p, q, , s] = d.box, w = d.carets[d.carets.length - 1], g = this.cur!.item.style?.geom, ang = w > 0 ? Math.atan2(q.y - p.y, q.x - p.x) : g ? g.angle : Math.atan2(this.cur!.item.quad[1].y - this.cur!.item.quad[0].y, this.cur!.item.quad[1].x - this.cur!.item.quad[0].x)
    const P = (o: Pt, i: number) => { const u = d.carets[Math.min(i, d.carets.length - 1)]; return { x: o.x + u * Math.cos(ang), y: o.y + u * Math.sin(ang) } }
    return [P(p, a), P(p, b), P(s, b), P(s, a)]
  }
  private now(e: Edit): { box: Quad; carets: number[] } { return e.live ?? e.drawn! }
  box(): Quad { const e = this.cur!; return e.live?.box ?? e.drawn?.box ?? e.item.box }
  index(p: Pt): number {
    const m = this.marks(); if (!this.cur?.drawn) return m[m.length - 1]; const d = this.now(this.cur)
    const [o, q] = d.box, w = d.carets[d.carets.length - 1]; if (!w) return 0
    const u = ((p.x - o.x) * (q.x - o.x) + (p.y - o.y) * (q.y - o.y)) / w; let k = 0
    for (let i = 1; i < d.carets.length; i++) if (Math.abs(d.carets[i] - u) < Math.abs(d.carets[k] - u)) k = i
    return m[Math.min(k, m.length - 1)]
  }
}
const n1 = (v?: number) => v ?? 1
/** A box of the right height on the same line. In the one that is too tall, the line is 0.72 / 0.92 of the way down. */
const refit = (q: Quad, h: number, rise: number): Quad => { const a = axes(q), P = (p: Pt, v: number) => ({ x: p.x + a.e2.x * v, y: p.y + a.e2.y * v }), l = P(q[0], a.h * 0.72 / 0.92), r = P(q[1], a.h * 0.72 / 0.92); return [P(l, -rise * h), P(r, -rise * h), P(r, (1 - rise) * h), P(l, (1 - rise) * h)] }
const side = (o: Overrides) => o.align === 'center' ? 0.5 : o.align === 'right' ? 1 : 0
const plain = ({ by, hand, ...ov }: Ov): Overrides => ov
export { bounds, height, uid }
