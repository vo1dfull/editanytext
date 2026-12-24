# EditAnyText

Change the words in any photo or PDF. Tap a word, type something else, and the new word gets the same font, size, colour, thickness and blur as the old one.

Try it: https://editanytext.in

Everything runs in your browser. Your files are never uploaded.

## Run it

```
npm install
npm run dev
```

Then open http://localhost:5199. `npm run build` makes the finished site in `dist`.

## How it works

- `src/ocr` finds and reads the text, with PP-OCRv6 running on your own device
- `src/engine` works out the font, size, ink, blur, light and paper, cleans the old word away and draws the new one
- `src/erase` is the eraser, LaMa running on your graphics chip. Devices that are too weak for it get a simpler one
- `core` is the heavy part in Rust, compiled to WebAssembly. The result is included, so you only need Rust to change it: `node scripts/build-core.mjs`
- `src/ui` is everything you see
- `src/ui/hero` is the magic glass on the first screen, live in WebGL

## What it can't do well yet

Handwriting, text that curves, fonts it doesn't have, some lines that mix bold and normal text, and strong glare. If you find a photo it gets wrong, open an issue, but only share photos that are fine to be public.

## Licence

Our code is MIT. Fonts, models and packages keep their own licences, see [THIRD-PARTY.md](THIRD-PARTY.md).
