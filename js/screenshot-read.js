/*
 * Reading a screenshot of a nonogram in progress: the grid, the squares that are already
 * filled or marked, and the clue numbers. Everything runs in the browser; the picture never
 * leaves the page.
 *
 * Clue numbers are read without a text-recognition library: every digit-shaped mark is cut
 * out, marks with the same shape are put in one group, and each group gets a guessed digit by
 * comparing it with digits drawn in common fonts. The person confirms or corrects one digit
 * per group, which fixes every number that uses it.
 *
 * Works on a "gray image": { w, h, data: Uint8ClampedArray of luminance 0..255 }.
 */
(function (global) {
  'use strict';

  const S = global.NonogramSolver;
  const { UNKNOWN, FILLED, EMPTY } = S;

  // ------------------------------------------------------------------ image helpers
  function grayFromCanvas(cv) {
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const w = cv.width, h = cv.height;
    const d = ctx.getImageData(0, 0, w, h).data;
    const data = new Uint8ClampedArray(w * h);
    for (let i = 0; i < w * h; i++) data[i] = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
    return { w, h, data };
  }

  /** Draw an <img> (on white, so transparency counts as background) and return its gray image. */
  function grayFromImage(img, maxSide) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const k = Math.min(1, (maxSide || 3200) / Math.max(iw, ih));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(iw * k));
    cv.height = Math.max(1, Math.round(ih * k));
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    return grayFromCanvas(cv);
  }

  /** Median luminance of a rectangle (sampled every `step` pixels). */
  function medianLum(g, x0, y0, x1, y1, step) {
    step = step || 1;
    const hist = new Uint32Array(256);
    let n = 0;
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(g.w, Math.ceil(x1)); y1 = Math.min(g.h, Math.ceil(y1));
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) { hist[g.data[y * g.w + x]]++; n++; }
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc * 2 >= n) return v; }
    return 255;
  }

  const median = arr => { const s = arr.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  const upperQuartile = arr => { const s = arr.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length * 0.75)] : 0; };

  // ------------------------------------------------------------------ grid lines
  /**
   * How much each row (alongX) or column of pixels looks like a long thin line. A pixel is
   * "line-like" when it is darker (or lighter) than the pixels 2-3 steps away on both sides, so
   * edges of filled areas don't count, in light and dark themes alike. The score is the longest
   * stretch of line-like pixels (small breaks allowed), so the short strokes of digits such as
   * "1" or "7" don't look like grid lines.
   */
  function lineProfile(g, alongX) {
    const { w, h, data } = g;
    const n = alongX ? h : w, m = alongX ? w : h;
    const off = alongX ? w : 1;
    const prof = new Float32Array(n);
    for (let p = 3; p < n - 3; p++) {
      let longest = 0, run = 0, gap = 0;
      for (let q = 0; q < m; q++) {
        const i = alongX ? p * w + q : q * w + p;
        const v = data[i];
        // next to a filled square a grid line is an edge rather than a thin line: count that too
        let lineLike = Math.abs(v - data[i - off]) > 15 || Math.abs(v - data[i + off]) > 15;
        for (let k = 2; k <= 3 && !lineLike; k++) {
          const a = v - data[i - k * off], b = v - data[i + k * off];
          if ((a > 12 && b > 12) || (a < -12 && b < -12)) lineLike = true;
        }
        if (lineLike) { run += gap + 1; gap = 0; if (run > longest) longest = run; }
        else if (run && ++gap > 3) { run = 0; gap = 0; }
      }
      prof[p] = longest;
    }
    return prof;
  }

  function findPeaks(prof, minGap) {
    let max = 0;
    for (const v of prof) if (v > max) max = v;
    if (!max) return [];
    const thr = max * 0.18;
    const cand = [];
    for (let i = 1; i < prof.length - 1; i++) {
      if (prof[i] >= thr && prof[i] >= prof[i - 1] && prof[i] >= prof[i + 1]) cand.push(i);
    }
    cand.sort((a, b) => prof[b] - prof[a]);
    const taken = [];
    for (const i of cand) if (!taken.some(j => Math.abs(j - i) < minGap)) taken.push(i);
    return taken.sort((a, b) => a - b).map(i => {
      const a = prof[i - 1], b = prof[i], c = prof[i + 1], den = a + b + c;
      return { pos: den ? ((i - 1) * a + i * b + (i + 1) * c) / den : i, v: b };
    });
  }

  /**
   * The longest run of evenly spaced peaks: the grid lines. A line hidden between two filled
   * squares may be missing; up to two missing lines in a row are filled in when the next one
   * is clearly there.
   */
  function bestChain(peaks, len) {
    let best = null;
    for (let i = 0; i < peaks.length; i++) {
      for (let j = i + 1; j < Math.min(peaks.length, i + 6); j++) {
        const d0 = peaks[j].pos - peaks[i].pos;
        if (d0 < 6 || d0 > len / 3) continue;
        const chain = [peaks[i], peaks[j]];
        let d = d0, k = j;
        for (;;) {
          const last = chain[chain.length - 1].pos;
          let found = -1, skip = 0;
          for (let s = 1; s <= 2 && found < 0; s++) {
            const expect = last + d * s, tol = Math.max(1.6, d * 0.08);
            let bestErr = tol;
            for (let t = k + 1; t < peaks.length && peaks[t].pos <= expect + tol; t++) {
              const err = Math.abs(peaks[t].pos - expect);
              if (err <= bestErr) { bestErr = err; found = t; }
            }
            // after a gap, only trust a strong line
            if (found >= 0 && s > 1) {
              const typical = median(chain.map(p => p.v));
              if (peaks[found].v < typical * 0.5) found = -1;
            }
            skip = s;
          }
          if (found < 0) break;
          for (let s = 1; s < skip; s++) chain.push({ pos: last + (peaks[found].pos - last) * s / skip, v: 0, virtual: true });
          chain.push(peaks[found]);
          k = found;
          d = (chain[chain.length - 1].pos - chain[0].pos) / (chain.length - 1);
        }
        // filled-in lines count against a chain, so a chain at half the real spacing
        // (every other line invented) never beats the real one
        const virtual = chain.filter(p => p.virtual).length;
        const score = chain.length - 2 * virtual;
        const strength = chain.reduce((s, p) => s + p.v, 0);
        if (!best || score > best.score || (score === best.score && strength > best.strength)) {
          best = chain;
          best.score = score;
          best.strength = strength;
        }
      }
    }
    if (!best) return null;
    // drop weak lines at the ends (stray strokes that happen to be one square away)
    const typical = median(best.filter(p => !p.virtual).map(p => p.v));
    while (best.length > 2 && (best[0].virtual || best[0].v < typical * 0.35)) best.shift();
    while (best.length > 2 && (best[best.length - 1].virtual || best[best.length - 1].v < typical * 0.35)) best.pop();
    return best.map(p => p.pos);
  }

  // ------------------------------------------------------------------ squares
  /** Inner part of a square, away from the grid lines. */
  function inner(x0, y0, x1, y1) {
    const ins = Math.max(2, Math.round(Math.min(x1 - x0, y1 - y0) * 0.16));
    return [Math.round(x0 + ins), Math.round(y0 + ins), Math.round(x1 - ins), Math.round(y1 - ins)];
  }

  /** Mean luminance of each square's middle. */
  function centreLum(g, xs, ys) {
    const out = [];
    for (let r = 0; r < ys.length - 1; r++) {
      const row = [];
      for (let c = 0; c < xs.length - 1; c++) {
        const cx = (xs[c] + xs[c + 1]) / 2, cy = (ys[r] + ys[r + 1]) / 2;
        const rad = Math.max(1, Math.min(xs[c + 1] - xs[c], ys[r + 1] - ys[r]) * 0.2);
        let s = 0, n = 0;
        for (let y = Math.round(cy - rad); y <= Math.round(cy + rad); y++) {
          for (let x = Math.round(cx - rad); x <= Math.round(cx + rad); x++) { s += g.data[y * g.w + x]; n++; }
        }
        row.push(s / n);
      }
      out.push(row);
    }
    return out;
  }

  /** The colour of an empty square: of the two main colours in the squares, the one nearer the page. */
  function emptyColour(g, lums) {
    const vals = lums.flat();
    let a = Math.min(...vals), b = Math.max(...vals);
    for (let it = 0; it < 12; it++) {
      const A = [], B = [];
      for (const v of vals) (Math.abs(v - a) <= Math.abs(v - b) ? A : B).push(v);
      if (A.length) a = A.reduce((s, v) => s + v, 0) / A.length;
      if (B.length) b = B.reduce((s, v) => s + v, 0) / B.length;
    }
    if (Math.abs(a - b) < 50) return median(vals);
    const page = medianLum(g, 0, 0, g.w, g.h, 4);
    return Math.abs(a - page) <= Math.abs(b - page) ? a : b;
  }

  /**
   * What a square shows: 'filled', 'x' (a cross), 'dot' (a small mark, also meaning empty),
   * 'glyph' (something digit-like: this is a clue square, not part of the board) or 'blank'.
   */
  function classifySquare(g, x0, y0, x1, y1, bg) {
    let [ix0, iy0, ix1, iy1] = inner(x0, y0, x1, y1);
    const ink = (x, y) => Math.abs(g.data[y * g.w + x] - bg) > 60;
    // if the grid was found a pixel or two off, a (thick) grid line can reach into the square:
    // shave off edge rows and columns that are nearly all ink
    const rowInk = y => { let s = 0; for (let x = ix0; x < ix1; x++) s += ink(x, y); return s / Math.max(1, ix1 - ix0); };
    const colInk = x => { let s = 0; for (let y = iy0; y < iy1; y++) s += ink(x, y); return s / Math.max(1, iy1 - iy0); };
    for (let k = 0; k < 3; k++) {
      if (rowInk(iy0) > 0.8 && rowInk(iy1 - 1) < 0.8) iy0++;
      if (rowInk(iy1 - 1) > 0.8 && rowInk(iy0) < 0.8) iy1--;
      if (colInk(ix0) > 0.8 && colInk(ix1 - 1) < 0.8) ix0++;
      if (colInk(ix1 - 1) > 0.8 && colInk(ix0) < 0.8) ix1--;
    }
    const W = ix1 - ix0, Hh = iy1 - iy0;
    if (W < 2 || Hh < 2) return 'blank';
    let n = 0, bx0 = Infinity, by0 = Infinity, bx1 = -1, by1 = -1;
    for (let y = iy0; y < iy1; y++) for (let x = ix0; x < ix1; x++) {
      if (ink(x, y)) { n++; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
    }
    const f = n / (W * Hh);
    if (f > 0.5) return 'filled';
    if (f < 0.012) return 'blank';
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
    // a cross, measured on its own outline (so a grid found a pixel off doesn't matter):
    // roughly square, ink along the outer parts of both diagonals, and nearly all ink on them
    if (bw >= W * 0.4 && bh >= Hh * 0.4 && bw / bh > 0.6 && bw / bh < 1.6) {
      const diag = dir => {
        let hit = 0, tot = 0;
        for (let t = 0.05; t <= 0.95; t += 0.05) {
          if (t > 0.3 && t < 0.7) continue; // a dot or a digit can touch the middle of both
          const x = Math.round(bx0 + t * (bw - 1)), y = Math.round(dir > 0 ? by0 + t * (bh - 1) : by1 - t * (bh - 1));
          let any = false;
          for (let dy = -1; dy <= 1 && !any; dy++) for (let dx = -1; dx <= 1 && !any; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx >= bx0 && xx <= bx1 && yy >= by0 && yy <= by1 && ink(xx, yy)) any = true;
          }
          tot++; if (any) hit++;
        }
        return hit / tot;
      };
      let onDiag = 0;
      for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
        if (!ink(x, y)) continue;
        const u = (x - bx0) / Math.max(1, bw - 1), v = (y - by0) / Math.max(1, bh - 1);
        if (Math.min(Math.abs(u - v), Math.abs(u + v - 1)) < 0.2) onDiag++;
      }
      if (onDiag >= n * 0.85 && diag(1) >= 0.7 && diag(-1) >= 0.7) return 'x';
    }
    const mx = (bx0 + bx1) / 2 - (ix0 + ix1) / 2, my = (by0 + by1) / 2 - (iy0 + iy1) / 2;
    if (bw < W * 0.45 && bh < Hh * 0.45 && Math.abs(mx) < W * 0.2 && Math.abs(my) < Hh * 0.2) return 'dot';
    if (bh >= Hh * 0.35 && bw < W * 0.95) return 'glyph';
    return 'blank';
  }

  // ------------------------------------------------------------------ clue marks
  /** Connected groups of ink pixels in a rectangle. */
  function components(g, x0, y0, x1, y1, bg, thr) {
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(g.w, Math.ceil(x1)); y1 = Math.min(g.h, Math.ceil(y1));
    const W = x1 - x0, H = y1 - y0;
    if (W <= 0 || H <= 0) return [];
    const mask = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (Math.abs(g.data[(y + y0) * g.w + x + x0] - bg) > thr) mask[y * W + x] = 1;
    }
    const out = [];
    const stack = [];
    for (let start = 0; start < W * H; start++) {
      if (mask[start] !== 1) continue;
      mask[start] = 2;
      stack.push(start);
      let area = 0, cx0 = Infinity, cy0 = Infinity, cx1 = -1, cy1 = -1;
      while (stack.length) {
        const i = stack.pop();
        const x = i % W, y = (i - x) / W;
        area++;
        if (x < cx0) cx0 = x; if (x > cx1) cx1 = x; if (y < cy0) cy0 = y; if (y > cy1) cy1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const j = yy * W + xx;
          if (mask[j] === 1) { mask[j] = 2; stack.push(j); }
        }
      }
      out.push({ x0: cx0 + x0, y0: cy0 + y0, x1: cx1 + x0 + 1, y1: cy1 + y0 + 1, area });
    }
    return out;
  }

  const FEAT = 16;
  /** A glyph's shape: its ink scaled into a 16 x 16 box (keeping its proportions), plus its aspect. */
  function glyphFeature(g, b, bg) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    let maxd = 1;
    for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) {
      const d = Math.abs(g.data[y * g.w + x] - bg);
      if (d > maxd) maxd = d;
    }
    const scale = FEAT / Math.max(w, h);
    const tw = w * scale, th = h * scale;
    const ox = (FEAT - tw) / 2, oy = (FEAT - th) / 2;
    const vec = new Float32Array(FEAT * FEAT);
    for (let ty = 0; ty < FEAT; ty++) for (let tx = 0; tx < FEAT; tx++) {
      let s = 0, n = 0;
      for (let sy = 0.25; sy < 1; sy += 0.5) for (let sx = 0.25; sx < 1; sx += 0.5) {
        const fx = (tx + sx - ox) / scale, fy = (ty + sy - oy) / scale;
        n++;
        if (fx < 0 || fy < 0 || fx >= w || fy >= h) continue;
        const d = Math.abs(g.data[(b.y0 + Math.floor(fy)) * g.w + b.x0 + Math.floor(fx)] - bg);
        s += Math.min(1, d / maxd);
      }
      vec[ty * FEAT + tx] = s / n;
    }
    // a light blur, so the same digit drawn half a pixel further along still matches
    const bl = new Float32Array(FEAT * FEAT);
    for (let y = 0; y < FEAT; y++) for (let x = 0; x < FEAT; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= FEAT || yy >= FEAT) continue;
        const wgt = dx || dy ? 1 : 2;
        s += vec[yy * FEAT + xx] * wgt; n += wgt;
      }
      bl[y * FEAT + x] = s / n;
    }
    return { vec: bl, aspect: w / h, holes: countHoles(g, b, bg, maxd) };
  }

  /** Enclosed gaps in a glyph: 8 has two, 0 4 6 9 one, the rest none. Tells 3 from 8 and 0 from 8. */
  function countHoles(g, b, bg, maxd) {
    const W = b.x1 - b.x0 + 2, H = b.y1 - b.y0 + 2;
    const ink = new Uint8Array(W * H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      ink[y * W + x] = Math.abs(g.data[(b.y0 + y - 1) * g.w + b.x0 + x - 1] - bg) > maxd * 0.4 ? 1 : 0;
    }
    const seen = new Uint8Array(W * H);
    const fill = start => {
      const st = [start]; seen[start] = 1; let n = 0;
      while (st.length) {
        const i = st.pop(); n++;
        const x = i % W, y = (i - x) / W;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) return;
          const j = yy * W + xx;
          if (!seen[j] && !ink[j]) { seen[j] = 1; st.push(j); }
        });
      }
      return n;
    };
    fill(0);
    let holes = 0;
    for (let i = 0; i < W * H; i++) if (!seen[i] && !ink[i] && fill(i) >= 1) holes++;
    return holes;
  }

  function featDist(a, b) {
    let s = 0;
    for (let i = 0; i < a.vec.length; i++) s += Math.abs(a.vec[i] - b.vec[i]);
    return s / a.vec.length + 0.25 * Math.abs(Math.log(a.aspect / b.aspect)) + 0.06 * Math.abs(a.holes - b.holes);
  }

  // digits drawn in common fonts, to guess what each group of marks is
  let templates = null;
  function digitTemplates() {
    if (templates) return templates;
    templates = [];
    if (typeof document === 'undefined') return templates;
    const fonts = ['Arial', 'Helvetica', '"Segoe UI"', 'Roboto', 'Verdana', 'Tahoma', 'Georgia', '"Times New Roman"',
      '"Courier New"', 'system-ui', 'sans-serif', 'serif', 'monospace'];
    const cv = document.createElement('canvas');
    cv.width = 80; cv.height = 80;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    for (const font of fonts) for (const weight of ['400', '700']) for (let dgt = 0; dgt <= 9; dgt++) {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 80, 80);
      ctx.fillStyle = '#000';
      ctx.font = `${weight} 48px ${font}`;
      ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillText(String(dgt), 40, 42);
      const g = grayFromCanvas(cv);
      const comps = components(g, 0, 0, 80, 80, 255, 90).filter(c => c.area > 8);
      if (!comps.length) continue;
      const b = comps.reduce((u, c) => ({ x0: Math.min(u.x0, c.x0), y0: Math.min(u.y0, c.y0), x1: Math.max(u.x1, c.x1), y1: Math.max(u.y1, c.y1) }),
        { x0: Infinity, y0: Infinity, x1: -1, y1: -1 });
      templates.push({ digit: String(dgt), f: glyphFeature(g, b, 255) });
    }
    return templates;
  }

  function guessDigit(f) {
    let best = null;
    for (const t of digitTemplates()) {
      const d = featDist(f, t.f);
      if (!best || d < best.d) best = { digit: t.digit, d };
    }
    return best ? best.digit : '';
  }

  /** Marks that make up one glyph, e.g. pieces of a broken-up digit, are merged when they overlap. */
  function mergeOverlapping(list) {
    const out = list.slice();
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < out.length && !changed; i++) for (let j = i + 1; j < out.length && !changed; j++) {
        const a = out[i], b = out[j];
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        if (ox > Math.min(a.x1 - a.x0, b.x1 - b.x0) * 0.6 && oy > -2) {
          out[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), area: a.area + b.area };
          out.splice(j, 1);
          changed = true;
        }
      }
    }
    return out;
  }

  /**
   * Digits of a number that touch (small fonts, smoothing) come out as one wide mark: split it at
   * its thinnest columns until each piece is about one digit wide.
   */
  function splitWide(g, c, H, digitW) {
    const w = c.x1 - c.x0;
    const ink = [];
    for (let x = c.x0; x < c.x1; x++) {
      let s = 0;
      for (let y = c.y0; y < c.y1; y++) s += Math.abs(g.data[y * g.w + x] - c.bg);
      ink.push(s);
    }
    let parts;
    if (w > Math.max(H * 0.85, digitW * 1.35)) parts = Math.max(2, Math.round(w / Math.max(digitW, H * 0.45)));
    else {
      // two touching "1"s: two tall strokes with a deep dip between them, and no enclosed gap
      // (a "0" also dips in the middle, but encloses a gap)
      const max = Math.max(...ink);
      const strong = ink.map(v => v > max * 0.7);
      const first = strong.indexOf(true), last = strong.lastIndexOf(true);
      const dip = first >= 0 && last - first >= 2 ? Math.min(...ink.slice(first + 1, last)) : max;
      if (w < digitW * 0.5 || dip > max * 0.35) return [c];
      let maxd = 1;
      for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) maxd = Math.max(maxd, Math.abs(g.data[y * g.w + x] - c.bg));
      if (countHoles(g, c, c.bg, maxd) > 0) return [c];
      parts = 2;
    }
    const cuts = [];
    for (let k = 1; k < parts; k++) {
      const target = Math.round(w * k / parts), span = Math.max(1, Math.round(w / parts / 3));
      let best = target;
      for (let x = Math.max(1, target - span); x <= Math.min(w - 2, target + span); x++) if (ink[x] < ink[best]) best = x;
      cuts.push(best);
    }
    const out = [];
    let from = 0;
    cuts.concat([w]).forEach(to => {
      // tighten each piece to its own ink
      let a = from, b = to;
      while (a < b - 1 && ink[a] < 20) a++;
      while (b > a + 1 && ink[b - 1] < 20) b--;
      out.push(Object.assign({}, c, { x0: c.x0 + a, x1: c.x0 + b }));
      from = to;
    });
    return out;
  }

  /** Split a run of glyphs (left to right) into numbers: digits of one number sit closer together. */
  function splitNumbers(glyphs, H) {
    const nums = [];
    let cur = [];
    glyphs.forEach((gl, k) => {
      if (k) {
        const prev = glyphs[k - 1];
        const dist = (gl.x0 + gl.x1) / 2 - (prev.x0 + prev.x1) / 2;
        if (dist > H * 1.02) { nums.push(cur); cur = []; }
      }
      cur.push(gl);
    });
    if (cur.length) nums.push(cur);
    return nums;
  }

  // ------------------------------------------------------------------ main
  /**
   * Read a screenshot. Returns
   *   { ok, error?, rows, cols, xs, ys, cells, glyphs:[{x0,y0,x1,y1,cluster}], clusters:[{count, guess, glyph}],
   *     rowNumbers, colNumbers }
   * rowNumbers[r] / colNumbers[c]: the line's numbers in order, each a list of glyph indexes (its digits).
   */
  function read(g, opts) {
    opts = opts || {};
    const clusterThr = opts.clusterThr || 0.08;
    const hp = findPeaks(lineProfile(g, true), 3);
    const vp = findPeaks(lineProfile(g, false), 3);
    let ys = bestChain(hp, g.h), xs = bestChain(vp, g.w);
    if (!ys || !xs || ys.length < 4 || xs.length < 4) {
      return { ok: false, error: 'No puzzle grid found. Use a screenshot where the grid lines are visible.' };
    }

    // what each square of the lattice shows
    let lums = centreLum(g, xs, ys);
    let bg = emptyColour(g, lums);
    const kinds = () => ys.slice(0, -1).map((_, r) => xs.slice(0, -1).map((__, c) => classifySquare(g, xs[c], ys[r], xs[c + 1], ys[r + 1], bg)));
    let k = kinds();

    // the lattice may include squares that hold clue numbers (top rows, left columns): cut them off
    let top = -1;
    for (let r = 0; r < k.length; r++) {
      const row = k[r];
      if (row.some(v => v === 'filled' || v === 'x' || v === 'dot')) break;
      if (row.some(v => v === 'glyph')) top = r;
    }
    let left = -1;
    for (let c = 0; c < k[0].length; c++) {
      const col = k.map(row => row[c]);
      if (col.some(v => v === 'filled' || v === 'x' || v === 'dot')) break;
      if (col.some(v => v === 'glyph')) left = c;
    }
    if (top >= 0 || left >= 0) {
      ys = ys.slice(top + 1); xs = xs.slice(left + 1);
      if (ys.length < 4 || xs.length < 4) return { ok: false, error: 'The grid is too small to be a puzzle.' };
      lums = centreLum(g, xs, ys);
      bg = emptyColour(g, lums);
      k = kinds();
    }
    const rows = ys.length - 1, cols = xs.length - 1;
    const cellW = (xs[cols] - xs[0]) / cols, cellH = (ys[rows] - ys[0]) / rows;
    const cells = k.map(row => row.map(v => (v === 'filled' ? FILLED : v === 'x' || v === 'dot' ? EMPTY : UNKNOWN)));

    // ---- clue marks: above the grid (columns) and to its left (rows)
    const pad = 2;
    const colArea = [xs[0], 0, xs[cols], ys[0] - pad];
    const rowArea = [0, ys[0], xs[0] - pad, ys[rows]];
    const areaBg = a => medianLum(g, a[0], a[1], a[2], a[3], 2);
    const colBg = areaBg(colArea), rowBg = areaBg(rowArea);
    const thr = 45;
    const okSize = c => c.area >= 3 && (c.y1 - c.y0) <= cellH * 1.3 && (c.x1 - c.x0) <= cellW * 1.2 && (c.y1 - c.y0) >= 3;
    let colComps = mergeOverlapping(components(g, ...colArea, colBg, thr).filter(okSize)).map(c => Object.assign(c, { bg: colBg }));
    let rowComps = mergeOverlapping(components(g, ...rowArea, rowBg, thr).filter(okSize)).map(c => Object.assign(c, { bg: rowBg }));
    const heights = colComps.concat(rowComps).map(c => c.y1 - c.y0).filter(hh => hh >= cellH * 0.25);
    if (!heights.length) return { ok: false, error: 'Found the grid but no clue numbers next to it.' };
    const H = median(heights);
    const digitLike = c => (c.y1 - c.y0) >= H * 0.6 && (c.y1 - c.y0) <= H * 1.35;
    // typical width of one digit, from marks narrow enough to be single digits
    const digitW = upperQuartile(colComps.concat(rowComps).filter(digitLike).map(c => c.x1 - c.x0).filter(wd => wd <= H * 0.9)) || H * 0.6;
    colComps = colComps.filter(digitLike).flatMap(c => splitWide(g, c, H, digitW));
    rowComps = rowComps.filter(digitLike).flatMap(c => splitWide(g, c, H, digitW));

    const glyphs = [];
    const addGlyph = c => { glyphs.push(c); return glyphs.length - 1; };

    // columns: numbers stacked upwards from the grid
    const colNumbers = [];
    for (let c = 0; c < cols; c++) {
      const mine = colComps.filter(o => { const cx = (o.x0 + o.x1) / 2; return cx >= xs[c] && cx < xs[c + 1]; });
      // text lines, bottom first
      mine.sort((a, b) => b.y1 - a.y1);
      const lines = [];
      for (const o of mine) {
        const line = lines.find(l => Math.min(l.y1, o.y1) - Math.max(l.y0, o.y0) > H * 0.4);
        if (line) { line.items.push(o); line.y0 = Math.min(line.y0, o.y0); line.y1 = Math.max(line.y1, o.y1); }
        else lines.push({ y0: o.y0, y1: o.y1, items: [o] });
      }
      lines.sort((a, b) => b.y1 - a.y1);
      const kept = [];
      let edge = ys[0];
      for (const l of lines) {
        const gap = edge - l.y1;
        if (gap > Math.max(1.6 * H, cellH * (kept.length ? 0.9 : 1.6))) break;
        kept.push(l);
        edge = l.y0;
      }
      kept.reverse();
      const nums = [];
      for (const l of kept) {
        l.items.sort((a, b) => a.x0 - b.x0);
        splitNumbers(l.items, H).forEach(n => nums.push(n.map(addGlyph)));
      }
      colNumbers.push(nums);
    }

    // rows: numbers running leftwards from the grid
    const rowNumbers = [];
    for (let r = 0; r < rows; r++) {
      const mine = rowComps.filter(o => { const cy = (o.y0 + o.y1) / 2; return cy >= ys[r] && cy < ys[r + 1]; });
      mine.sort((a, b) => b.x1 - a.x1);
      const kept = [];
      let edge = xs[0];
      for (const o of mine) {
        const gap = edge - o.x1;
        if (gap > Math.max(2.5 * H, cellW * (kept.length ? 1.2 : 2.5))) break;
        kept.push(o);
        edge = o.x0;
      }
      kept.reverse();
      rowNumbers.push(splitNumbers(kept, H).map(n => n.map(addGlyph)));
    }

    // ---- group glyphs by shape
    const feats = glyphs.map(gl => glyphFeature(g, gl, gl.bg));
    const clusters = [];
    feats.forEach((f, i) => {
      let best = null;
      clusters.forEach((cl, ci) => {
        const d = featDist(f, cl.mean);
        if (d < clusterThr && (!best || d < best.d)) best = { ci, d };
      });
      if (best) {
        const cl = clusters[best.ci];
        cl.members.push(i);
        const n = cl.members.length;
        for (let t = 0; t < cl.mean.vec.length; t++) cl.mean.vec[t] += (f.vec[t] - cl.mean.vec[t]) / n;
        cl.mean.aspect += (f.aspect - cl.mean.aspect) / n;
        glyphs[i].cluster = best.ci;
      } else {
        clusters.push({ members: [i], mean: { vec: Float32Array.from(f.vec), aspect: f.aspect, holes: f.holes } });
        glyphs[i].cluster = clusters.length - 1;
      }
    });
    const outClusters = clusters.map(cl => ({ count: cl.members.length, glyph: cl.members[0], guess: guessDigit(cl.mean) }));

    return {
      ok: true, rows, cols, xs, ys, cellW, cellH, digitHeight: H, cells,
      glyphs: glyphs.map(({ x0, y0, x1, y1, cluster }) => ({ x0, y0, x1, y1, cluster })),
      clusters: outClusters, rowNumbers, colNumbers,
    };
  }

  /**
   * Turn the read numbers into clues, given a digit for each glyph group (labels[clusterIndex]).
   * A number that can't fit in its line is read as separate one-digit numbers. Unknown digits give null.
   */
  function cluesFrom(res, labels) {
    // a label is a digit, several digits (marks that touch), "-" (not a digit: ignore) or empty (unknown)
    const conv = (lists, len) => lists.map(nums => {
      const out = [];
      for (const n of nums) {
        const parts = n.map(gi => String(labels[res.glyphs[gi].cluster] == null ? '' : labels[res.glyphs[gi].cluster]).trim())
          .filter(d => d !== '-');
        if (!parts.length) continue;
        if (parts.some(d => !/^[0-9]+$/.test(d))) { out.push(null); continue; }
        const digits = parts.join('').split('');
        const v = +digits.join('');
        if (v > len && digits.length > 1) digits.forEach(d => out.push(+d));
        else out.push(v);
      }
      // "0" stands for an empty line
      return out.length === 1 && out[0] === 0 ? [] : out.filter(v => v !== 0);
    });
    return { rows: conv(res.rowNumbers, res.cols), cols: conv(res.colNumbers, res.rows) };
  }

  global.NonogramShot = { grayFromImage, grayFromCanvas, read, cluesFrom, classifySquare, digitTemplates, _debug: { lineProfile, findPeaks, bestChain } };
})(typeof window !== 'undefined' ? window : globalThis);
