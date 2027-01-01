# What the first screen is made of

- Card, character, scribbles, bars, glass and light: our own, drawn by `tools/card.html` and `tools/bake.mjs` and traced live by `glass.ts`. The place, the names and every line on the card are made up. It is a joke card and copies no real document.
- `name-before.webp` and `name-after.webp` are cut out of the same joke card.
- Lettering on the card: Bowlby One and Archivo Narrow, both SIL Open Font License 1.1.
- `motel.jpg`, the photo that opens: Tim Mossholder, Wikimedia Commons, CC0.
- `notice.pdf` and the `paper-`, `day-`, `friday` and `monday-` pictures: our own. The day was changed with the editor itself. Lettering: Zilla Slab, SIL Open Font License 1.1.
- `sign-before.webp` and `sign-after.webp`: from the same photo by Tim Mossholder, CC0. The word was changed with the editor itself.
- The `flyer-` pictures: our own. The day was changed with the editor itself. Lettering: Ultra, Apache License 2.0, and Arvo, SIL Open Font License 1.1.
- The `worm-` and `gibberish-` pictures: from "VermisScriptor" by Leonard IA, made with AI, CC0 and public domain, https://commons.wikimedia.org/wiki/File:VermisScriptor.jpg. Changed with the editor itself.
- The `bagel-` pictures: from "Bread shortage sign due to maui gas leak" by Sonia, CC0, https://commons.wikimedia.org/wiki/File:Bread_shortage_sign_due_to_maui_gas_leak.jpg. Changed with the editor itself; `bagel-sharp.webp` with the blur turned off.
- The `bus-` and `glare-` pictures: from "RapidKL bus timetable" by Scottinglis, public domain, https://commons.wikimedia.org/wiki/File:RapidKL_bus_timetable.JPG. Changed with the editor itself.
- The `menu-` and `pond-` pictures: from "1915-07-25 Fort William Hotel Lake George New York menu B", author unknown, public domain, https://commons.wikimedia.org/wiki/File:1915-07-25_Fort_William_Hotel_Lake_George_New_York_menu_B.jpg. Changed with the editor itself.
- The `self-` and `dark-` pictures: screenshots of our own pages. Changed with the editor itself.

To make it again, with the dev server running: `node tools/card.mjs <work>`, `node tools/bake.mjs <work>`, `python tools/bake.py <work>`, then the stills as in `tools/stills.py`.

## The game

The five photos in `../spot`. In each pair `a` is the photo and `b` has one line changed with the editor itself.

- `notice`: the same photo as `bagel-`, CC0.
- `bus`: the same photo as `bus-`, public domain.
- `menu`: the same 1915 brochure as `menu-`, public domain.
- `label`: "FvfMuseumManila6500 26" by Judgefloro, public domain, https://commons.wikimedia.org/wiki/File:FvfMuseumManila6500_26.JPG
- `wall`: "Introduction label NMW" by BurgererSF, CC0, https://commons.wikimedia.org/wiki/File:Introduction_label_NMW.jpg
- `../../../public/share-spot.jpg` uses the `notice` photo.
