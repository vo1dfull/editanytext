// Draws the sample picture on the front page: a made-up game, all original.
import { chromium } from 'playwright-core'; import fs from 'node:fs'
const f = (n, x) => `@font-face{font-family:${n};src:url(data:font/woff2;base64,${fs.readFileSync(`node_modules/@fontsource/${x}.woff2`).toString('base64')})}`
let seed = 11; const R = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (b - a) * seed / 2147483647 }
const mix = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('')
const W = 1280, H = 760; let g = `<rect width="${W}" height="${H}" fill="#f4b58a"/>`
for (let i = 0; i < 14; i++) g += `<rect y="${i * 34}" width="${W}" height="35" fill="${mix('#e8795a', '#fbd9a0', i / 13)}"/>`
g += `<circle cx="930" cy="300" r="104" fill="#fff0c4"/><circle cx="930" cy="300" r="128" fill="#fff0c4" opacity=".28"/>`
for (let k = 0; k < 6; k++) { // faceted ridges
  const y = 330 + k * 66, A = mix('#c96a5c', '#2b2440', k / 5), B = mix('#a34d55', '#17142b', k / 5), P = []; for (let x = -60; x <= W + 90; x += 74 - k * 4) P.push([x + R(-16, 16), y + R(-58, 40) * (1 - k * 0.08)])
  for (let i = 0; i < P.length - 1; i++) { const [a, b] = [P[i], P[i + 1]], m = [(a[0] + b[0]) / 2 + R(-20, 20), H]; g += `<path d="M${a}L${b}L${b[0]} ${H}L${a[0]} ${H}Z" fill="${mix(A, B, R())}"/><path d="M${a}L${b}L${m[0]} ${Math.min(H, a[1] + R(60, 190))}Z" fill="${mix(A, B, R())}"/>` }
}
const kite = (x, y, s, r, a, b, c) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${s})"><path d="M0 -60L38 0L0 84L-38 0Z" fill="${a}"/><path d="M0 -60L38 0L0 0Z" fill="${b}"/><path d="M0 0L0 84L-38 0Z" fill="${b}"/><path d="M0 84q26 34 -4 66t10 74" fill="none" stroke="${c}" stroke-width="3.5"/><path d="M-4 124l-14 -8v18zM-4 124l14 -8v18zM0 176l-14 -8v18zM0 176l14 -8v18z" fill="${c}"/></g>`
g += kite(1090, 170, 1.15, 24, '#d8413a', '#f0643f', '#7d2430') + kite(760, 118, 0.62, -18, '#23607a', '#2f86a0', '#1c4457') + kite(1180, 420, 0.5, 38, '#f3c14b', '#ffe08a', '#a86a1e')
const rows = [['1', 'Marlowe', '4', '3', '9,310'], ['2', 'others', '4', '2', '8,745'], ['3', 'TinCanTam', '4', '1', '7,980'], ['4', 'juno_flies', '3', '0', '6,120'], ['5', 'Big Weather', '3', '0', '5,455']]
const html = `<style>${f('T', 'lilita-one/files/lilita-one-latin-400-normal')}${f('B', 'saira/files/saira-latin-600-normal')}${f('M', 'saira/files/saira-latin-400-normal')}
body{margin:0;width:${W}px;height:${H}px;position:relative;overflow:hidden;font:400 24px M;color:#fff}svg{position:absolute}h1{position:absolute;left:72px;top:56px;margin:0;font:400 92px/1 T;color:#fff;text-shadow:0 5px 0 #7d2430}p{position:absolute;left:76px;top:164px;margin:0;font:600 25px B;color:#4a1a2a}
table{position:absolute;left:72px;top:232px;width:690px;border-collapse:collapse}td{background:#1b1730;padding:0 22px;height:66px;border-bottom:4px solid #2b2440}td:nth-child(2){font:600 29px B;color:#ffd27a;width:300px}tr.me td{background:#f0643f}tr.me td:nth-child(2){color:#fff}td:last-child{text-align:right;font:600 27px B}</style>
<svg width="${W}" height="${H}" shape-rendering="geometricPrecision">${g}</svg><h1>Kite Derby</h1><p>Round 4 results, strong wind from the west</p><table>${rows.map((r, i) => `<tr class="${i === 1 ? 'me' : ''}">${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`
const b = await chromium.launch({ channel: 'msedge' }), p = await b.newPage({ viewport: { width: W, height: H } })
await p.setContent(html); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(200); await p.screenshot({ path: 'public/sample.png' })
await p.goto('http://localhost:5199/bench/ocr.html'); await p.waitForFunction('window.ready')
const r = await p.evaluate(x => window.go(...x), ['data:image/png;base64,' + fs.readFileSync('public/sample.png').toString('base64'), false])
fs.writeFileSync('public/sample.json', JSON.stringify(r.runs.map(q => ({ text: q.text, conf: +q.conf.toFixed(3), quad: q.quad.map(v => ({ x: +v.x.toFixed(1), y: +v.y.toFixed(1) })) }))))
console.log(r.runs.map(q => q.text).join(' | ')); await b.close()
