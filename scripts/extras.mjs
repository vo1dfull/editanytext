// The live site shows a few pictures that are not ours to give away, so they are not in this repo.
// When EXTRAS_URL is set, this fetches them before a build. Without it the site builds with the joke card.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
const url = process.env.EXTRAS_URL
if (!url) { console.log('extras: none, building with the joke card'); process.exit(0) }
const r = await fetch(url)
if (!r.ok) throw new Error('extras: could not fetch them, ' + r.status)
const body = Buffer.from(await r.arrayBuffer()), sum = createHash('sha256').update(body).digest('hex')
if (!new URL(url).pathname.includes(sum.slice(0, 16))) throw new Error('extras: the file is not the one named in the address')
const { files, lines } = JSON.parse(body), root = new URL('../', import.meta.url)
const at = p => { const u = new URL(p, root); if (!u.href.startsWith(root.href)) throw new Error('extras: outside the project, ' + p); return u }
for (const [p, data] of Object.entries(files)) writeFileSync(at(p), Buffer.from(data, 'base64'))
for (const [p, pairs] of Object.entries(lines)) {
  const text = readFileSync(at(p), 'utf8').replaceAll('\r\n', '\n').split('\n')
  for (const [from, to] of pairs) {
    const n = text.indexOf(from)
    if (n < 0 || text.indexOf(from, n + 1) >= 0) throw new Error('extras: a line in ' + p + ' has changed, make the extras again')
    text[n] = to
  }
  writeFileSync(at(p), text.join('\n'))
}
console.log('extras: ' + Object.keys(files).length + ' pictures, ' + Object.values(lines).flat().length + ' lines')
