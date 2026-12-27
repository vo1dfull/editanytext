// The reader's numbers travel as one byte each and are put back as floats here, so the model itself stays the same.
// A pack is: length of the list, the list, the model file without its big tensors, then per tensor its steps and its bytes.
/** `at`: where the floats go. `k` pieces of `c` channels of `m` numbers, one step per channel. */
export interface Part { at: number; k: number; c: number; m: number }

export function unpack(p: Uint8Array): Uint8Array<ArrayBuffer> {
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength), n = v.getUint32(0, true), { size, parts } = JSON.parse(new TextDecoder().decode(p.subarray(4, 4 + n))) as { size: number; parts: Part[] }
  const out = new Uint8Array(size); let from = 4 + n, to = 0
  for (const t of parts) { out.set(p.subarray(from, from + t.at - to), to); from += t.at - to; to = t.at + t.k * t.c * t.m * 4 }
  out.set(p.subarray(from, from + size - to), to); from += size - to
  for (const { at, k, c, m } of parts) {
    const step = new Float32Array(p.slice(from, from + c * 4).buffer), q = new Int8Array(p.buffer, p.byteOffset + from + c * 4, k * c * m), f = new Float32Array(k * c * m); from += c * 4 + q.length
    for (let a = 0, i = 0; a < k; a++) for (let b = 0; b < c; b++) for (let s = step[b], e = i + m; i < e; i++) f[i] = q[i] * s
    out.set(new Uint8Array(f.buffer), at)
  }
  return out
}
