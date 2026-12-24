// PAPER=1 for the notice on the PDF page. AT= for another address
// node tools/look.mjs <out.png> <view> <times> <scale> [crop x,y,w,h as parts of the frame]
import { createRequire } from 'node:module'; import { writeFileSync } from 'node:fs'; const pw = createRequire(new URL('../package.json', import.meta.url))('playwright-core')
const [, , out, view = 'wide', times = '0', k = '2'] = process.argv, b = await pw.chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11'] }), p = await b.newPage({ viewport: { width: 1100, height: 600 } })
p.on('console', m => m.type() === 'error' && console.log(m.text().slice(0, 1500))); p.on('pageerror', e => console.log(e.message.slice(0, 1500))); await p.goto((process.env.AT ?? 'http://localhost:5199/') + 'test/glass.html' + (process.env.PAPER ? '?paper' : '')); await p.waitForFunction('window.ok')
let i = 0; for (const v of view.split(',')) for (const t of times.split(',')) { const d = await p.evaluate(([v, t, k]) => shot(v, t, k), [v, +t, +k]); writeFileSync(out.replace('.png', `-${i++}.png`), Buffer.from(d.split(',')[1], 'base64')) } await b.close()
