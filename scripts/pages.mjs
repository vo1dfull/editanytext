// The pages for one kind of file each. They are the front page with other words, so the editor on them is the same one.
// vite.config.ts writes them next to index.html before it starts. Change them here, not there.
import { readFileSync, writeFileSync } from 'node:fs'

const SITE = 'https://editanytext.in/'
const qa = list => `<dl>\n${list.map(([q, ...a]) => `        <div class="qa"><dt>${q}</dt><dd>${a.map(p => `<p>${p}</p>`).join('')}</dd></div>`).join('\n')}\n      </dl>`
const img = (n, w, h, alt) => `<img src="/src/ui/hero/${n}.webp" width="${w}" height="${h}" loading="lazy" decoding="async" alt="${alt}">`

export const PAGES = [{
  slug: 'edit-text-in-image', kind: 'image', link: 'Edit text in an image',
  title: 'Edit text in an image online, free and in the same font | EditAnyText',
  description: 'Change the words in a JPG, PNG or screenshot. Tap the text, type over it, and the font, size, colour and blur stay the same. Free, no sign-up, nothing uploaded.',
  h1: 'Edit the text in an image', choose: 'Choose an image', share: 'share.jpg',
  more: `<h2>One letter turns a motel into a hotel</h2>
      <p class="lead">This is a real photo, changed with this editor. The old word came out, the new one went in, and the paint, the grain and the soft edges of the sign carried over.</p>
      <div class="pair">
        <figure>${img('sign-before', 1056, 690, 'A yellow road sign in front of a palm tree. It says MOTEL.')}<figcaption>Before</figcaption></figure>
        <figure>${img('sign-after', 1056, 690, 'The same photo. The sign now says HOTEL in the same lettering.')}<figcaption>After</figcaption></figure>
      </div>
      <h2>How to edit text in an image</h2>
      <ol class="how">
        <li><h3>Open it</h3><p>Choose a JPG, PNG or WebP, drop it on the page, or paste a screenshot with Ctrl+V.</p></li>
        <li><h3>Tap the words</h3><p>Every line it can read becomes something you can tap.</p></li>
        <li><h3>Type yours</h3><p>The new words show up in the picture while you type.</p></li>
        <li><h3>Save it</h3><p>Same size as before, as a PNG, JPG, WebP or PDF.</p></li>
      </ol>
      <h2>What it copies from the old words</h2>
      ${qa([
    ['The font', 'It measures the letters and looks for the closest of 158 font families. You can also pick from the list yourself.'],
    ['The colour and the thickness', 'Taken from the ink in the picture, so faded print stays faded and bold stays bold.'],
    ['The blur and the grain', 'A sharp word on a soft photo looks fake. The new letters get the same softness as the ones around them.'],
    ['The angle', 'Signs, boxes and papers are rarely photographed straight on. The new words lean the same way the old ones did.'],
    ['The background', 'Whatever was behind the old word is filled back in before the new one goes on top.'],
  ])}
      <h2>Questions about images</h2>
      ${qa([
    ['Can I edit a JPG or PNG without Photoshop?', 'Yes. You don’t need layers or the original design file. The flat picture is enough.'],
    ['Can I change the text in a screenshot?', 'Yes, and screenshots usually come out best, because the letters are sharp and the background is plain. You can paste one straight in.'],
    ['Can I add words that weren’t there?', 'Yes. Tap Add, then tap where they should go.'],
    ['Can I make the text bigger or move it?', 'Yes. Pull a corner of the blue box to change the size, or drag the words somewhere else.'],
    ['Can I hide a number or a name?', 'Yes, there’s a tool for that. Use Solid for anything private, because blurred text can sometimes be guessed back.'],
    ['What if the match looks wrong?', 'Tap Style. You can change the font, size, thickness, colour and blur by hand. Handwriting, curved text and strong glare are the hardest.'],
  ])}`,
}, {
  slug: 'edit-pdf-text', kind: 'pdf', link: 'Edit the text in a PDF',
  title: 'Edit PDF text online, free and in the same font | EditAnyText',
  description: 'Tap a line in a PDF, type something else, and it keeps the same font and size. Works on scanned PDFs too. Free, no sign-up, and your file stays on your device.',
  h1: 'Edit the text in a PDF', choose: 'Choose a PDF', try: 'Try it on a PDF', share: 'share-pdf.jpg', ogTitle: 'Edit the text in a PDF', ogDescription: 'Tap a line, type something else. Same font, same page. Works on scans too.',
  shareAlt: 'Edit the text in a PDF. A magnifying glass over a paper notice turns the word Friday into Monday.',
  more: `<h2>Friday was never going to happen</h2>
      <p class="lead">Someone always spots the wrong date after the PDF is finished and the original file is gone. Open it here, tap the line and type the right one. The rest of the page stays where it was.</p>
      <ol class="steps day">
        <li><span class="shot">${img('day-before', 760, 290, 'A line in a PDF that says It will be fixed by Friday. The word Friday has a blue box around it.')}<i></i></span><h3>Tap the line</h3><p>Typed or scanned, it works the same way.</p></li>
        <li><span class="shot typed" aria-hidden="true"><b>Monday</b></span><h3>Type the right one</h3><p>You see it on the page while you type.</p></li>
        <li><span class="shot">${img('day-after', 760, 290, 'The same line. It now says It will be fixed by Monday, in the same font.')}</span><h3>Save the PDF</h3><p>Same page size, same look.</p></li>
      </ol>
      <h2 class="gap">What happens to your PDF</h2>
      ${qa([
    ['Pages you don’t touch', 'They’re copied into the new file exactly as they were.'],
    ['Pages you change', 'They’re saved as a sharp picture of the page, with text on top that you can still select and copy. Links and form boxes on those pages stop working.'],
    ['The old words', 'They’re gone from the page, not hidden under a white box. Nobody can select them or move something aside to read them.'],
    ['Your file', 'It never leaves your device. The PDF is opened, changed and saved inside your browser.'],
  ])}
      <h2>Questions about PDFs</h2>
      ${qa([
    ['Can I edit a PDF without Adobe Acrobat?', 'Yes. It runs in your browser and there’s nothing to install or sign up for.'],
    ['Will the font change?', 'Many PDFs carry their own fonts, and then your new words use the same one. If a letter you need isn’t in there, or the page is a scan, it finds the closest of 158 font families.'],
    ['Can I edit a scanned PDF?', 'Yes. It reads the words from the picture of the page, and gives yours the same ink and the same softness.'],
    ['Can I change more than one page?', 'Yes. Turn the pages and change what you like. They’re all saved together in one PDF.'],
    ['What about a PDF with a password?', 'It asks for the password and opens it. Once you change something, the copy you save has no password on it.'],
    ['Can it merge, sign or fill in forms?', 'No. It changes words, adds words, erases, hides and crops. For the rest you’d want a different tool.'],
    ['Can I save a page as a picture?', 'Yes. Choose PNG or JPG when you save, and you get the page you’re looking at.'],
  ])}`,
}]

export const links = here => `<nav class="else" aria-label="More pages">${[['', 'EditAnyText'], ...PAGES.map(p => [p.slug, p.link])].filter(([s]) => s !== here).map(([s, t]) => `<a href="/${s}">${t}</a>`).join('')}</nav>`

export function writePages(root) {
  const src = readFileSync(new URL('index.html', root), 'utf8').replace(/\r\n/g, '\n')
  for (const p of PAGES) {
    let s = src; const url = SITE + p.slug
    const swap = (from, to) => { const n = s.split(from).length - 1; if (from instanceof RegExp ? !from.test(s) : n !== 1) throw Error(`pages: ${from} is not in index.html once`); s = s.replace(from, () => to) }
    const meta = (k, v) => swap(new RegExp(`<meta ${k} content="[^"]*">`), `<meta ${k} content="${v}">`)
    swap(/<title>[^<]*<\/title>/, `<title>${p.title}</title>`); meta('name="description"', p.description); swap(`<link rel="canonical" href="${SITE}">`, `<link rel="canonical" href="${url}">`)
    meta('property="og:url"', url); meta('property="og:title"', p.ogTitle ?? p.h1); if (p.ogDescription) meta('property="og:description"', p.ogDescription)
    if (p.share !== 'share.jpg') { meta('property="og:image"', SITE + p.share); meta('property="og:image:alt"', p.shareAlt) }
    swap(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, `<script type="application/ld+json">\n${JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebPage', '@id': url, url, name: p.h1, description: p.description, isPartOf: { '@type': 'WebSite', '@id': SITE + '#site', name: 'EditAnyText', url: SITE } })}\n</script>`)
    swap('<body data-mode="start">', `<body data-mode="start" data-page="${p.kind}">`); swap(/<h1>[^<]*<\/h1>/, `<h1>${p.h1}</h1>`)
    swap('id="first">Choose a photo or PDF<', `id="first">${p.choose}<`); swap('id="again">Choose a photo or PDF<', `id="again">${p.choose}<`); if (p.try) swap('id="try" disabled>Try it on a photo<', `id="try" disabled>${p.try}<`)
    swap(/<article id="more">[\s\S]*?<p class="end">/, `<article id="more">\n      ${p.more}\n      <p class="end">`); swap(/<nav class="else"[\s\S]*?<\/nav>/, links(p.slug))
    writeFileSync(new URL(p.slug + '.html', root), s.replace('<!doctype html>', '<!doctype html>\n<!-- Written by scripts/pages.mjs from index.html. Change it there. -->'))
  }
}
