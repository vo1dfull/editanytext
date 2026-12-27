# Things made by others

The MIT licence of this project covers our own code. These parts keep their own licences.

## Packages and models

| Name | Version | Licence |
|---|---|---|
| @arcships/light-ocr-model-ppocrv6-small | 0.3.4 | Apache-2.0 |
| @arcships/light-ocr-model-ppocrv6-tiny | 0.1.0 | Apache-2.0 |
| @cantoo/pdf-lib | 2.11.1 | MIT |
| onnxruntime-web | 1.31.1 | MIT |
| pdfjs-dist | 6.5.438 | Apache-2.0 |
| playwright-core | 1.66.1 | Apache-2.0 |
| typescript | 7.1.2 | Apache-2.0 |
| vite | 8.4.5 | MIT |

The text readers in `public/models` are PP-OCRv6 from PaddleOCR, Apache-2.0. We changed them: `scripts/pack-models.mjs` rounds their numbers to one byte each to make them smaller. The files in `public/pdf` come from PDF.js, Apache-2.0.

The eraser in `public/models/eraser.onnx` is LaMa (https://github.com/advimman/lama), Apache-2.0, by Roman Suvorov and others. It was exported by Carve (https://huggingface.co/Carve/LaMa-ONNX) and made smaller. It was trained on the Places2 photos.

`src/ocr/ort` and `src/erase/ort` are changed copies of files from onnxruntime-web, MIT.

The full Apache-2.0 text is in `licenses/Apache-2.0.txt`.

## Photos

All from Wikimedia Commons. Links and what we changed are in [src/ui/hero/SOURCES.md](src/ui/hero/SOURCES.md).

| Photo | By | Licence |
|---|---|---|
| `motel.jpg` and the `sign-` pictures | Tim Mossholder | CC0 |
| Shop notice (`bagel-`, `notice-`, `share-spot.jpg`) | Sonia | CC0 |
| Bus timetable (`bus-`, `glare-`) | Scottinglis | Public domain |
| Hotel brochure from 1915 (`menu-`, `pond-`) | Unknown | Public domain |
| Museum wall (`wall-`) | BurgererSF | CC0 |
| Painting label (`label-`) | Judgefloro | Public domain |

## Fonts

Full texts are in `licenses/fonts`.

| Font | Licence |
|---|---|
| national-park | OFL-1.1 |
| abril-fatface | OFL-1.1 |
| albert-sans | OFL-1.1 |
| aldrich | OFL-1.1 |
| alfa-slab-one | OFL-1.1 |
| anton | OFL-1.1 |
| archivo | OFL-1.1 |
| archivo-black | OFL-1.1 |
| archivo-narrow | OFL-1.1 |
| arimo | OFL-1.1 |
| arvo | OFL-1.1 |
| asap | OFL-1.1 |
| assistant | OFL-1.1 |
| audiowide | OFL-1.1 |
| baloo-2 | OFL-1.1 |
| bangers | OFL-1.1 |
| barlow | OFL-1.1 |
| barlow-condensed | OFL-1.1 |
| barlow-semi-condensed | OFL-1.1 |
| be-vietnam-pro | OFL-1.1 |
| bebas-neue | OFL-1.1 |
| bitter | OFL-1.1 |
| black-ops-one | OFL-1.1 |
| bowlby-one | OFL-1.1 |
| bungee | OFL-1.1 |
| cabin | OFL-1.1 |
| caladea | OFL-1.1 |
| carlito | OFL-1.1 |
| caveat | OFL-1.1 |
| chakra-petch | OFL-1.1 |
| changa-one | OFL-1.1 |
| cinzel | OFL-1.1 |
| comfortaa | OFL-1.1 |
| comic-neue | OFL-1.1 |
| courier-prime | OFL-1.1 |
| cousine | OFL-1.1 |
| creepster | OFL-1.1 |
| crimson-text | OFL-1.1 |
| dancing-script | OFL-1.1 |
| dm-sans | OFL-1.1 |
| dm-serif-display | OFL-1.1 |
| dotgothic16 | OFL-1.1 |
| eb-garamond | OFL-1.1 |
| exo-2 | OFL-1.1 |
| figtree | OFL-1.1 |
| fira-code | OFL-1.1 |
| fira-sans | OFL-1.1 |
| fira-sans-condensed | OFL-1.1 |
| fjalla-one | OFL-1.1 |
| fredoka | OFL-1.1 |
| geist | OFL-1.1 |
| geist-mono | OFL-1.1 |
| gelasio | OFL-1.1 |
| handjet | OFL-1.1 |
| heebo | OFL-1.1 |
| hind | OFL-1.1 |
| ibm-plex-mono | OFL-1.1 |
| ibm-plex-sans | OFL-1.1 |
| inconsolata | OFL-1.1 |
| indie-flower | OFL-1.1 |
| instrument-sans | OFL-1.1 |
| inter | OFL-1.1 |
| jersey-10 | OFL-1.1 |
| jersey-15 | OFL-1.1 |
| jersey-20 | OFL-1.1 |
| jersey-25 | OFL-1.1 |
| jetbrains-mono | OFL-1.1 |
| josefin-sans | OFL-1.1 |
| jost | OFL-1.1 |
| kalam | OFL-1.1 |
| kanit | OFL-1.1 |
| karla | OFL-1.1 |
| lato | OFL-1.1 |
| league-gothic | OFL-1.1 |
| league-spartan | OFL-1.1 |
| lexend | OFL-1.1 |
| libre-baskerville | OFL-1.1 |
| libre-franklin | OFL-1.1 |
| lilita-one | OFL-1.1 |
| lobster | OFL-1.1 |
| lora | OFL-1.1 |
| luckiest-guy | Apache-2.0 |
| manrope | OFL-1.1 |
| maven-pro | OFL-1.1 |
| medievalsharp | OFL-1.1 |
| merriweather | OFL-1.1 |
| metamorphous | OFL-1.1 |
| michroma | OFL-1.1 |
| micro-5 | OFL-1.1 |
| montserrat | OFL-1.1 |
| mukta | OFL-1.1 |
| mulish | OFL-1.1 |
| noto-sans | OFL-1.1 |
| noto-sans-devanagari | OFL-1.1 |
| noto-serif | OFL-1.1 |
| nunito | OFL-1.1 |
| nunito-sans | OFL-1.1 |
| open-sans | OFL-1.1 |
| orbitron | OFL-1.1 |
| oswald | OFL-1.1 |
| outfit | OFL-1.1 |
| overpass | OFL-1.1 |
| oxanium | OFL-1.1 |
| oxygen | OFL-1.1 |
| pacifico | OFL-1.1 |
| passion-one | OFL-1.1 |
| patrick-hand | OFL-1.1 |
| paytone-one | OFL-1.1 |
| permanent-marker | Apache-2.0 |
| pirata-one | OFL-1.1 |
| pixelify-sans | OFL-1.1 |
| play | OFL-1.1 |
| playfair-display | OFL-1.1 |
| plus-jakarta-sans | OFL-1.1 |
| poppins | OFL-1.1 |
| press-start-2p | OFL-1.1 |
| prompt | OFL-1.1 |
| pt-sans | OFL-1.1 |
| pt-serif | OFL-1.1 |
| public-sans | OFL-1.1 |
| quantico | OFL-1.1 |
| quicksand | OFL-1.1 |
| rajdhani | OFL-1.1 |
| raleway | OFL-1.1 |
| red-hat-display | OFL-1.1 |
| righteous | OFL-1.1 |
| roboto | OFL-1.1 |
| roboto-condensed | OFL-1.1 |
| roboto-mono | OFL-1.1 |
| roboto-slab | Apache-2.0 |
| rubik | OFL-1.1 |
| russo-one | OFL-1.1 |
| saira | OFL-1.1 |
| saira-condensed | OFL-1.1 |
| sigmar-one | OFL-1.1 |
| signika | OFL-1.1 |
| silkscreen | OFL-1.1 |
| sora | OFL-1.1 |
| source-code-pro | OFL-1.1 |
| source-sans-3 | OFL-1.1 |
| space-grotesk | OFL-1.1 |
| space-mono | OFL-1.1 |
| special-elite | Apache-2.0 |
| staatliches | OFL-1.1 |
| teko | OFL-1.1 |
| tektur | OFL-1.1 |
| tinos | OFL-1.1 |
| tiny5 | OFL-1.1 |
| titan-one | OFL-1.1 |
| titillium-web | OFL-1.1 |
| ubuntu | UFL-1.0 |
| ultra | Apache-2.0 |
| uncial-antiqua | OFL-1.1 |
| urbanist | OFL-1.1 |
| varela-round | OFL-1.1 |
| viga | OFL-1.1 |
| vt323 | OFL-1.1 |
| work-sans | OFL-1.1 |
| zilla-slab | OFL-1.1 |
