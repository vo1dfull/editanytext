type Kid = Node | string | number | null | undefined | false | Kid[]
/** Tiny element helper: h('button.big', { onclick }, 'Save') */
export function h<T extends HTMLElement = HTMLElement>(tag: string, props?: Record<string, any> | null, ...kids: Kid[]): T {
  const [name, ...cls] = tag.split('.'), e = document.createElement(name || 'div') as T
  if (cls.length) e.className = cls.join(' ')
  if (name === 'button') (e as any).type = 'button'
  for (const [k, v] of Object.entries(props ?? {})) if (v !== undefined && v !== null && v !== false) k in e && k !== 'list' ? (e as any)[k] = v : e.setAttribute(k, v === true ? '' : String(v))
  const put = (k: Kid) => { if (Array.isArray(k)) k.forEach(put); else if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k)) }
  put(kids); return e
}
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

/** Minus, value, plus. Holding a button keeps going. */
export function stepper(label: string, read: () => string, step: (d: 1 | -1) => void, reset: () => void) {
  const val = h('button.val', { title: 'Back to how it was', onclick: () => { reset(); sync() } })
  const b = (d: 1 | -1, t: string) => {
    let t0 = 0, held = false; const stop = () => { clearTimeout(t0); clearInterval(t0) }, one = () => { step(d); sync() }
    return h('button.step', { 'aria-label': `${label} ${d > 0 ? 'up' : 'down'}`, onpointerdown: (e: PointerEvent) => { if (e.button) return; held = false; t0 = window.setTimeout(() => { held = true; t0 = window.setInterval(one, 70) }, 380) }, onpointerup: stop, onpointerleave: stop, onpointercancel: stop, onclick: () => { if (!held) one(); held = false } }, t)
  }
  const el = h('div.row', { role: 'group', 'aria-label': label }, h('span.lab', null, label), val, h('span.stepper', null, b(-1, '−'), b(1, '+')))
  const sync = () => { val.textContent = read() }; sync()
  return { el, sync }
}

/** One of a few, side by side. The label is only spoken unless it asks for a row. */
export function choice<T extends string>(label: string, opts: [T, string][], get: () => T, set: (v: T) => void, row = false) {
  const bs = opts.map(([v, t]) => h('button', { onclick: () => { set(v); sync() } }, t))
  const sync = () => bs.forEach((b, i) => b.setAttribute('aria-pressed', String(opts[i][0] === get()))); sync()
  const seg = h('div.seg', { role: 'group', 'aria-label': label }, bs)
  return { el: row ? h('div.row', null, h('span.lab', null, label), seg) : seg, sync }
}
export function toggle(label: string, on: boolean, set: (v: boolean) => void) {
  const c = h<HTMLInputElement>('input', { type: 'checkbox', role: 'switch', checked: on, onchange: () => set(c.checked) }); return h('label.row.switch', null, h('span.lab', null, label), c)
}
export const icon = (d: string) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = d; return s }

/** A plain question. Resolves to the button's value, or null when closed. */
export function dialog(o: { title: string; body?: string; small?: string; field?: { type: string; label: string }; yes: string; no?: string | false }): Promise<string | null> {
  return new Promise(done => {
    const field = o.field && h<HTMLInputElement>('input', { type: o.field.type, placeholder: o.field.label, 'aria-label': o.field.label, autocomplete: 'off' })
    const d = h<HTMLDialogElement>('dialog', { 'aria-label': o.title }, h('form', { method: 'dialog', onsubmit: (e: Event) => { e.preventDefault(); out = field ? field.value : 'yes'; d.close() } }, h('h2', null, o.title), o.body && h('p', null, o.body), o.small && h('small', null, o.small), field, h('div.ends', null, o.no !== false && h('button.grey', { onclick: () => d.close() }, o.no ?? 'Cancel'), h('button.solid', { type: 'submit' }, o.yes))))
    let out: string | null = null
    d.addEventListener('close', () => { d.remove(); done(out) }); document.body.append(d); d.showModal(); (field ?? d.querySelector<HTMLElement>('.solid'))?.focus()
  })
}
export const hex = (c: number[]) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
export const rgb = (s: string) => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)) as [number, number, number]
