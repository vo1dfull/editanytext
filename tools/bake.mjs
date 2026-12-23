// Bakes the light that the glass throws on the card, by sending rays through it.
// node tools/bake.mjs <work folder>   then   python tools/bake.py <work folder>
import { writeFileSync, readFileSync } from 'node:fs'
const OUT = process.argv[2], pgm = (f, w, h, b, k = 5) => writeFileSync(`${OUT}/${f}`, Buffer.concat([Buffer.from(`P${k} ${w} ${h} 255\n`), b]))
const HERO = new URL('../src/ui/hero/', import.meta.url)
let sd = 7; const rnd = () => { sd = sd + 0x6D2B79F5 | 0; let t = Math.imul(sd ^ sd >>> 15, 1 | sd); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }

{
  const G = JSON.parse(readFileSync(new URL('lens.json', HERO), 'utf8')), S = G.spheres, N = 256, span = G.span, T = [0, 1, 2].map(() => new Float64Array(N * N))
  const nl = Math.hypot(...G.light), L = G.light.map(v => v / nl), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], norm = a => { const l = Math.hypot(...a); return a.map(v => v / l) }
  const hit = (o, d) => { // where a ray enters and leaves the glass
    let tn = -1e9, tf = 1e9, a = 0, b = 0; const A = d[0] ** 2 + d[1] ** 2, B = o[0] * d[0] + o[1] * d[1], c = o[0] ** 2 + o[1] ** 2 - 1, q = B * B - A * c; if (q < 0) return null
    { const r = Math.sqrt(q); tn = (-B - r) / A; tf = (-B + r) / A; a = b = 4 }
    for (let i = 0; i < 4; i++) { const z = o[2] - S[i][0], e = o[0] * d[0] + o[1] * d[1] + z * d[2], f = o[0] ** 2 + o[1] ** 2 + z * z - S[i][1] ** 2, g = e * e - f; if (g < 0) return null; const r = Math.sqrt(g); if (-e - r > tn) { tn = -e - r; a = i } if (-e + r < tf) { tf = -e + r; b = i } }
    return tf > tn ? [tn, a, tf, b] : null
  }
  const nor = (p, i) => norm(i === 4 ? [p[0], p[1], 0] : [p[0], p[1], p[2] - S[i][0]]), go = (o, d, t) => [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]
  const refr = (d, n, e) => { const c = dot(d, n), k = 1 - e * e * (1 - c * c); return k < 0 ? null : d.map((v, i) => e * v - (e * c + Math.sqrt(k)) * n[i]) }, F = (c) => .04 + .96 * (1 - Math.abs(c)) ** 5
  const M = 3000, E = span + 1.2, per = (2 * E / M) ** 2 / (2 * span / N) ** 2, put = (c, x, y, w) => { const i = Math.floor((x + span) / (2 * span) * N), j = Math.floor((y + span) / (2 * span) * N); if (i >= 0 && j >= 0 && i < N && j < N) T[c][i + j * N] += w * per }
  // Rays are spread evenly over the paper, as if there were no glass, and then sent through it.
  const u = norm([L[2], 0, -L[0]]), v = [L[1] * u[2] - L[2] * u[1], L[2] * u[0] - L[0] * u[2], L[0] * u[1] - L[1] * u[0]]
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
    const x = ((i + rnd()) / M * 2 - 1) * E, y = ((j + rnd()) / M * 2 - 1) * E, a = (rnd() * 2 - 1) * G.size, b = (rnd() * 2 - 1) * G.size * 1.25, to = norm([0, 1, 2].map(k => L[k] + u[k] * a + v[k] * b)), d = to.map(k => -k)
    const o = [x + to[0] / to[2] * 4, y + to[1] / to[2] * 4, 4 - G.hover], h = hit(o, d); if (!h) { for (let c = 0; c < 3; c++) put(c, x, y, 1); continue }
    const p = go(o, d, h[0]), n = nor(p, h[1]), w0 = 1 - F(dot(d, n))
    for (let c = 0; c < 3; c++) {
      const ior = G.ior + (c - 1) * .012; let q = p, e = refr(d, n, 1 / ior), w = w0
      for (let k = 0; k < 4; k++) { const g = hit(go(q, e, 1e-4), e); if (!g) break; q = go(q, e, g[2] + 1e-4); const m = nor(q, g[3]), r = refr(e, m.map(z => -z), ior); if (r) { if (r[2] < 0) { const t = (-G.hover - q[2]) / r[2]; put(c, q[0] + r[0] * t, q[1] + r[1] * t, w * (1 - F(dot(r, m)))) } break } const s = 2 * dot(e, m); e = e.map((z, i) => z - s * m[i]); w *= .98 }
    }
  }
  const B = Buffer.alloc(N * N * 3); let top = 0
  for (let c = 0; c < 3; c++) { let A = T[c]; for (let p = 0; p < 2; p++) for (const s of [1, N]) { const o = new Float64Array(N * N); for (let i = 0; i < N * N; i++) o[i] = ((A[i - s] ?? A[i]) + 2 * A[i] + (A[i + s] ?? A[i])) / 4; A = o } for (let i = 0; i < N * N; i++) { top = Math.max(top, A[i]); const j = i % N, l = (i / N) | 0, m = Math.min(j, l, N - 1 - j, N - 1 - l) / 20, z = m < 1 ? 1 + (A[i] - 1) * m : A[i]; B[i * 3 + c] = Math.min(255, Math.round(Math.sqrt(z) * 128)) } }
  pgm('light.ppm', N, N, B, 6); console.log('light, brightest', top.toFixed(2))
}
