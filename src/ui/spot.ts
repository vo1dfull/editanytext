import '@fontsource/instrument-sans/latin-400.css'
import '@fontsource/instrument-sans/latin-500.css'
import '@fontsource/instrument-sans/latin-600.css'
import { $, h } from './dom'
import rounds from './spot/rounds.json'

// Spot the edit. Every round is a photo where the editor changed one line. The lines are buttons, so it works with a keyboard too.
const pics = import.meta.glob<string>('./spot/*.webp', { eager: true, query: '?url', import: 'default' }), url = (n: string) => pics[`./spot/${n}.webp`]
const photo = $('photo'), after = $('after'), hint = $('hint'), title = document.querySelector('h1')!, dots = $('dots')
let at = 0, hits: boolean[] = [], sure = -1
const touch = matchMedia('(pointer: coarse)')

const show = (first = false) => {
  sure = -1
  const r = rounds[at], now = new Image(), was = new Image()
  photo.className = ''; photo.style.setProperty('--r', String(r.w / r.h)); after.replaceChildren(); title.textContent = 'One line in this photo is fake'; hint.textContent = `Photo ${at + 1} of ${rounds.length}. ${touch.matches ? 'Tap' : 'Click'} the line you don’t trust.`
  now.src = url(r.id + '-b'); now.alt = `${r.alt} One line in it was changed.`; now.draggable = false; was.src = url(r.id + '-a'); was.alt = ''; was.className = 'was'; was.draggable = false
  // Places are in parts of the photo, and the lean of each line in degrees.
  const lines = r.lines.map((l, i) => h('button', { 'aria-label': l.t, style: `left:${l.x * 100}%;top:${l.y * 100}%;width:${l.w * 100}%;height:${l.h * 100}%;--a:${l.a}deg;transform:rotate(${l.a}deg)`, onclick: (e: MouseEvent) => { e.stopPropagation(); touch.matches && e.detail ? aim(near(e)) : pick(i) } }))
  photo.replaceChildren(now, was, ...lines)
  dots.replaceChildren(...rounds.map((_, i) => h('li', { className: i === at ? 'now' : i < at ? hits[i] ? 'hit' : 'miss' : '' })))
  if (!first) scrollTo({ top: 0 }); if (rounds[at + 1]) new Image().src = url(rounds[at + 1].id + '-b')
}

/** The line closest to a finger, so small print can be tapped too. */
function near(e: MouseEvent) {
  let best = 0, least = Infinity
  photo.querySelectorAll('button').forEach((b, i) => { const q = b.getBoundingClientRect(), d = Math.hypot(Math.max(q.left - e.clientX, 0, e.clientX - q.right), 2 * Math.max(q.top - e.clientY, 0, e.clientY - q.bottom)) + Math.abs(e.clientY - (q.top + q.bottom) / 2) / 100; if (d < least) { least = d; best = i } }); return best
}
/** A finger covers what it taps, so on a touch screen the line is marked first and a button settles it. */
function aim(i: number) {
  if (photo.classList.contains('done')) return
  const b = photo.querySelectorAll('button'); if (sure >= 0) b[sure].classList.remove('aim'); b[sure = i].classList.add('aim')
  after.replaceChildren(h('p.line', null, `“${rounds[at].lines[i].t}”`), h('div', null, h('button.solid', { onclick: () => pick(i) }, 'This one is fake')))
}
photo.onclick = e => { if (touch.matches && photo.querySelector('button')) aim(near(e)) }

function pick(i: number) {
  const r = rounds[at], ok = i === r.fake, b = photo.querySelectorAll('button'); if (photo.classList.contains('done')) return
  hits[at] = ok; photo.classList.add('done'); b.forEach(x => { x.tabIndex = -1; x.classList.remove('aim') }); if (!ok) b[i].classList.add('you'); b[r.fake].classList.add('it'); dots.children[at].className = ok ? 'hit' : 'miss'
  title.textContent = ok ? 'Yes, that one' : 'No, that one is real'; hint.textContent = ok ? 'Here’s what it said before.' : 'The blue box is the one we changed.'
  const old = h('button.text', null, 'Hold to see the original'), look = (on: boolean) => photo.classList.toggle('old', on)
  old.onpointerdown = e => { old.setPointerCapture(e.pointerId); look(true) }; old.onpointerup = old.onpointercancel = old.onblur = () => look(false); old.oncontextmenu = e => e.preventDefault(); old.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); look(true) } }; old.onkeyup = () => look(false)
  const next = h('button.solid', { onclick: () => { at++; at < rounds.length ? show() : end() } }, at + 1 < rounds.length ? 'Next photo' : 'See your score')
  after.replaceChildren(h('p.swap', null, r.pre, h('del', null, r.from), ' ', h('ins', null, r.to), r.post), h('div', null, old, next)); next.focus({ preventScroll: true })
}

function end() {
  const n = hits.filter(Boolean).length, all = rounds.length, text = `I caught ${n} of ${all} fake lines. Can you spot the edit?`, link = 'https://editanytext.in/spot-the-edit'
  title.textContent = n === all ? 'Nothing gets past you' : n >= all - 2 ? 'Good eyes' : n >= 2 ? 'They blend in, don’t they' : 'We fooled you'
  hint.textContent = 'Every fake line was typed in with this editor.'; photo.className = 'end'; photo.replaceChildren(h('p.score', { 'aria-label': `${n} of ${all}` }, String(n), h('small', null, `/${all}`)))
  const share = h('button.solid', { onclick: async () => { try { if (navigator.share && touch.matches) await navigator.share({ text, url: link }); else { await navigator.clipboard.writeText(`${text} ${link}`); share.textContent = 'Copied' } } catch { /* they closed it */ } } }, 'Challenge a friend')
  after.replaceChildren(h('div', null, h('button.text', { onclick: () => { at = 0; hits = []; show() } }, 'Play again'), share)); share.focus({ preventScroll: true }); scrollTo({ top: 0 })
}
show(true)
