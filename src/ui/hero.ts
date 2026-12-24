import './hero.css'
import wide from './hero/wide.webp?url'
import side from './hero/side.webp?url'
import tall from './hero/tall.webp?url'
import small from './hero/small.webp?url'
import photo from './hero/motel.jpg?url'
import before from './hero/before.webp?url'
import after from './hero/after.webp?url'
import pWide from './hero/paper-wide.webp?url'
import pSide from './hero/paper-side.webp?url'
import pTall from './hero/paper-tall.webp?url'
import pSmall from './hero/paper-small.webp?url'
import pBefore from './hero/paper-before.webp?url'
import pAfter from './hero/paper-after.webp?url'
import notice from './hero/notice.pdf?url'
import { Glass, VIEWS, path as along, under, type Scene, type View } from './hero/glass'

// A joke card and a magic glass. The name on the card is FOGELL, and through the glass it is McLOVIN.
// Drawn live. The still under it is the first moment of the loop, so nothing jumps, and it stays where there is no WebGL or less motion is asked for.

// The page about PDFs has a notice on paper instead, and it opens as a PDF.
const paper = document.body.dataset.page === 'pdf'
export const SCENE: Scene = paper ? { before: pBefore, after: pAfter, round: .004, word: [338 / 1024 - 1, 1 - 766 / 645] } : { before, after, round: .075, word: [844 / 800 - 1, 1 - 386 / 504] }
const STILL: Record<keyof typeof VIEWS, string> = paper ? { wide: pWide, side: pSide, tall: pTall, small: pSmall } : { wide, side, tall, small }
const ALT = paper ? 'A notice on a sheet of paper. It says the lift will be fixed by Friday. Through a glass lens gliding over it, it says Monday.' : 'A joke membership card from Aloha Island that says FOGELL. Through a glass lens gliding over it, the name reads McLOVIN.'

const path = (v: View, t: number) => along(v, t, SCENE.word)

/** `el` fills whatever box it is put in. */
export function hero(): { el: HTMLElement; play(): void; stop(): void; photo: string } {
  const el = document.createElement('div'), inn = document.createElement('div'), img = new Image()
  el.className = 'hero'; inn.className = 'hero-in'; img.alt = ALT; img.decoding = 'async'; img.draggable = false; inn.append(img); el.append(inn)
  const calm = matchMedia('(prefers-reduced-motion: reduce)'); let v: View = VIEWS.wide, on = false, seen = false, dead = false, glass: Glass | null = null, cv: HTMLCanvasElement | null = null, raf = 0
  let t = 0, last = 0, rate = 1, sharp = 1, slow = 0, count = 0 // time in the loop, and how fine the picture is
  let hand: [number, number] | null = null, idle = 0, off = [0, 0], vel = [0, 0], tilt: [number, number] = [0, 0], from: [number, number] | null = null, moved = false // the visitor's hand on the glass

  const fit = () => {
    const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return
    const a = w / h, k = a > 1.75 ? 'wide' : a > 1.3 ? 'side' : a > 1 ? 'small' : 'tall'; v = VIEWS[k]; inn.style.setProperty('--w', String(v.w)); inn.style.setProperty('--h', String(v.h)); if (img.getAttribute('src') !== STILL[k]) img.src = STILL[k]
  }
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame); if (!glass || !cv) return
    const real = last ? now - last : 0, dt = Math.min(.05, real / 1000); last = now
    if (hand && idle && now > idle) hand = null
    rate += ((hand || Math.hypot(off[0], off[1]) > .05 ? 0 : 1) - rate) * (1 - Math.exp(-dt * 5)); t += dt * rate
    const p = path(v, t), want = hand ? under(v, { at: p, tilt }, hand[0], hand[1]) : p, om = hand ? 11 : 3 // it follows softly, and drifts back slowly
    for (const i of [0, 1]) { const goal = want[i] - p[i], x = off[i] - goal, j = vel[i] + om * x, e = Math.exp(-om * dt); off[i] = goal + (x + j * dt) * e; vel[i] = (vel[i] - om * j * dt) * e }
    const a = path(v, t - .02), b = path(v, t + .02), lean = (i: 0 | 1) => Math.max(-.12, Math.min(.12, -((b[i] - a[i]) / .04 * rate + vel[i]) * .055)); tilt = [lean(0), lean(1)]
    const w = inn.clientWidth, h = inn.clientHeight, k = Math.min(devicePixelRatio, 3, Math.sqrt(3.6e6 / (w * h))) * sharp
    glass.draw(v, { at: [p[0] + off[0], p[1] + off[1]], tilt }, Math.round(w * k), Math.round(h * k)); if (!cv.classList.contains('hero-on')) cv.classList.add('hero-on')
    // A device that cannot keep up gets a slightly coarser picture.
    if (real > 0 && real < 250) { slow += real; if (++count === 40) { if (slow / count > 23 && sharp * k > .8) sharp *= .8; slow = count = 0 } }
  }
  const halt = () => { cancelAnimationFrame(raf); raf = last = slow = count = 0 }
  const drop = () => { halt(); glass?.free(); glass = null; cv?.remove(); cv = null; hand = null; off = [0, 0]; vel = [0, 0]; t = 0 }
  const run = () => {
    if (!on || calm.matches || dead) { drop(); return } if (!seen || document.hidden) { halt(); return }
    if (glass) { if (!raf) raf = requestAnimationFrame(frame); return } if (cv) return
    const c = cv = document.createElement('canvas'); c.setAttribute('aria-hidden', 'true'); c.addEventListener('webglcontextlost', e => { e.preventDefault(); if (cv === c) { dead = true; drop() } })
    // Not before the page itself has nothing left to do.
    const go = async () => {
      if (cv !== c) return
      try { const g = await Glass.make(c, SCENE); if (cv !== c) { g.free(); return } glass = g; inn.append(c); run() } catch (x) { if (cv === c) { dead = true; drop() } if (import.meta.env.DEV) console.warn(x) }
    }
    const calmDown = () => 'requestIdleCallback' in window ? requestIdleCallback(() => void go(), { timeout: 2500 }) : setTimeout(() => void go(), 500)
    if (document.readyState === 'complete') calmDown(); else addEventListener('load', calmDown, { once: true })
  }

  // The glass can be taken with a mouse or a finger. A finger that goes up or down still scrolls the page, and a tap is still a tap.
  const spot = (e: PointerEvent): [number, number] => {
    const r = inn.getBoundingClientRect(), a = v.w / v.h, m = (x: number, l: number) => Math.max(-l, Math.min(l, x)), up = e.pointerType === 'touch' ? v.R * .35 : 0
    return [m(((e.clientX - r.left) / r.width * 2 - 1) * a, a - v.R * 1.06), Math.max(v.R - .82, m(1 - (e.clientY - r.top) / r.height * 2 + up, .96 - v.R))]
  }
  el.addEventListener('pointerdown', e => { from = [e.clientX, e.clientY]; moved = false })
  el.addEventListener('pointermove', e => {
    if (!glass) return; if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 8) moved = true
    if (e.pointerType === 'mouse' || moved) { hand = spot(e); idle = e.pointerType === 'mouse' ? performance.now() + 2600 : 0 }
  })
  const let_go = (e: PointerEvent) => { from = null; if (e.type !== 'pointerup' || e.pointerType !== 'mouse') hand = null }
  for (const k of ['pointerup', 'pointercancel', 'pointerleave'] as const) el.addEventListener(k, let_go)
  el.addEventListener('click', e => { if (moved) { e.stopPropagation(); moved = false } }, true)

  new ResizeObserver(() => { fit(); run() }).observe(el)
  new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; run() }, { threshold: .15 }).observe(el)
  document.addEventListener('visibilitychange', run); calm.addEventListener('change', run)
  if (import.meta.env.DEV) Object.assign(el, { peek: () => ({ t, sharp, live: !!glass && !!raf, hand: !!hand, off: Math.hypot(off[0], off[1]) }) })
  return { el, play() { if (!on) dead = false; on = true; fit(); run() }, stop() { on = false; run() }, photo: paper ? notice : photo }
}
