//! The pixel work behind the matcher. JavaScript draws the letters, everything after that happens here.
#![allow(static_mut_refs, non_snake_case, clippy::missing_safety_doc, clippy::too_many_arguments)]
use core::arch::wasm32::*;

/// A w×h picture that is zero everywhere outside `b` (x0, y0, x1, y1).
#[derive(Default)]
struct Buf { d: Vec<f32>, w: usize, h: usize, b: [usize; 4] }
impl Buf {
    fn reset(&mut self, w: usize, h: usize) {
        if self.w != w || self.h != h { self.d.clear(); self.d.resize(w * h, 0.0); self.w = w; self.h = h }
        else { let [x0, y0, x1, y1] = self.b; for y in y0..y1 { self.d[y * w + x0..y * w + x1].fill(0.0) } }
        self.b = [0; 4];
    }
}
/// One picture to compare with, kept only at the pixels that count. Lengths are rounded up to 4 with zeros.
#[derive(Default)]
struct Region { w: usize, h: usize, n: usize, st: usize, roi: Vec<u32>, i: [Vec<f32>; 3], b: [Vec<f32>; 3], mask: Vec<f32> }

/// Letters drawn once at a large size, as running totals, so any smaller size is a few subtractions away.
struct Master { w: usize, h: usize, d: Vec<f32> }

struct State {
    masters: Vec<Master>, bytes: usize, edge: Vec<(usize, f64)>, p0: Vec<f64>, p1: Vec<f64>,
    raw: Vec<u32>, a: Vec<f32>, c: Vec<f32>, cov: Vec<Buf>, soft: Vec<Buf>, reg: Vec<Region>,
    bt: Vec<f32>, res: [Vec<f32>; 2], j: Vec<Vec<f32>>, f: [Vec<f32>; 6], s: Vec<f32>, t: Vec<f32>, g: Vec<f32>, row: Vec<f32>, sum: Vec<u32>, tmp: Vec<f32>, out: [f64; 272],
}
static mut ST: Option<State> = None;
fn st() -> &'static mut State {
    unsafe { ST.get_or_insert_with(|| State { masters: vec![], bytes: 0, edge: vec![], p0: vec![], p1: vec![], raw: vec![], a: vec![], c: vec![], cov: (0..12).map(|_| Buf::default()).collect(), soft: (0..12).map(|_| Buf::default()).collect(), reg: (0..6).map(|_| Region::default()).collect(), bt: vec![], res: Default::default(), j: (0..16).map(|_| vec![]).collect(), f: Default::default(), s: vec![], t: vec![], g: vec![], row: vec![], sum: vec![], tmp: vec![], out: [0.0; 272] }) }
}
fn grow<T: Clone + Default>(v: &mut Vec<T>, n: usize) { if v.len() < n { v.resize(n, T::default()) } }

#[no_mangle] pub extern "C" fn out() -> *const f64 { st().out.as_ptr() }
#[no_mangle] pub extern "C" fn raw(n: usize) -> *mut u32 { let s = st(); grow(&mut s.raw, n); s.raw.as_mut_ptr() }
#[no_mangle] pub extern "C" fn floats(which: u32, n: usize) -> *mut f32 { let s = st(); let v = if which == 0 { &mut s.a } else { &mut s.c }; grow(v, n); v.as_mut_ptr() }
#[no_mangle] pub extern "C" fn soft_ptr(k: usize) -> *const f32 { st().soft[k].d.as_ptr() }

/// Shrinks the drawn letters to coverage, 0 to 1. `ch` 3 reads opacity, 0 to 2 reads one colour drawn dark on white.
#[no_mangle] pub extern "C" fn cover(slot: usize, w: usize, h: usize, x0: usize, y0: usize, bw: usize, bh: usize, ss: usize, ch: u32) {
    let s = st(); let o = &mut s.cov[slot]; o.reset(w, h);
    let rw = bw * ss; grow(&mut s.sum, rw + 4);
    let k = 1.0 / (255 * ss * ss) as f32; let sh = ch * 8;
    let (mut lx, mut hx, mut ly, mut hy) = (usize::MAX, 0, usize::MAX, 0);
    for y in 0..bh {
        let line = &mut o.d[(y + y0) * w + x0..(y + y0) * w + x0 + bw];
        if ss == 1 {
            let r = &s.raw[y * rw..(y + 1) * rw];
            if ch == 3 { for (a, p) in line.iter_mut().zip(r) { *a = (p >> 24) as f32 * k } }
            else { for (a, p) in line.iter_mut().zip(r) { *a = 1.0 - ((p >> sh) & 255) as f32 * k } }
        } else {
            let sum = &mut s.sum[..rw]; sum.fill(0);
            for j in 0..ss { let r = &s.raw[(y * ss + j) * rw..(y * ss + j + 1) * rw]; for (a, p) in sum.iter_mut().zip(r) { *a += p >> 24 } }
            if ss == 3 { for (a, q) in line.iter_mut().zip(sum.chunks_exact(3)) { *a = (q[0] + q[1] + q[2]) as f32 * k } }
            else { for (a, q) in line.iter_mut().zip(sum.chunks_exact(ss)) { *a = q.iter().sum::<u32>() as f32 * k } }
        }
        if let Some(f) = line.iter().position(|v| *v != 0.0) {
            let e = line.iter().rposition(|v| *v != 0.0).unwrap();
            lx = lx.min(f); hx = hx.max(e + 1); ly = ly.min(y); hy = y + 1;
        }
    }
    if hx > 0 { o.b = [x0 + lx, y0 + ly, x0 + hx, y0 + hy] }
}

/// Keeps part of the last drawing (`rw` wide) as a master. Returns its number.
#[no_mangle] pub extern "C" fn master(rw: usize, x0: usize, w: usize, h: usize) -> usize {
    let s = st(); let q = w + 1; let mut d = vec![0f32; q * (h + 1)];
    for y in 0..h { let mut t = 0u32; let (up, dn) = d.split_at_mut((y + 1) * q); let up = &up[y * q..]; let r = &s.raw[y * rw + x0..y * rw + x0 + w]; for x in 0..w { t += r[x] >> 24; dn[x + 1] = up[x + 1] + t as f32 } }
    s.bytes += d.len() * 4; s.masters.push(Master { w, h, d }); s.masters.len() - 1
}
#[no_mangle] pub extern "C" fn master_bytes() -> usize { st().bytes }
#[no_mangle] pub extern "C" fn drop_masters() { let s = st(); s.masters.clear(); s.bytes = 0 }
#[no_mangle] pub extern "C" fn blank(slot: usize, w: usize, h: usize) { st().cov[slot].reset(w, h) }
/// Adds a master to a coverage slot with its corner at (x, y), kx by ky times its size. Exact area under every pixel.
#[no_mangle] pub extern "C" fn stamp(slot: usize, id: usize, x: f64, y: f64, kx: f64, ky: f64) {
    let s = st(); let o = &mut s.cov[slot]; let m = &s.masters[id]; let q = m.w + 1; let (gw, gh) = (m.w as f64, m.h as f64);
    let x0 = x.floor().max(0.0) as usize; let y0 = y.floor().max(0.0) as usize;
    let x1 = ((x + gw * kx).ceil().max(0.0) as usize).min(o.w); let y1 = ((y + gh * ky).ceil().max(0.0) as usize).min(o.h);
    if x1 <= x0 || y1 <= y0 { return }
    let n = x1 - x0 + 1; let cut = |v: f64, top: usize| { let v = v.clamp(0.0, top as f64); let i = (v as usize).min(top - 1); (i, v - i as f64) };
    s.edge.clear(); s.edge.extend((0..n).map(|i| cut(((x0 + i) as f64 - x) / kx, m.w)));
    let line = |j: usize, p: &mut Vec<f64>| {
        let (i, f) = cut((j as f64 - y) / ky, m.h); let (a, b) = (&m.d[i * q..(i + 1) * q], &m.d[(i + 1) * q..(i + 2) * q]);
        p.clear(); p.extend(s.edge.iter().map(|&(u, g)| { let t = a[u] as f64 + (a[u + 1] - a[u]) as f64 * g; let v = b[u] as f64 + (b[u + 1] - b[u]) as f64 * g; t + (v - t) * f }))
    };
    let k = kx * ky / 255.0; line(y0, &mut s.p0);
    for j in y0..y1 {
        line(j + 1, &mut s.p1); let r = &mut o.d[j * o.w + x0..j * o.w + x1];
        for (i, v) in r.iter_mut().enumerate() { let a = (((s.p1[i + 1] - s.p1[i] - s.p0[i + 1] + s.p0[i]) * k) as f32).clamp(0.0, 1.0); *v += a - *v * a }
        std::mem::swap(&mut s.p0, &mut s.p1);
    }
    o.b = if o.b[2] > o.b[0] { [o.b[0].min(x0), o.b[1].min(y0), o.b[2].max(x1), o.b[3].max(y1)] } else { [x0, y0, x1, y1] };
}

/// The same for leaning or turned text. (a, b, c, d) turns page distances from (x, y) into master distances from (u, v).
/// Each pixel's tilted footprint is taken as an upright one of the same size.
#[no_mangle] pub extern "C" fn stamp_turned(slot: usize, id: usize, x: f64, y: f64, u: f64, v: f64, a: f64, b: f64, c: f64, d: f64, hu: f64, hv: f64) {
    let s = st(); let o = &mut s.cov[slot]; let m = &s.masters[id]; let q = m.w + 1; let (gw, gh) = (m.w as f64, m.h as f64); let det = a * d - b * c;
    let (mut lx, mut hx, mut ly, mut hy) = (f64::MAX, f64::MIN, f64::MAX, f64::MIN);
    for (p, r) in [(0.0, 0.0), (gw, 0.0), (0.0, gh), (gw, gh)] { let (p, r) = (p - u, r - v); let (X, Y) = (x + (d * p - b * r) / det, y + (a * r - c * p) / det); lx = lx.min(X); hx = hx.max(X); ly = ly.min(Y); hy = hy.max(Y) }
    let x0 = (lx - 1.0).max(0.0) as usize; let y0 = (ly - 1.0).max(0.0) as usize; let x1 = ((hx + 1.0).ceil().max(0.0) as usize).min(o.w); let y1 = ((hy + 1.0).ceil().max(0.0) as usize).min(o.h);
    if x1 <= x0 || y1 <= y0 { return }
    let cut = |v: f64, top: usize| { let v = v.clamp(0.0, top as f64); let i = (v as usize).min(top - 1); (i, v - i as f64) };
    let k = 1.0 / (4.0 * hu * hv * 255.0);
    for j in y0..y1 { for i in x0..x1 {
        let (X, Y) = (i as f64 + 0.5 - x, j as f64 + 0.5 - y); let (p, r) = (a * X + b * Y + u, c * X + d * Y + v);
        if p + hu <= 0.0 || r + hv <= 0.0 || p - hu >= gw || r - hv >= gh { continue }
        let (l, z) = (cut(p - hu, m.w), cut(p + hu, m.w));
        let row = |(t, f): (usize, f64)| { let g = |r: &[f32]| { let e = |(i, f): (usize, f64)| r[i] as f64 + (r[i + 1] - r[i]) as f64 * f; e(z) - e(l) }; let (a, b) = (g(&m.d[t * q..(t + 1) * q]), g(&m.d[(t + 1) * q..(t + 2) * q])); a + (b - a) * f };
        let w = (((row(cut(r + hv, m.h)) - row(cut(r - hv, m.h))) * k) as f32).clamp(0.0, 1.0); let e = &mut o.d[j * o.w + i]; *e += w - *e * w;
    } }
    o.b = if o.b[2] > o.b[0] { [o.b[0].min(x0), o.b[1].min(y0), o.b[2].max(x1), o.b[3].max(y1)] } else { [x0, y0, x1, y1] };
}

/// Something between two coverages, used for outline widths that fall between two drawn ones.
#[no_mangle] pub extern "C" fn mix(to: usize, from: usize, t: f32) {
    let s = st(); let [a, b] = s.cov.get_disjoint_mut([to, from]).unwrap(); let (p, q) = (a.b, b.b); if q[2] <= q[0] { return }
    let r = if p[2] > p[0] { [p[0].min(q[0]), p[1].min(q[1]), p[2].max(q[2]), p[3].max(q[3])] } else { q };
    for y in r[1]..r[3] { let l = y * a.w + r[0]..y * a.w + r[2]; for (v, w) in a.d[l.clone()].iter_mut().zip(&b.d[l]) { *v += (w - *v) * t } }
    a.b = r;
}

/// Edge contrast and blur. Pixels past the edge repeat the edge.
fn soften(src: &Buf, dst: &mut Buf, gamma: f64, sigma: f64, row: &mut Vec<f32>, tmp: &mut Vec<f32>) {
    let (w, h) = (src.w, src.h); dst.reset(w, h);
    let [x0, y0, x1, y1] = src.b; if x1 <= x0 { return }
    let pow = (gamma - 1.0).abs() >= 0.01; let g = gamma as f32;
    let fix = |v: f32| if pow && v > 0.0 && v < 1.0 { v.powf(g) } else { v };
    if sigma < 0.12 {
        for y in y0..y1 { let r = y * w + x0..y * w + x1; for (a, b) in dst.d[r.clone()].iter_mut().zip(&src.d[r]) { *a = fix(*b) } }
        dst.b = src.b; return
    }
    let r = ((sigma * 3.0).ceil() as usize).max(1);
    let mut k = vec![0f64; r + 1]; let mut sum = 0.0;
    for (i, q) in k.iter_mut().enumerate() { let mut v = 0.0; for j in -2..=2 { let t = i as f64 + j as f64 / 5.0; v += (-t * t / (2.0 * sigma * sigma)).exp() } *q = v; sum += if i > 0 { 2.0 * v } else { v } }
    let k: Vec<f32> = k.iter().map(|v| (v / sum) as f32).collect();
    let (ax, bx) = (x0.saturating_sub(r), (x1 + r).min(w)); let (ay, by) = (y0.saturating_sub(r), (y1 + r).min(h));
    let bw = bx - ax; let tw = bw + 4;
    grow(row, bw + 2 * r + 8); if tmp.len() < tw * (y1 - y0) { tmp.resize(tw * (y1 - y0), 0.0) }
    unsafe {
        for y in y0..y1 {
            // row[i] is the source at ax - r + i, with the ends repeated.
            row[..bw + 2 * r + 8].fill(0.0);
            let base = ax as isize - r as isize;
            for x in x0..x1 { row[(x as isize - base) as usize] = fix(src.d[y * w + x]) }
            if x0 == 0 { let v = row[r]; if ax == 0 { row[..r].fill(v) } }
            if x1 == w { let e = (w as isize - base) as usize; let v = row[e - 1]; row[e..e + r].fill(v) }
            let o = tmp.as_mut_ptr().add((y - y0) * tw); let p = row.as_ptr().add(r); let mut x = 0;
            while x < bw {
                let q = p.add(x); let mut v = f32x4_mul(v128_load(q as _), f32x4_splat(k[0]));
                for j in 1..=r { v = f32x4_add(v, f32x4_mul(f32x4_add(v128_load(q.sub(j) as _), v128_load(q.add(j) as _)), f32x4_splat(*k.get_unchecked(j)))) }
                v128_store(o.add(x) as _, v); x += 4;
            }
        }
        // Rows outside the letters are empty, unless the letters touch the edge.
        let at = |y: isize| -> Option<*const f32> { let y = y.clamp(0, h as isize - 1) as usize; if y >= y0 && y < y1 { Some(tmp.as_ptr().add((y - y0) * tw)) } else { None } };
        for y in ay..by {
            let o = dst.d.as_mut_ptr().add(y * w + ax);
            for j in -(r as isize)..=r as isize {
                let Some(q) = at(y as isize + j) else { continue }; let kk = f32x4_splat(k[j.unsigned_abs()]); let mut x = 0;
                while x + 4 <= bw { v128_store(o.add(x) as _, f32x4_add(v128_load(o.add(x) as _), f32x4_mul(v128_load(q.add(x) as _), kk))); x += 4 }
                while x < bw { *o.add(x) += *q.add(x) * k[j.unsigned_abs()]; x += 1 }
            }
        }
    }
    dst.b = [ax, ay, bx, by];
}
#[no_mangle] pub extern "C" fn soft(dst: usize, src: usize, gamma: f64, sigma: f64) { let s = st(); soften(&s.cov[src], &mut s.soft[dst], gamma, sigma, &mut s.row, &mut s.tmp) }
/// Blurs a whole picture handed over in `floats(0)`, in place.
#[no_mangle] pub extern "C" fn blur(w: usize, h: usize, gamma: f64, sigma: f64) {
    let s = st(); let a = Buf { d: s.a[..w * h].to_vec(), w, h, b: [0, 0, w, h] }; let mut o = Buf::default();
    soften(&a, &mut o, gamma, sigma, &mut s.row, &mut s.tmp); s.a[..w * h].copy_from_slice(&o.d);
}

/// Takes the picture from `floats(0)`, the background from `floats(1)` and the pixel list from `raw`.
#[no_mangle] pub extern "C" fn region(k: usize, w: usize, h: usize, chans: usize, n: usize, back: u32) {
    let s = st(); let r = &mut s.reg[k]; let m = (n + 3) & !3;
    r.w = w; r.h = h; r.n = n; r.st = chans; r.roi.clear(); r.roi.extend_from_slice(&s.raw[..n]);
    for c in 0..chans {
        r.i[c].clear(); r.i[c].extend(s.raw[..n].iter().map(|i| s.a[*i as usize * chans + c])); r.i[c].resize(m, 0.0);
        r.b[c].clear(); if back != 0 { r.b[c].extend(s.raw[..n].iter().map(|i| s.c[*i as usize * chans + c])) } r.b[c].resize(m, 0.0);
    }
    r.mask.clear(); r.mask.resize(w * h, 0.0); for i in &r.roi { r.mask[*i as usize] = 1.0 }
}

/// Sums in small blocks so that single precision stays accurate.
fn dot(a: &[f32], b: &[f32]) -> f64 {
    let n = a.len().min(b.len()); let mut t = 0f64; let mut i = 0;
    unsafe {
        while i + 4 <= n {
            let e = (i + 128).min(n & !3); let mut v = f32x4_splat(0.0);
            while i < e { v = f32x4_add(v, f32x4_mul(v128_load(a.as_ptr().add(i) as _), v128_load(b.as_ptr().add(i) as _))); i += 4 }
            t += f32x4_extract_lane::<0>(v) as f64 + f32x4_extract_lane::<1>(v) as f64 + f32x4_extract_lane::<2>(v) as f64 + f32x4_extract_lane::<3>(v) as f64;
        }
    }
    while i < n { t += (a[i] * b[i]) as f64; i += 1 }
    t
}

/// The shape to look for, blurred and zero padded by a row on both sides.
#[no_mangle] pub extern "C" fn target(w: usize, h: usize) { let s = st(); s.bt.clear(); s.bt.resize(w + 1, 0.0); s.bt.extend_from_slice(&s.a[..w * h]); s.bt.resize(w * h + 2 * w + 2, 0.0) }
/// How alike a drawn shape and the target are, for it and its eight neighbours. out[0] is the shape's own weight.
#[no_mangle] pub extern "C" fn alike(k: usize, reg: usize, around: u32) {
    let s = st(); let b = &s.soft[k]; let m = &s.reg[reg].mask; let w = b.w; let [x0, y0, x1, y1] = b.b; let n = x1 - x0;
    s.out[..10].fill(0.0); grow(&mut s.row, n + 4);
    for y in y0..y1 {
        let i = y * w + x0; for ((r, a), q) in s.row[..n].iter_mut().zip(&b.d[i..i + n]).zip(&m[i..i + n]) { *r = a * q }
        s.out[0] += dot(&s.row[..n], &s.row[..n]);
        if around == 0 { s.out[5] += dot(&s.row[..n], &s.bt[i + w + 1..i + w + 1 + n]) }
        else { for d in 0..9 { let o = i + (d / 3) * w + d % 3; s.out[1 + d] += dot(&s.row[..n], &s.bt[o..o + n]) } }
    }
}

fn solve<const M: usize>(a: &mut [[f64; M]; M], b: &mut [f64; M], n: usize) {
    for i in 0..n {
        let mut p = i; for j in i + 1..n { if a[j][i].abs() > a[p][i].abs() { p = j } }
        a.swap(i, p); b.swap(i, p);
        let d = if a[i][i] == 0.0 { 1e-9 } else { a[i][i] };
        for j in 0..n { if j != i { let f = a[j][i] / d; if f != 0.0 { for k in i..n { a[j][k] -= f * a[i][k] } b[j] -= f * b[i] } } }
    }
    for i in 0..n { b[i] /= if a[i][i] == 0.0 { 1e-9 } else { a[i][i] } }
}

/// Where each pixel sits between the top and the bottom of the letters, for gradients.
#[no_mangle] pub extern "C" fn ramp(reg: usize, top: f64, bot: f64, co: f64, si: f64, gx: f64, gy: f64) {
    let s = st(); let r = &s.reg[reg]; let m = (r.n + 3) & !3; let k = 2.0 / (bot - top).max(1.0);
    s.g.clear(); s.g.extend(r.roi.iter().map(|i| { let (x, y) = ((*i as usize % r.w) as f64, (*i as usize / r.w) as f64); (((-(x + 0.5 - gx) * si + (y + 0.5 - gy) * co) - top) * k - 1.0).clamp(-1.6, 1.6) as f32 })); s.g.resize(m, 0.0);
}

/// Solves the ink colours that explain the picture best, and keeps what is left over in `res[to]`. Returns the squared error.
/// Layers are soft slots, -1 for none. out holds colour k, channel c at [k * 3 + c] and the gradient slope at [9 + c].
#[no_mangle] pub extern "C" fn explain(reg: usize, f0: i32, f1: i32, f2: i32, outline: i32, shadow: i32, grad: u32, to: usize) -> f64 {
    let s = st(); let r = &s.reg[reg]; let m = (r.n + 3) & !3; let lcd = f1 >= 0;
    let mut pick = |k: i32, o: usize| { let d = &s.soft[k as usize].d; let v = &mut s.f[o]; v.clear(); v.extend(r.roi.iter().map(|i| unsafe { *d.get_unchecked(*i as usize) })); v.resize(m, 0.0) };
    pick(f0, 0); if lcd { pick(f1, 1); pick(f2, 2) }
    let mut n = 1; let mut ids = [0usize; 4];
    if outline >= 0 { pick(outline, 3); ids[n] = 3; n += 1 }
    if shadow >= 0 { pick(shadow, 4); ids[n] = 4; n += 1 }
    { let (a, b) = s.f.split_at_mut(3); let f = &a[0]; let (b, c) = b.split_at_mut(1); let (o, h) = (&mut b[0], &mut c[0]);
      if outline >= 0 { for (o, f) in o.iter_mut().zip(f) { *o = (*o - f).max(0.0) } }
      if shadow >= 0 { if outline >= 0 { for ((h, f), o) in h.iter_mut().zip(f).zip(o.iter()) { *h *= (1.0 - f - o).max(0.0) } } else { for (h, f) in h.iter_mut().zip(f) { *h *= (1.0 - f).max(0.0) } } } }
    let p = n + (grad != 0) as usize; if grad != 0 { ids[n] = 5 }
    s.s.resize(m, 0.0); s.t.resize(m, 0.0); s.res[to].resize(m * r.st, 0.0); s.out[..12].fill(0.0);
    let mut a0 = [[0f64; 4]; 4]; let mut e = 0.0;
    for c in 0..r.st {
        if c == 0 || lcd {
            ids[0] = if lcd { c } else { 0 };
            if grad != 0 { let (a, b) = s.f.split_at_mut(5); let v = &mut b[0]; v.clear(); v.extend(a[ids[0]].iter().zip(&s.g).map(|(f, g)| f * g)) }
            s.s[..m].copy_from_slice(&s.f[ids[0]][..m]); for k in &ids[1..n] { for (a, b) in s.s[..m].iter_mut().zip(&s.f[*k]) { *a += b } }
            for a in 0..p { for d in a..p { let v = dot(&s.f[ids[a]], &s.f[ids[d]]) + if a == d { 1e-3 } else { 0.0 }; a0[a][d] = v; a0[d][a] = v } }
        }
        for (((t, i), b), q) in s.t[..m].iter_mut().zip(&r.i[c]).zip(&r.b[c]).zip(&s.s) { *t = i - b * (1.0 - q) }
        let mut x = [0f64; 4]; for k in 0..p { x[k] = dot(&s.f[ids[k]], &s.t[..m]) }
        let mut a = a0; solve(&mut a, &mut x, p);
        for v in &mut x[..n] { *v = v.clamp(0.0, 255.0) }
        if grad != 0 { let l = x[0].min(255.0 - x[0]) + 40.0; x[n] = x[n].clamp(-l, l); s.out[9 + c] = x[n] }
        for k in 0..n { s.out[k * 3 + c] = x[k] }
        let z = &mut s.res[to][c * m..(c + 1) * m]; z.copy_from_slice(&s.t[..m]);
        for k in 0..p { let v = x[k] as f32; for (z, f) in z.iter_mut().zip(&s.f[ids[k]]) { *z -= v * f } }
        e += dot(z, z);
    }
    e
}

#[no_mangle] pub extern "C" fn keep() { let s = st(); s.res.swap(0, 1) }
/// Slope of the error for setting k, from the step just tried.
#[no_mangle] pub extern "C" fn slope(k: usize, d: f64) { let s = st(); let [a, b] = &s.res; let q = (1.0 / d) as f32; let j = &mut s.j[k]; j.clear(); j.extend(b.iter().zip(a).map(|(b, a)| (b - a) * q)) }
/// Normal equations for n settings: out[a * n + b], then the right side.
#[no_mangle] pub extern "C" fn normal(n: usize) { let s = st(); for a in 0..n { for b in a..n { let v = dot(&s.j[a], &s.j[b]); s.out[a * n + b] = v; s.out[b * n + a] = v } s.out[n * n + a] = -dot(&s.j[a], &s.res[0]) } }
