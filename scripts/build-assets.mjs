// Collects the open fonts and the text reader model into public/.
import fs from 'node:fs'; import path from 'node:path'
const root = 'node_modules/@fontsource'
const core = new Set(`roboto inter open-sans lato noto-sans poppins nunito nunito-sans source-sans-3 ubuntu montserrat dm-sans work-sans rubik raleway manrope plus-jakarta-sans figtree outfit barlow barlow-condensed barlow-semi-condensed oswald rajdhani teko exo-2 saira saira-condensed titillium-web roboto-condensed roboto-mono jetbrains-mono fira-sans ibm-plex-sans arimo tinos cousine carlito caladea gelasio merriweather playfair-display lora pt-serif pt-sans eb-garamond noto-serif jost public-sans libre-franklin geist archivo archivo-narrow source-code-pro kanit chakra-petch`.split(' '))
const deco = new Set(`press-start-2p vt323 silkscreen pixelify-sans jersey-10 jersey-15 jersey-20 jersey-25 tiny5 micro-5 dotgothic16 handjet luckiest-guy bangers lilita-one titan-one bungee uncial-antiqua metamorphous medievalsharp pirata-one creepster special-elite ultra sigmar-one bowlby-one pacifico dancing-script caveat permanent-marker indie-flower lobster tektur black-ops-one michroma audiowide abril-fatface kalam patrick-hand`.split(' '))
fs.rmSync('public/fonts', { recursive: true, force: true }); fs.mkdirSync('public/fonts', { recursive: true })
const list = []; const pack = [], rest = []; let off = 0, off2 = 0
for (const id of fs.readdirSync(root).sort()) {
  const m = JSON.parse(fs.readFileSync(`${root}/${id}/metadata.json`))
  const isCore = core.has(id)
  const deva = id.includes('devanagari') || ['hind', 'mukta', 'poppins', 'baloo-2', 'kalam'].includes(id)
  const want = isCore ? [300, 400, 500, 600, 700, 800, 900] : [400, 500, 600, 700, 900]
  let ws = m.weights.filter(w => want.includes(w)); if (!ws.length) ws = [m.weights[0]]
  const base = ws.includes(400) ? 400 : ws[0]
  const faces = []
  const add = (w, style) => {
    const f = `${root}/${id}/files/${id}-latin-${w}-${style}.woff2`
    if (!fs.existsSync(f)) return
    const name = `${id}-${w}${style === 'italic' ? 'i' : ''}.woff2`, buf = fs.readFileSync(f)
    const face = { w, i: style === 'italic' ? 1 : 0, f: name }
    if (style === 'normal' && (w === base || (w === 700 && id !== 'noto-sans-devanagari'))) { face.p = [off, buf.length]; pack.push(buf); off += buf.length }
    else if (style === 'normal') { face.q = [off2, buf.length]; rest.push(buf); off2 += buf.length }
    else fs.writeFileSync(`public/fonts/${name}`, buf)
    if (deva && style === 'normal') {
      const d = `${root}/${id}/files/${id}-devanagari-${w}-normal.woff2`
      if (fs.existsSync(d)) { face.d = name.replace('.woff2', '-deva.woff2'); fs.copyFileSync(d, `public/fonts/${face.d}`) }
    }
    faces.push(face)
  }
  ws.forEach(w => add(w, 'normal'))
  if (isCore && m.styles.includes('italic')) [400, 700].filter(w => ws.includes(w)).forEach(w => add(w, 'italic'))
  if (faces.length) list.push({ id, name: m.family, tier: isCore ? 0 : deco.has(id) ? 2 : 1, faces })
}
fs.writeFileSync('public/fonts/base.pack', Buffer.concat(pack))
fs.writeFileSync('public/fonts/rest.pack', Buffer.concat(rest))
fs.writeFileSync('public/fonts/fonts.json', JSON.stringify(list))
const B = 'node_modules/@arcships/light-ocr-model-ppocrv6-small/bundle', T = 'node_modules/@arcships/light-ocr-model-ppocrv6-tiny/bundle'
fs.rmSync('public/models', { recursive: true, force: true }); fs.mkdirSync('public/models', { recursive: true })
for (const [a, b] of [[`${B}/det/inference.onnx`, 'det.onnx'], [`${B}/rec/inference.onnx`, 'rec.onnx'], [`${T}/det/inference.onnx`, 'det-tiny.onnx'], [`${T}/rec/inference.onnx`, 'rec-tiny.onnx'], [`${B}/rec/dictionary.json`, 'dict.json'], [`${T}/rec/dictionary.json`, 'dict-tiny.json']]) fs.copyFileSync(a, 'public/models/' + b)
fs.rmSync('public/pdf', { recursive: true, force: true }); for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) fs.cpSync('node_modules/pdfjs-dist/' + d, 'public/pdf/' + d, { recursive: true })
const size = d => fs.readdirSync(d).reduce((s, f) => s + fs.statSync(path.join(d, f)).size, 0)
console.log(list.length, 'families,', list.reduce((s, f) => s + f.faces.length, 0), 'faces, base pack', (off / 1e6).toFixed(1), 'MB, rest', (off2 / 1e6).toFixed(1), 'MB, fonts', (size('public/fonts') / 1e6).toFixed(1), 'MB, models', (size('public/models') / 1e6).toFixed(1), 'MB')

// The reader's own loader, with one change: it uses the memory it is given instead of always asking for 4 GB.
const O = 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', ask = 'new WebAssembly.Memory({initial:256,maximum:65536,shared:!0})', src = fs.readFileSync(O, 'utf8')
if (src.split(ask).length !== 2) throw new Error('onnxruntime-web changed, look at how it asks for memory')
fs.mkdirSync('src/ocr/ort', { recursive: true }); fs.writeFileSync('src/ocr/ort/ort-wasm-simd-threaded.mjs', src.replace(ask, '(globalThis.__room||' + ask + ')'))
