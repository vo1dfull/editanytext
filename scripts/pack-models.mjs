// Packs the text reader for the web: every big tensor becomes one byte per number. src/ocr/unpack.ts puts it back.
import fs from 'node:fs'; import zlib from 'node:zlib'; import { unpack } from '../src/ocr/unpack.ts'

const int = (b, i) => { let r = 0, s = 1; for (;;) { const c = b[i++]; r += (c & 127) * s; if (c < 128) return [r, i]; s *= 128 } }
/** The fields of a protobuf message: number and value, or number, start and end. */
function fields(b, i, e) { const o = []; while (i < e) { let t, v; [t, i] = int(b, i); const w = t & 7; if (w === 0) { [v, i] = int(b, i); o.push([t >>> 3, v]) } else if (w === 2) { [v, i] = int(b, i); o.push([t >>> 3, i, i += v]) } else i += w === 5 ? 4 : 8 } return o }

export function pack(b, least = 512) {
  const g = fields(b, 0, b.length).find(f => f[0] === 7), parts = [], body = []; let worst = 0
  for (const t of fields(b, g[1], g[2]).filter(f => f[0] === 5)) {
    const q = fields(b, t[1], t[2]), dims = q.filter(f => f[0] === 1).flatMap(f => { if (f.length === 2) return [f[1]]; const o = []; for (let i = f[1], v; i < f[2];) { [v, i] = int(b, i); o.push(v) } return o }), raw = q.find(f => f[0] === 9), n = dims.reduce((a, c) => a * c, 1)
    if (q.find(f => f[0] === 2)[1] !== 1 || n < least || dims.length < 2 || !raw) continue
    const x = new Float32Array(b.buffer.slice(b.byteOffset + raw[1], b.byteOffset + raw[2])); let best = null
    // One step per channel, along whichever side loses less.
    for (const d of [0, 1]) {
      const k = d ? dims[0] : 1, c = dims[d], m = n / k / c, top = new Float32Array(c); for (let i = 0; i < n; i++) { const j = Math.floor(i / m) % c; top[j] = Math.max(top[j], Math.abs(x[i])) }
      const step = top.map(v => v / 127 || 1), y = new Int8Array(n); let off = 0, all = 0; for (let i = 0; i < n; i++) { const s = step[Math.floor(i / m) % c]; y[i] = Math.round(x[i] / s); off += (x[i] - y[i] * s) ** 2; all += x[i] ** 2 }
      if (!best || off + c * 1e-12 < best.off) best = { off, part: { at: raw[1], k, c, m }, step, y, loss: Math.sqrt(off / all) }
    }
    worst = Math.max(worst, best.loss); parts.push(best.part); body.push(Buffer.from(best.step.buffer), Buffer.from(best.y.buffer))
  }
  parts.forEach((p, i) => { if (i && p.at < parts[i - 1].at) throw new Error('Tensors out of order') })
  const list = Buffer.from(JSON.stringify({ size: b.length, parts })), len = Buffer.alloc(4), rest = []; len.writeUInt32LE(list.length); let to = 0
  for (const p of parts) { rest.push(b.subarray(to, p.at)); to = p.at + p.k * p.c * p.m * 4 } rest.push(b.subarray(to))
  return { out: Buffer.concat([len, list, ...rest, ...body]), worst, parts }
}

export function packModel(from, to) {
  const b = fs.readFileSync(from), { out, worst, parts } = pack(b), back = unpack(new Uint8Array(out)); let same = back.length === b.length, at = 0
  for (const p of [...parts, { at: b.length, k: 0, c: 0, m: 0 }]) { same &&= Buffer.compare(b.subarray(at, p.at), Buffer.from(back.buffer, at, p.at - at)) === 0; at = p.at + p.k * p.c * p.m * 4 }
  if (!same) throw new Error('The pack does not open again: ' + from)
  fs.writeFileSync(to, out); console.log(to, (b.length / 1e6).toFixed(1), 'MB to', (out.length / 1e6).toFixed(1), 'MB,', (zlib.brotliCompressSync(out, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } }).length / 1e6).toFixed(1), 'MB on the way, worst rounding', (worst * 100).toFixed(2) + '%')
}
if (process.argv[1]?.endsWith('pack-models.mjs') && process.argv[2]) packModel(process.argv[2], process.argv[3])
