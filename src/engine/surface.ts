/** Something to draw on. Older phones only have the kind that lives in the page, so the engine runs there for them. */
export const surface = (w: number, h: number): OffscreenCanvas => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c as unknown as OffscreenCanvas
}
export const fontSet: { add(f: FontFace): unknown } | undefined = (self as any).fonts ?? (globalThis as any).document?.fonts

/** Draws a word in a font of our own and looks at the result. Some browsers claim they can do this away from the page and then don't. */
export async function works(root: string): Promise<boolean> {
  try {
    if (!fontSet) return false
    const c = surface(260, 40).getContext('2d', { willReadFrequently: true })!, wide = (f: string) => { c.font = f; return c.measureText('Wimple 0123').width }, ink = () => { c.fillStyle = '#000'; c.clearRect(0, 0, 260, 40); c.fillText('Wimple 0123', 4, 28); const d = c.getImageData(0, 0, 260, 40).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i]; return n }
    const was = wide('24px monospace'), ff = new FontFace('Trial', await fetch(root + 'fonts/archivo-narrow-400i.woff2').then(r => r.arrayBuffer())); await ff.load(); fontSet.add(ff)
    return Math.abs(wide('24px Trial, monospace') - was) > 1 && ink() > 2000
  } catch { return false }
}
