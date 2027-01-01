// The pages for one kind of file each. They are the front page with other words, so the editor on them is the same one.
// vite.config.ts writes them next to index.html before it starts. Change them here, not there.
import { readFileSync, writeFileSync } from 'node:fs'

const SITE = 'https://editanytext.in/'
const qa = list => `<dl>\n${list.map(([q, ...a]) => `        <div class="qa"><dt>${q}</dt><dd>${a.map(p => `<p>${p}</p>`).join('')}</dd></div>`).join('\n')}\n      </dl>`
const img = (n, w, h, alt) => `<img src="/src/ui/hero/${n}.webp" width="${w}" height="${h}" loading="lazy" decoding="async" alt="${alt}">`

export const PAGES = [{
  slug: 'edit-text-in-image', kind: 'image', link: 'Edit text in an image',
  title: 'Edit text in an image with the same font, free | EditAnyText',
  description: 'Change the words in a JPG, PNG or screenshot. Tap the text, type over it, and the font, size, colour and blur stay the same. Free, no sign-up, nothing uploaded.',
  h1: 'Edit text in an image with the same font', choose: 'Choose an image', share: 'share.jpg', ogDescription: 'Tap the words in a JPG, PNG or screenshot and type new ones. Same font, size, colour and blur.',
  more: `<h2>One letter turns a motel into a hotel</h2>
      <p class="lead">This is a real photo, changed with this editor. The old word came out, the new one went in, and the paint, the grain and the soft edges of the sign carried over.</p>
      <div class="pair">
        <figure>${img('sign-before', 1056, 690, 'A yellow road sign in front of a palm tree. It says MOTEL.')}<figcaption>Before</figcaption></figure>
        <figure>${img('sign-after', 1056, 690, 'The same photo. The sign now says HOTEL in the same lettering.')}<figcaption>After</figcaption></figure>
      </div>
      <h2>How to edit text in an image</h2>
      <ol class="how">
        <li><h3>Open it</h3><p>Choose a JPG, PNG or WebP, drop it on the page, or paste a screenshot with Ctrl+V.</p></li>
        <li><h3>Tap the words</h3><p>It reads the picture first, which can take a few seconds. If it misses a line, draw a box around it.</p></li>
        <li><h3>Type yours</h3><p>The new words show up in the picture while you type. Press Done when they’re right.</p></li>
        <li><h3>Save it</h3><p>Same size as before, as a PNG, JPG, WebP or PDF. PNG keeps every pixel you didn’t touch.</p></li>
      </ol>
      <h2>What it copies from the old words</h2>
      ${qa([
    ['The font', 'It measures the letters and looks for the closest of 158 font families. You can also pick from the list yourself.'],
    ['The colour and the thickness', 'Taken from the ink in the picture, so faded print stays faded and bold stays bold.'],
    ['The blur and the grain', 'A sharp word on a soft photo looks fake. The new letters get the same softness as the ones around them.'],
    ['The angle', 'Signs, boxes and papers are rarely photographed straight on. The new words lean the same way the old ones did.'],
    ['The background', 'Whatever was behind the old word is filled back in before the new one goes on top.'],
  ])}
      <h2>What it’s bad at</h2>
      ${qa([
    ['Handwriting and curved text', 'It’s made for printed letters on a straight line. Logos drawn by hand and words around a mug won’t come out well.'],
    ['Glare and faded print', 'If part of a letter is missing in the photo, there isn’t enough left to copy. <a href="/edit-text-in-blurry-photo">Here’s one it got wrong.</a>'],
    ['Whole paragraphs', 'It works a line at a time. Longer words push the rest of the line along, but they don’t wrap onto the next one.'],
    ['Other alphabets', 'It’s made for Latin letters first. English, Spanish and French are fine.'],
  ])}
      <h2>Questions about images</h2>
      ${qa([
    ['Can I edit a JPG or PNG without Photoshop?', 'Yes. You don’t need layers or the original design file. The flat picture is enough.'],
    ['Can I change the text in a screenshot?', 'Yes, and screenshots usually come out best, because the letters are sharp and the background is plain. You can paste one straight in. <a href="/edit-text-in-screenshot">See two we changed.</a>'],
    ['Can it tell me which font is in my picture?', 'It shows you the closest one it has, and tapping Style lists the next best. That may not be the font the designer really used.'],
    ['Can I use my own font?', 'Yes. Tap Style, then Font, then Use a font file. It takes TTF, OTF and WOFF files.'],
    ['What if the new words are longer?', 'The words after them on the same line move over. If it can tell there’s no more room, like on a sign, it makes the letters a little smaller.'],
    ['The same word is in there five times. Do I change them one by one?', 'Not if they’re each on their own, like a price on a menu. Change one, and a switch lets you change the others too.'],
    ['Can I add words that weren’t there?', 'Yes. Tap Add, then tap where they should go.'],
    ['Can I make the text bigger or move it?', 'Yes. Pull a corner of the blue box to change the size, or drag the words somewhere else.'],
    ['Can I hide a number or a name?', 'Yes, there’s a tool for that. Use Solid for anything private, because blurred text can sometimes be guessed back.'],
    ['What if the match looks wrong?', 'Tap Style. You can change the font, size, thickness, colour and blur by hand.'],
  ])}`,
}, {
  slug: 'edit-pdf-text', kind: 'pdf', link: 'Edit the text in a PDF',
  title: 'Edit PDF text with the same font, free online | EditAnyText',
  description: 'Tap a line in a PDF, type something else, and it keeps the same font and size. Works on scanned PDFs too. Free, no sign-up, and your file stays on your device.',
  h1: 'Edit PDF text with the same font', choose: 'Choose a PDF', try: 'Try it on a PDF', share: 'share-pdf.jpg', ogTitle: 'Edit the text in a PDF', ogDescription: 'Tap a line, type something else. Same font, same page. Works on scans too.',
  shareAlt: 'Edit the text in a PDF. A magnifying glass over a paper notice turns the word Friday into Monday.',
  more: `<h2>Friday was never going to happen</h2>
      <p class="lead">Someone always spots the wrong date after the PDF is finished and the original file is gone. Open it here, tap the line and type the right one. The rest of the page stays where it was.</p>
      <ol class="steps day">
        <li><span class="shot">${img('day-before', 760, 290, 'A line in a PDF that says It will be fixed by Friday. The word Friday has a blue box around it.')}<i></i></span><h3>Tap the line</h3><p>Typed or scanned, it works the same way.</p></li>
        <li><span class="shot typed" aria-hidden="true"><b>Monday</b></span><h3>Type the right one</h3><p>You see it on the page while you type.</p></li>
        <li><span class="shot">${img('day-after', 760, 290, 'The same line. It now says It will be fixed by Monday, in the same font.')}</span><h3>Save the PDF</h3><p>Same page size, same look.</p></li>
      </ol>
      <h2 class="gap">How to edit the text in a PDF</h2>
      <ol class="how">
        <li><h3>Open it</h3><p>Choose the PDF or drop it on the page.</p></li>
        <li><h3>Find the line</h3><p>Turn pages with the arrows. Find lists all the text on a page, so you can search for a word.</p></li>
        <li><h3>Change it</h3><p>Tap the line, type and press Done. Leave it empty to take the line out.</p></li>
        <li><h3>Save it</h3><p>Save as PDF for the whole file, or as PNG or JPG for only the page you’re on.</p></li>
      </ol>
      <h2>What happens to your PDF</h2>
      ${qa([
    ['Pages you don’t touch', 'They’re copied into the new file exactly as they were.'],
    ['Pages you change', 'They’re saved as a sharp picture of the page, with text on top that you can still select and copy. Links on those pages stop working.'],
    ['Bookmarks, forms and digital signatures', 'These don’t make it into the changed copy, whichever page you edit. Keep the original if you need them.'],
    ['The old words', 'They’re gone from the page, not hidden under a white box. Nobody can select them or move something aside to read them.'],
    ['Your file', 'It never leaves your device. The PDF is opened, changed and saved inside your browser.'],
  ])}
      <h2>When to use something else</h2>
      ${qa([
    ['You’re rewriting paragraphs', 'It works a line at a time, and text doesn’t flow onto the next line. Convert the PDF to Word for that.'],
    ['It’s going to a print shop', 'A changed page is a picture of about 220 dots per inch. That’s fine on a screen or an office printer. A print shop will want the original file fixed.'],
    ['The words are inside a picture on the page', 'On a page of normal text, words in a photo or a logo aren’t picked up by themselves. Tap Find, then One is missing, and draw a box around them.'],
  ])}
      <h2>Questions about PDFs</h2>
      ${qa([
    ['Can I edit a PDF without Adobe Acrobat?', 'Yes. It runs in your browser and there’s nothing to install or sign up for.'],
    ['Will the font change?', 'Many PDFs carry their own fonts, and then your new words use the same one. If a letter you need isn’t in there, or the page is a scan, it finds the closest of 158 font families.'],
    ['Why does the font change in other editors?', 'Usually because the font isn’t on your computer and the PDF only carries the letters it already uses. So the program swaps in a font it does have. <a href="/pdf-font-changes">See it happen.</a>'],
    ['Is it really free?', 'Yes. No account, no watermark and no daily limit.'],
    ['Can I edit a scanned PDF?', 'Yes. It reads the words from the picture of the page, and gives yours the same ink and the same softness. <a href="/edit-scanned-pdf">More about scans.</a>'],
    ['Can I change more than one page?', 'Yes. Turn the pages and change what you like. They’re all saved together in one PDF.'],
    ['What about a PDF with a password?', 'It asks for the password and opens it. Once you change something, the copy you save has no password on it.'],
    ['Can it merge, sign or fill in forms?', 'No. It changes words, adds words, erases, hides and crops. For the rest you’d want a different tool.'],
  ])}
      <h2>Three other free PDF editors</h2>
      <p class="lead">This is what their own pages said on 27 December 2026. We didn’t test them, so it says nothing about how good they are.</p>
      ${qa([
    ['Adobe Acrobat online', 'The free version is for comments and markup. Changing text that’s already there needs Acrobat Pro, which has a 7-day trial. The file goes to Adobe’s servers, and you sign in to download it.'],
    ['Smallpdf', 'Adding text is free. Changing text that’s already there needs Pro, also with a 7-day trial. You upload the file.'],
    ['Sejda', 'Changes text that’s already there, with no sign-up. The free version stops at 3 tasks an hour and 200 pages or 50 MB. You upload the file, and they delete it after 2 hours. Their desktop program works without uploading.'],
    ['This one', 'Changes text that’s already there, with no sign-up and no upload. It turns the pages you change into pictures, as described above.'],
  ])}`,
}, {
  slug: 'edit-text-in-blurry-photo', kind: 'image', link: 'Edit text in a blurry photo',
  title: 'Edit text in a blurry photo and match the blur | EditAnyText',
  description: 'Change a word in a soft photo or an old scan without it looking too sharp. The new letters get the same blur, colour and font. Real tests, and one that failed.',
  h1: 'Edit the text in a blurry photo', choose: 'Choose a photo or scan', share: 'share.jpg', ogDescription: 'New words that are as soft as the old ones. Real tests, and one that failed.',
  more: `<h2>Too sharp is what gives it away</h2>
      <p class="lead">You can get the font, the size and the colour right, and the new word still looks stuck on. The photo is a little soft and your letters aren’t. So this editor measures how soft the old letters are and draws the new ones the same way.</p>
      <div class="trio">
        <figure>${img('bagel-before', 720, 360, 'Close-up of a printed shop notice, slightly blurry. The middle line starts with BREAD.')}<figcaption>The photo</figcaption></figure>
        <figure>${img('bagel-sharp', 720, 360, 'The same notice. The middle line now starts with BAGEL, and it is clearly sharper than the lines around it.')}<figcaption>Right font, too sharp</figcaption></figure>
        <figure>${img('bagel-after', 720, 360, 'The same notice. The middle line starts with BAGEL and is as soft as the lines around it.')}<figcaption>Same blur as the rest</figcaption></figure>
      </div>
      <p class="under">A phone photo of a notice in a supermarket. We made the middle one by turning the blur off in this same editor.</p>
      <h2 class="gap">A bus every 6 minutes</h2>
      <p class="lead">This timetable was photographed through a dirty window. The new number had to pick up the grey ink, the soft edges and the grain.</p>
      <div class="pair">
        <figure>${img('bus-before', 960, 400, 'Part of a bus timetable behind glass. One box says 60 MIN.')}<figcaption>Before</figcaption></figure>
        <figure>${img('bus-after', 960, 400, 'The same timetable. The box now says 6 MIN in the same lettering.')}<figcaption>After</figcaption></figure>
      </div>
      <h2>A scan from 1915</h2>
      <p class="lead">A hotel menu with a fold running through the heading. The fold is still there afterwards. Look closely and the new letters are a little thinner than the old ones, and the editor said so too. It called this one a rough match.</p>
      <div class="pair">
        <figure>${img('menu-before', 960, 400, 'A scanned page of an old printed menu. The heading says Automobile Tourists.')}<figcaption>Before</figcaption></figure>
        <figure>${img('menu-after', 960, 400, 'The same page. The heading now says Submarine Tourists in a similar old typeface.')}<figcaption>After</figcaption></figure>
      </div>
      <h2>And one it got wrong</h2>
      <p class="lead">Same bus stop, but this heading is faded and sits behind a reflection. The new word came out squeezed and smeared, and part of the old one was left behind. For this one you’d want a better photo.</p>
      <div class="pair">
        <figure>${img('glare-before', 960, 220, 'Faded red letters behind reflections. They say KEKERAPAN BAS.')}<figcaption>Before</figcaption></figure>
        <figure>${img('glare-after', 960, 220, 'The same heading, badly edited. The new word is smeared and overlaps what is left of the old one.')}<figcaption>After, sadly</figcaption></figure>
      </div>
      <h2>Getting a good result</h2>
      ${qa([
    ['Start with the original', 'Chat apps shrink and squash photos when you send them. If you can, use the one from the camera.'],
    ['Check it at normal size', 'Zoomed in, everything looks wrong. Hold Before to compare it with the old one.'],
    ['Nudge the blur', 'Tap Style and make it softer or sharper with the plus and minus next to Blur.'],
    ['Try another font', 'If the letters have the wrong shape, no blur will hide it. The list in Style starts with the closest ones.'],
    ['Help it find the words', 'If it misses a line, you can draw a box around it yourself.'],
  ])}
      <h2>Questions about blurry text</h2>
      ${qa([
    ['How blurry is too blurry?', 'If you can’t read it, it probably can’t either. Soft but readable is fine.'],
    ['Can it make a blurry photo sharp?', 'No. It does the opposite, and makes new words as soft as the photo they go into.'],
    ['Does this work on a scanned PDF?', 'Yes. A scan is a picture of a page, so it works the same way. You can save it as a PDF again. <a href="/edit-scanned-pdf">Here’s one from 1915.</a>'],
    ['How do I know if the match is good?', 'It tells you while you type, from Exact match down to Rough match. Trust your eyes over the label. <a href="/spot-the-edit">See if yours can spot an edit.</a>'],
    ['Does my photo get uploaded?', 'No. It’s opened, changed and saved on your own device.'],
    ['Can I see the code?', 'Yes, it’s open source. <a href="https://github.com/vo1dfull/editanytext">It’s on GitHub.</a>'],
  ])}
      <p class="under">The photos on this page are free to use, from Wikimedia Commons. The notice is by Sonia and the timetable by Scottinglis.</p>`,
}, {
  slug: 'edit-text-in-screenshot', kind: 'image', link: 'Edit text in a screenshot',
  title: 'Edit text in a screenshot with the same font | EditAnyText',
  description: 'Paste a screenshot, tap the text and type something else. Same font, same size, still pixel sharp. Free, no sign-up, and the screenshot stays on your device.',
  h1: 'Edit the text in a screenshot', choose: 'Choose a screenshot', share: 'share.jpg', ogDescription: 'Paste it, tap the text, type something else. Still pixel sharp.',
  more: `<h2>We tried it on ourselves</h2>
      <p class="lead">This is a screenshot of our own front page, opened in our own editor. One word was changed. Nobody touched the code.</p>
      <div class="pair">
        <figure>${img('self-before', 1100, 326, 'A screenshot of the EditAnyText front page. The heading says Change the words in any photo.')}<figcaption>Before</figcaption></figure>
        <figure>${img('self-after', 1100, 326, 'The same screenshot. The heading now says Change the words in any screenshot.')}<figcaption>After</figcaption></figure>
      </div>
      <h2>Ctrl+V, tap, type</h2>
      <ol class="how">
        <li><h3>Take it</h3><p>Win+Shift+S on Windows, Ctrl+Shift+Cmd+4 on a Mac. Both copy it for you.</p></li>
        <li><h3>Paste it here</h3><p>Ctrl+V, or Cmd+V. On a phone, choose it from your photos.</p></li>
        <li><h3>Tap a line</h3><p>Type the new words and watch them land in the picture.</p></li>
        <li><h3>Copy it back</h3><p>Press Save, then Copy picture, and paste it into your slides or your chat.</p></li>
      </ol>
      <h2>Dark mode too</h2>
      <p class="lead">Light letters on a dark screen work the same way. The cake on this one got an upgrade.</p>
      <div class="pair">
        <figure>${img('dark-before', 1100, 513, 'A dark to-do list. The last line says Pick up the cake.')}<figcaption>Before</figcaption></figure>
        <figure>${img('dark-after', 1100, 513, 'The same list. The last line now says Pick up a better cake.')}<figcaption>After</figcaption></figure>
      </div>
      <h2>What people fix this way</h2>
      ${qa([
    ['A typo in a slide or a guide', 'You spot it after the app has moved on and the screen can’t be captured again.'],
    ['Example names and numbers', 'Swap a real customer’s name for a made-up one before the screenshot goes into a manual.'],
    ['A mock-up', 'Try another button label or headline without opening the design file.'],
    ['Something private', 'Use Hide, and pick Solid. Blurred text can sometimes be guessed back, a solid block can’t.'],
  ])}
      <h2>Questions about screenshots</h2>
      ${qa([
    ['Does it stay sharp?', 'Yes. Save it as a PNG and every pixel you didn’t touch is exactly the same as before.'],
    ['Will it find the right font?', 'It takes the closest of 158 font families. Apple’s and Microsoft’s own screen fonts aren’t free to share, so those get a close relative. Tap Style if you’d pick another one, or <a href="/edit-text-in-image">use your own font file</a>.'],
    ['Does the size change?', 'No. The picture comes out as wide and as tall as it went in.'],
    ['Is the screenshot uploaded?', 'No. It’s opened, changed and saved in your browser.'],
    ['Can I fake a chat or a payment with it?', 'Please don’t. Passing off a made-up message or receipt as real can hurt people, and it can be a crime.'],
  ])}`,
}, {
  slug: 'edit-scanned-pdf', kind: 'pdf', link: 'Edit a scanned PDF',
  title: 'Edit a scanned PDF online with the same font | EditAnyText',
  description: 'Change the words in a scanned PDF without converting it first. Tap a line and type, and it matches the font, ink and paper. Free, and it stays on your device.',
  h1: 'Edit the text in a scanned PDF', choose: 'Choose a scanned PDF', try: 'Try it on a PDF', share: 'share-pdf.jpg', ogDescription: 'Tap a line in a scan and type. Same font, same ink, same paper.',
  shareAlt: 'Edit the text in a PDF. A magnifying glass over a paper notice turns the word Friday into Monday.',
  more: `<h2>A scan has no text in it</h2>
      <p class="lead">It’s a photo of a page inside a PDF. That’s why other programs let you click all over it and nothing happens. This one reads the photo, so you can tap a line and type over it.</p>
      <h2 class="gap">The pond got a new name</h2>
      <p class="lead">A hotel brochure, printed in 1915 and scanned much later. The new word has to pick up brown ink and yellow paper, not just the letters.</p>
      <div class="pair">
        <figure>${img('pond-before', 1000, 290, 'Lines from an old printed brochure. The first one says A drive to Glens Falls, passing historic Bloody Pond.')}<figcaption>Before</figcaption></figure>
        <figure>${img('pond-after', 1000, 290, 'The same lines. The first one now says passing historic Muddy Pond, in the same ink.')}<figcaption>After</figcaption></figure>
      </div>
      <h2>Why not convert it to Word?</h2>
      ${qa([
    ['Converting rebuilds the page', 'It guesses at columns, spacing and fonts, and you get a new document that looks a bit like the old one.'],
    ['This leaves the page alone', 'Only the words you change are touched. The stamp, the fold and the coffee ring stay where they were.'],
    ['When converting is better', 'If you need to rewrite whole paragraphs, convert it. This is for a word, a date or a line. <a href="/edit-pdf-text">The same goes for a normal PDF.</a>'],
  ])}
      <h2>What you get back</h2>
      ${qa([
    ['A PDF again', 'Same page size, same number of pages. Pages you didn’t change are copied over as they were. Bookmarks, forms and digital signatures don’t come along.'],
    ['Words you can select', 'The pages you change get text on top that you can search and copy, even though the scan never had any.'],
    ['No trace of the old word', 'It’s taken out of the picture, not covered with a white box.'],
  ])}
      <h2>Questions about scans</h2>
      ${qa([
    ['Do I need to run OCR first?', 'No. It reads the page by itself when you open it. That can take a few seconds.'],
    ['The page is crooked. Does that matter?', 'No. The new words lean the same way as the old ones. A page lying on its side is fine too.'],
    ['Can it read handwriting?', 'Not well. It’s made for printed letters.'],
    ['What about other languages?', 'It works best with Latin letters, like English, Spanish or French.'],
    ['Is my scan uploaded?', 'No. It never leaves your device.'],
    ['Can I change a contract or a certificate?', 'Fix your own drafts, sure. Changing a signed or official paper to mislead someone is a crime.'],
  ])}
      <p class="under">The brochure is from the Fort William Henry Hotel, 1915, in the public domain, from Wikimedia Commons.</p>`,
}, {
  slug: 'pdf-font-changes', kind: 'pdf', link: 'Why PDF fonts change',
  title: 'Why the font changes when you edit a PDF | EditAnyText',
  description: 'A PDF often carries only the letters it already uses. Type a new one and the editor swaps the font. See it in a real file, check yours, and keep the same font.',
  h1: 'Why the font changes when you edit a PDF', choose: 'Choose a PDF', try: 'Try it on a PDF', share: 'share-pdf.jpg', ogDescription: 'Most PDFs only carry the letters they already use. Here’s one that ran out.',
  shareAlt: 'Edit the text in a PDF. A magnifying glass over a paper notice turns the word Friday into Monday.',
  more: `<h2>This PDF has no letter M</h2>
      <p class="lead">It’s a small notice with two words in bold, NOTICE and Friday. To save space, the file only kept the bold letters those two words need: N O T I C E F r i d a y. Now try to write Monday. The M, the o and the n aren’t in there.</p>
      <div class="trio">
        <figure>${img('friday', 720, 360, 'Two lines from a PDF. The second one says Friday in bold letters with thick square feet.')}<figcaption>The PDF</figcaption></figure>
        <figure>${img('monday-wrong', 720, 360, 'The same lines. The second one now says Monday in a plain font without the square feet, so it no longer matches.')}<figcaption>Swapped for another font</figcaption></figure>
        <figure>${img('monday-same', 720, 360, 'The same lines. The second one says Monday in the same bold font as before.')}<figcaption>The same font, found again</figcaption></figure>
      </div>
      <p class="under">We made the middle one by picking the wrong font on purpose in this editor. The last one is what it does by itself. “Try it on a PDF” opens this same file.</p>
      <h2 class="gap">The usual reasons</h2>
      ${qa([
    ['Only some letters are in the file', 'Most programs keep just the letters a PDF uses. It’s called a subset. It looks perfect until you type a letter that was never there.'],
    ['The font isn’t in the file at all', 'Then every computer picks a stand-in, and the PDF can look different on yours before you’ve changed a thing.'],
    ['The font isn’t on your computer', 'A desktop editor often needs the font installed to type new words in it. If it isn’t, you get something like Arial or Times.'],
    ['There’s no text, only a picture', 'A scan has no fonts in it. The editor has to guess from the shapes. <a href="/edit-scanned-pdf">More about scans.</a>'],
  ])}
      <h2>Check your own PDF</h2>
      <ol class="how">
        <li><h3>Open it in Adobe Reader</h3><p>The free one is enough.</p></li>
        <li><h3>Press Ctrl+D</h3><p>Cmd+D on a Mac. It opens the document’s properties.</p></li>
        <li><h3>Go to Fonts</h3><p>You’ll see the name of every font the file uses.</p></li>
        <li><h3>Read the brackets</h3><p>“Embedded Subset” usually means only some letters are inside. Nothing about embedding means the font isn’t in there.</p></li>
      </ol>
      <h2>“No available system font” in Acrobat</h2>
      <p class="lead">The whole message is “All or part of the selection has no available system font. You cannot add or delete text using the currently selected font.” It means Acrobat can’t find that font on your computer. Having it inside the PDF isn’t enough.</p>
      ${qa([
    ['Get the font', 'Look up its name in the Fonts list above, install it, then close the PDF and open it again.'],
    ['Or pick another one', 'Select the text and choose a font you do have. Acrobat will let you type, but the words will look different from the rest.'],
    ['Or change it here', 'Nothing has to be installed. It compares the old words with 158 font families and takes the closest, often the very same one.'],
  ])}
      <h2>How to keep the same font</h2>
      ${qa([
    ['Change the original', 'If you still have the Word or InDesign file, fix it there and export it again. Nothing beats that.'],
    ['Install the font', 'The Fonts list gives you its name. Many are free, and the paid ones are sold by whoever made them. Then your desktop editor can use it.'],
    ['Use letters that are already there', 'Going from 12 May to 21 May needs nothing new. This is why some edits come out fine and the next one doesn’t.'],
    ['Let this page look for it', 'It uses the PDF’s own font when the letters are there. When they aren’t, it compares the old words with 158 font families and takes the closest.'],
    ['Making the PDF yourself?', 'Keep the original file next to it. Some programs have a setting to put the whole font in, but it doesn’t always work, so check the Fonts list afterwards.'],
  ])}
      <h2>When it can’t find yours</h2>
      <p class="lead">The font in the notice is Zilla Slab, which is free, so it’s one of the 158. A font that a company had made for itself won’t be. You’ll get a close relative, and the editor says how close. If you have the font file, tap Style, then Font, then Use a font file.</p>
      <h2 class="gap">Questions about PDF fonts</h2>
      ${qa([
    ['Why did only one letter change?', 'That letter wasn’t in the file, and the program borrowed it from another font. The rest were there, so they stayed.'],
    ['Why is there a jumble like ABCDEF+ before the font’s name?', 'It marks a subset. The six letters are random, and the real name comes after the plus.'],
    ['Can I take the font out of a PDF and install it?', 'It usually has letters missing, and most licences don’t allow it. Get the real one instead.'],
    ['Will it still be a normal PDF afterwards?', 'Yes, but the pages you change are saved as a sharp picture with text on top that you can select. <a href="/edit-pdf-text">What that means for your file.</a>'],
    ['Does my PDF get uploaded?', 'No. It’s opened, changed and saved in your browser.'],
  ])}`,
}, {
  slug: 'fix-typo-in-image', kind: 'image', link: 'Fix a typo in a flyer or picture',
  title: 'Fix a typo in an image when you only have the JPG | EditAnyText',
  description: 'A typo on the flyer, or the date has changed? Tap the line and type it right. It keeps the same font, size and colour, and the fix doesn’t show. Free, no sign-up.',
  h1: 'Fix a typo in a picture', choose: 'Choose the picture', share: 'share.jpg', ogDescription: 'You only have the JPG and there’s a typo in it. Tap the word, type it right.',
  more: `<h2>There’s always one</h2>
      <p class="lead">The flyer is done, the design file is gone, and now somebody points at the date. We made this one to try it. It was saved as an ordinary JPG, and the editor worked out the font by itself.</p>
      <div class="pair">
        <figure>${img('flyer-before', 1100, 640, 'A yard sale flyer. The day is misspelled as SATRUDAY.')}<figcaption>Satruday</figcaption></figure>
        <figure>${img('flyer-after', 1100, 640, 'The same flyer. The day now says SATURDAY, in the same letters.')}<figcaption>Saturday</figcaption></figure>
      </div>
      <h2>How to fix yours</h2>
      <ol class="how">
        <li><h3>Get the best copy</h3><p>The file you were sent beats a screenshot of it. Chat apps shrink pictures, so ask for it as a file if you can.</p></li>
        <li><h3>Tap the line</h3><p>The whole line opens for typing. Fix the letters and leave the rest.</p></li>
        <li><h3>Hold Before</h3><p>It flips back to the old picture, so you can see that nothing else moved.</p></li>
        <li><h3>Save</h3><p>Same width, same height. Pick PNG if it’s going to a printer.</p></li>
      </ol>
      <h2>Change the date on a flyer</h2>
      <p class="lead">Same thing. Now the sale is on Sunday, and it starts later. Tap the line with the date, type the new one, and send the flyer out again.</p>
      <div class="pair">
        <figure>${img('flyer-after', 1100, 640, 'The yard sale flyer. It says Saturday, 9 to 2.')}<figcaption>Saturday, 9 to 2</figcaption></figure>
        <figure>${img('flyer-sunday', 1100, 640, 'The same flyer with a new date. It says Sunday, 10 to 4, in the same bold letters.')}<figcaption>Sunday, 10 to 4</figcaption></figure>
      </div>
      <p class="under">Check the weekday against the calendar before you send it, and look for the date in a second place on the flyer.</p>
      <h2 class="gap">Small mistakes this is good for</h2>
      ${qa([
    ['Swapped or missing letters', 'The easiest kind. The line stays about as long as it was, so it sits exactly where the old one did.'],
    ['A wrong time, price or phone number', 'Digits work like letters. <a href="/edit-text-in-image">There are more examples here.</a>'],
    ['A name you got wrong', 'Longer names are fine too. If one doesn’t fit, drag the corner of the line to make it smaller.'],
    ['A word that shouldn’t be there', 'Use Erase and paint over it. The background gets filled in.'],
  ])}
      <h2>When to go back to the design</h2>
      <p class="lead">If you still have the Canva, Word or Photoshop file, fix it there. If the whole text has to change, start over. And if the lettering is hand-drawn or bent around a curve, this will struggle.</p>
      <h2 class="gap">Questions about typos</h2>
      ${qa([
    ['Will people see that it was changed?', 'On a flyer like the one above, no. With an unusual font it takes the closest of 158 font families, and the editor tells you how close that is.'],
    ['It’s already printed. Can I use a photo of it?', 'Yes, take one straight on and in even light. <a href="/edit-text-in-blurry-photo">If it comes out soft, the new letters get the same blur.</a>'],
    ['Does it check my spelling?', 'No. It changes what you type, so read it twice.'],
    ['An AI made the picture. Does that matter?', 'The letters can be a bit odd. <a href="/fix-text-in-ai-image">Here’s how that goes, with a real one.</a>'],
    ['Can I do it on my phone?', 'Yes, in the browser. There’s nothing to install.'],
    ['Does it leave a watermark?', 'No, and there’s no account and no limit.'],
  ])}`,
}, {
  slug: 'fix-text-in-ai-image', kind: 'image', link: 'Fix the text in an AI picture',
  title: 'Fix misspelled text in an AI generated image | EditAnyText',
  description: 'The AI picture is right but a word in it is spelled wrong? Tap the word and type it properly. The rest of the picture stays exactly as it is. Free, no sign-up.',
  h1: 'Fix the text in an AI picture', choose: 'Choose the picture', share: 'share.jpg', ogDescription: 'The picture is right, the spelling isn’t. Change only the word.',
  more: `<h2>The worm is perfect. The spelling isn’t</h2>
      <p class="lead">An AI made this poster, and nearly got the line under the title right. Asking it again can give you a different worm. So we changed the one word and left the picture alone.</p>
      <div class="pair">
        <figure>${img('worm-before', 640, 380, 'An AI made poster of a worm with glasses. The line under the title says Liiterary instead of Literary.')}<figcaption>What the AI wrote</figcaption></figure>
        <figure>${img('worm-after', 640, 380, 'The same poster. The line now says A Mythical Literary Worm, spelled correctly in a similar old typeface.')}<figcaption>After changing the word</figcaption></figure>
      </div>
      <p class="under">You see a quick match first. If there was more to try, it keeps looking while you type and swaps in a closer one. The poster is <a href="https://commons.wikimedia.org/wiki/File:VermisScriptor.jpg">VermisScriptor on Wikimedia Commons</a>, public domain.</p>
      <h2 class="gap">How to fix yours</h2>
      <ol class="how">
        <li><h3>Download the picture</h3><p>Save the full size one from the AI tool. A screenshot of it is smaller and softer.</p></li>
        <li><h3>Tap the wrong word</h3><p>The line opens with what the editor could read. With odd letters it may read them wrong too.</p></li>
        <li><h3>Type it right</h3><p>It looks for the closest font and copies the size, colour and softness.</p></li>
        <li><h3>Look closely, then save</h3><p>Hold Before to compare. If the letters look off, tap See others or Style.</p></li>
      </ol>
      <h2>What it can’t rescue</h2>
      <p class="lead">The same poster has a block of tiny text that isn’t words at all. We typed a real sentence over the first line, and it came out thick and smudged. There was no real lettering there to copy.</p>
      <div class="pair">
        <figure>${img('gibberish-before', 500, 260, 'A block of tiny made up text above an open book. None of it is real words.')}<figcaption>Not really letters</figcaption></figure>
        <figure>${img('gibberish-after', 500, 260, 'The same block. The first line now says Every worm was once a very small worm, in thick smudged letters that don’t match.')}<figcaption>A bad result</figcaption></figure>
      </div>
      <p class="under">For text like this, use Erase to clear the whole block, then Add to write your own.</p>
      <h2 class="gap">Fix it here, or ask the AI again?</h2>
      ${qa([
    ['One or two wrong words', 'Fix them here. Nothing else in the picture can change, because nothing else is drawn again.'],
    ['You want a different picture anyway', 'Ask again, and put the exact words in quotes. Check the small text every time.'],
    ['The letters are part of the drawing', 'Glowing, melting or bent lettering is hard to match here. Try the AI tool’s own edit, then compare the rest of the picture.'],
    ['There’s a lot of text', 'Ask for the picture without any words, then add them yourself. It’s quicker than fixing ten lines.'],
  ])}
      <h2>Questions about AI pictures</h2>
      ${qa([
    ['Does it work with pictures from ChatGPT, Gemini or Midjourney?', 'Yes. It only needs the file, so it doesn’t matter what made it. JPG, PNG and WebP all work.'],
    ['Will it find the exact font?', 'Often there isn’t one. The AI draws letters that look like a font, so two of the same letter can differ. You get the closest of 158 font families, and the editor says how close it is.'],
    ['Does this use AI too?', 'Small models on your own device find the text and fill in what was behind it. The new letters come from a real font, so they’re spelled the way you type them.'],
    ['Is my picture uploaded?', 'No. <a href="/privacy">It stays on your device, and you can check that yourself.</a>'],
    ['Is it free?', 'Yes, with no account, no watermark and no limit.'],
  ])}`,
}, {
  slug: 'change-text-in-image-without-photoshop', kind: 'image', link: 'Without Photoshop',
  title: 'Change text in an image without Photoshop | EditAnyText',
  description: 'Four ways to change the words in a JPG or PNG: this editor, Photopea, Photoshop and AI picture tools. What each one does with the font, and when to use which.',
  h1: 'Change text in an image without Photoshop', choose: 'Choose an image', share: 'share.jpg', ogDescription: 'Four ways to do it, and when each one is the right one.',
  more: `<h2>The hard part is the font</h2>
      <p class="lead">Covering up old words is easy. Making the new ones look like they were always there takes the same font, size, colour and softness. That’s the part this editor does for you.</p>
      <div class="pair">
        <figure>${img('menu-before', 960, 400, 'A scanned page of an old printed menu. The heading says Automobile Tourists.')}<figcaption>Before</figcaption></figure>
        <figure>${img('menu-after', 960, 400, 'The same page. The heading now says Submarine Tourists in a similar old typeface.')}<figcaption>After</figcaption></figure>
      </div>
      <h2>Four ways to do it</h2>
      <div class="wide"><table>
        <thead><tr><th></th><th scope="col">This editor</th><th scope="col">Photopea</th><th scope="col">Photoshop</th><th scope="col">AI picture tools</th></tr></thead>
        <tbody>
          <tr><th scope="row">The old words</th><td>Taken out for you</td><td>You paint over them</td><td>You remove them, with stronger tools</td><td>The picture is drawn again</td></tr>
          <tr><th scope="row">The font</th><td>The closest of 158 families, found for you</td><td>You pick it</td><td>It can suggest some, you pick</td><td>Drawn to look similar</td></tr>
          <tr><th scope="row">The rest of the picture</th><td>Stays as it was</td><td>Stays as it was</td><td>Stays as it was</td><td>Can change, so look closely</td></tr>
          <tr><th scope="row">Price</th><td>Free</td><td>Free</td><td>Subscription, with a 7-day trial</td><td>Depends on the tool</td></tr>
          <tr><th scope="row">Best for</th><td>A few words, quickly</td><td>Full control, for free</td><td>Big or difficult jobs</td><td>A new look</td></tr>
        </tbody>
      </table></div>
      <p class="under">Checked on 28 December 2026 against <a href="https://www.photopea.com/tuts/change-text-in-image-online/">Photopea’s own guide</a> and <a href="https://www.adobe.com/products/photoshop/plans.html">Adobe’s plans page</a>.</p>
      <h2 class="gap">When another tool is better</h2>
      ${qa([
    ['Hand-drawn or curved lettering', 'This editor looks for a real font on a fairly straight line. For a logo bent around a circle, use Photopea or Photoshop.'],
    ['You need layers', 'Here you get a finished picture back. If somebody has to keep working on it, make it in Photopea or Photoshop.'],
    ['You still have the design file', 'Open that and change it there. It’ll always beat editing a JPG.'],
    ['The whole picture should change', 'That’s what the AI tools are for.'],
  ])}
      <h2>How to do it by hand in Photopea</h2>
      <ol class="how">
        <li><h3>Cover the old words</h3><p>On a plain colour, hold Alt, click the background with the Brush, then paint. On grass or sand use the Healing Brush.</p></li>
        <li><h3>Find the font</h3><p>Compare a few letters closely. The a, g and R usually give it away.</p></li>
        <li><h3>Type the new ones</h3><p>Use the Type tool, then set the font, size and colour until it fits.</p></li>
        <li><h3>Soften it</h3><p>New letters are often too sharp. A tiny blur makes them sit in the photo.</p></li>
      </ol>
      <h2 class="gap">Questions</h2>
      ${qa([
    ['Is it free?', 'Yes, with no account, no watermark and no limit.'],
    ['Is my picture uploaded?', 'No. <a href="/privacy">It stays on your device, and you can check that yourself.</a>'],
    ['What if it doesn’t have my font?', 'It takes the closest one and tells you how close it is. You can pick another from the list.'],
    ['Can I do it on my phone?', 'Yes, in the browser. There’s nothing to install.'],
    ['Does it work on a PDF?', '<a href="/edit-pdf-text">Yes, scanned ones too.</a>'],
  ])}`,
}, {
  slug: 'privacy', kind: 'image', link: 'Privacy',
  title: 'Privacy: your files stay on your device | EditAnyText',
  description: 'Your photos and PDFs are opened, read and changed in your own browser and never sent to us. What the site does count, and how to check it yourself.',
  h1: 'Your files stay with you', choose: 'Choose a photo or PDF', share: 'share.jpg', ogDescription: 'What happens to your photos and PDFs here, and how to check it yourself.',
  more: `<h2>What happens to your file</h2>
      <p class="lead">It’s opened, read, changed and saved in your own browser. Nothing is uploaded, and there’s nothing on our side that could receive it.</p>
      <h2 class="gap">What the site does send and count</h2>
      ${qa([
    ['The editor comes to you', 'Your browser downloads the page, the fonts and the small programs that read text. They all come from editanytext.in.'],
    ['Visits are counted', 'With Vercel Web Analytics: which page, which country, which site you came from, and what kind of device and browser. No cookies, and nothing about your files or what you type.'],
    ['Vercel runs the server', 'Like any web host it sees the IP address a request comes from. <a href="https://vercel.com/legal/privacy-policy">That’s covered by their policy.</a>'],
    ['Nothing is kept in your browser', 'No cookies and no saved files. Close the tab and your picture is gone, so save it first. Your browser may keep a copy of the editor itself, so that it opens faster next time.'],
  ])}
      <h2>Check it yourself</h2>
      ${qa([
    ['Turn off the internet', 'Open a picture, wait until it has been read, then switch off your Wi-Fi. You can still tap, type and save.'],
    ['Watch what gets sent', 'Press F12, open the Network tab and edit something. Your file isn’t in the list.'],
    ['Read the code', 'All of it is public. <a href="https://github.com/vo1dfull/editanytext">It’s on GitHub.</a>'],
  ])}
      <h2>Who makes this</h2>
      <p class="lead">One person, vo1dfull. There are no ads and nothing is for sale. If something looks wrong or you have a question, <a href="https://github.com/vo1dfull/editanytext/issues">open an issue on GitHub</a>. Don’t put private pictures in it, everybody can see those.</p>
      <p class="under">Last changed on 28 December 2026.</p>`,
}]

export const links = here => `<nav class="else" aria-label="More pages">${[['', 'EditAnyText'], ...PAGES.map(p => [p.slug, p.link]), ['spot-the-edit', 'Game: spot the edit']].filter(([s]) => s !== here).map(([s, t]) => `<a href="/${s}">${t}</a>`).join('')}</nav>`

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
