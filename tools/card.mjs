// node tools/card.mjs <work folder>, with the dev server up: draws both cards. Then python tools/bake.py <work folder>.
import { createRequire } from 'node:module'; import { writeFileSync } from 'node:fs'; const pw = createRequire(new URL('../package.json', import.meta.url))('playwright-core')
const b = await pw.chromium.launch({ channel: 'msedge' }), p = await b.newPage(); p.on('pageerror', e => console.log(e.message)); await p.goto('http://localhost:5199/tools/card.html'); await p.waitForFunction('window.ok')
for (const [n, r] of [['before', false], ['after', true]]) writeFileSync(`${process.argv[2]}/${n}.png`, Buffer.from((await p.evaluate(r => card(r), r)).split(',')[1], 'base64')); console.log(await p.evaluate(() => JSON.stringify(window.wide))); await b.close()
