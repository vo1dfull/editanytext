// Turns a picture file into pixels away from the page, so opening a big photo never freezes it.
self.onmessage = async (e: MessageEvent<{ src: ImageBitmap; w: number; h: number }>) => {
  const { src, w, h } = e.data
  try {
    const x = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h); src.close()
    const px = x.getImageData(0, 0, w, h).data; x.canvas.width = 0; const copy = px.slice(), n = new ImageData(px, w, h), show = await createImageBitmap(n), read = await createImageBitmap(n)
    ;(self as any).postMessage({ px, copy: copy.buffer, show, read }, [px.buffer, copy.buffer, show, read])
  } catch (x) { self.postMessage({ e: String(x) }) }
}
