/*
 * Test pictures for the screenshot reader: draws a puzzle in progress the way various apps
 * and sites might show it, and remembers exactly what it drew (squares and every digit).
 * Used by tests.html.
 */
(function (global) {
  'use strict';
  const S = global.NonogramSolver;
  const { UNKNOWN, FILLED, EMPTY } = S;

  // small deterministic random numbers, so the pictures are the same every run
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  /** A partly solved state: some squares filled, some marked empty, the rest open. */
  function partialState(sol, seed, share) {
    const rand = rng(seed);
    return sol.map(row => row.map(v => {
      if (rand() > share) return UNKNOWN;
      return v ? FILLED : (rand() < 0.7 ? EMPTY : UNKNOWN);
    }));
  }

  const STYLES = {
    // plain light app: no lines in the clue area, crosses for empty squares
    classic: { cell: 24, bg: '#ffffff', page: '#ffffff', line: '#999999', bold: '#222222', boldEvery: 5, ink: '#111111', done: '#111111',
      filled: '#111111', inset: 0, mark: 'x', markColour: '#777777', font: '14px Arial', rowGap: 0.45, lattice: false },
    // dark theme, finished lines greyed out
    dark: { cell: 22, bg: '#1b1d21', page: '#1b1d21', line: '#3c4048', bold: '#6b717b', boldEvery: 5, ink: '#e8e8e8', done: '#6e737c',
      filled: '#e8eaed', inset: 1, mark: 'x', markColour: '#8a8f98', font: '600 13px "Segoe UI", sans-serif', rowGap: 0.35, lattice: false },
    // clue numbers in their own squares (grid lines run through the clue area), dots for empty squares
    lattice: { cell: 20, bg: '#ffffff', page: '#f0f0f0', line: '#aaaaaa', bold: '#333333', boldEvery: 5, ink: '#000000', done: '#000000',
      filled: '#22334a', inset: 2, mark: 'dot', markColour: '#555555', font: '11px Verdana', rowGap: 0, lattice: true },
    // small squares and a narrow font
    small: { cell: 15, bg: '#fbfaf5', page: '#fbfaf5', line: '#c8c4b8', bold: '#5a5750', boldEvery: 5, ink: '#202020', done: '#a0a0a0',
      filled: '#2a2a2a', inset: 1, mark: 'x', markColour: '#999999', font: '600 10px Tahoma, sans-serif', rowGap: 0.4, lattice: false },
  };

  /**
   * Draw `sol` (0/1 rows) with `state` in `style`. Returns { canvas, clues, state, digits:[{x0,y0,x1,y1,ch}] }.
   */
  function draw(sol, state, styleName) {
    const st = STYLES[styleName];
    const h = sol.length, w = sol[0].length, cs = st.cell;
    const clues = S.cluesFromSolution(sol.map(r => r.map(v => (v ? FILLED : EMPTY))));
    const maxRow = Math.max(...clues.rows.map(l => Math.max(1, l.length)));
    const maxCol = Math.max(...clues.cols.map(l => Math.max(1, l.length)));
    const fontPx = parseFloat(st.font.match(/(\d+(\.\d+)?)px/)[1]);
    const rowStep = st.lattice ? cs : fontPx * (1.25 + st.rowGap);
    const colStep = st.lattice ? cs : fontPx * 1.2;
    const left = 30 + Math.ceil(st.lattice ? maxRow * cs : maxRow * rowStep + 10);
    const top = 40 + Math.ceil(st.lattice ? maxCol * cs : maxCol * colStep + 8);
    const cv = document.createElement('canvas');
    cv.width = left + w * cs + 40;
    cv.height = top + h * cs + 40;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = st.page; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = st.bg;
    ctx.fillRect(left - (st.lattice ? maxRow * cs : maxRow * rowStep + 10) - 6, top - (st.lattice ? maxCol * cs : maxCol * colStep + 8) - 6,
      cv.width, cv.height);
    // title text above everything, as many sites have
    ctx.fillStyle = st.ink; ctx.font = 'bold 16px Arial'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('Puzzle 4821', 10, 20);

    const digits = [];
    const lineDone = (type, i) => (type === 'row' ? state[i] : state.map(r => r[i])).every((v, k) => (v === FILLED) === !!(type === 'row' ? sol[i][k] : sol[k][i]) && v !== UNKNOWN);
    ctx.font = st.font;
    ctx.textBaseline = 'middle';
    const putNumber = (n, cx, cy, colour) => {
      const s = String(n);
      const total = ctx.measureText(s).width;
      ctx.fillStyle = colour;
      ctx.textAlign = 'left';
      ctx.fillText(s, cx - total / 2, cy);
      let x = cx - total / 2;
      for (const ch of s) {
        const wch = ctx.measureText(ch).width;
        digits.push({ x0: x, x1: x + wch, y0: cy - fontPx * 0.6, y1: cy + fontPx * 0.6, ch });
        x += wch;
      }
    };
    // column clues, bottom aligned
    clues.cols.forEach((cl, c) => {
      const nums = cl.length ? cl : [0];
      const colour = lineDone('col', c) ? st.done : st.ink;
      nums.slice().reverse().forEach((n, k) => putNumber(n, left + c * cs + cs / 2, top - (k + 0.5) * colStep - (st.lattice ? 0 : 4), colour));
    });
    // row clues, right aligned
    clues.rows.forEach((cl, r) => {
      const nums = cl.length ? cl : [0];
      const colour = lineDone('row', r) ? st.done : st.ink;
      let x = left - (st.lattice ? 0 : 8);
      nums.slice().reverse().forEach(n => {
        const wd = st.lattice ? cs : ctx.measureText(String(n)).width;
        putNumber(n, x - wd / 2 - (st.lattice ? 0 : 0), top + r * cs + cs / 2, colour);
        x -= st.lattice ? cs : wd + fontPx * (0.25 + st.rowGap);
      });
    });

    // squares
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const x = left + c * cs, y = top + r * cs, v = state[r][c];
      if (v === FILLED) { ctx.fillStyle = st.filled; ctx.fillRect(x + st.inset, y + st.inset, cs - 2 * st.inset, cs - 2 * st.inset); }
      else if (v === EMPTY) {
        ctx.strokeStyle = st.markColour; ctx.fillStyle = st.markColour; ctx.lineWidth = 1.5;
        if (st.mark === 'x') {
          const m = cs * 0.25;
          ctx.beginPath(); ctx.moveTo(x + m, y + m); ctx.lineTo(x + cs - m, y + cs - m);
          ctx.moveTo(x + cs - m, y + m); ctx.lineTo(x + m, y + cs - m); ctx.stroke();
        } else {
          ctx.beginPath(); ctx.arc(x + cs / 2, y + cs / 2, cs * 0.1, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    // grid lines (through the clue area too in the lattice style)
    const gx0 = st.lattice ? left - maxRow * cs : left, gy0 = st.lattice ? top - maxCol * cs : top;
    const vline = (x, y0, y1, bold) => { ctx.fillStyle = bold ? st.bold : st.line; const t = bold ? 2 : 1; ctx.fillRect(Math.round(x - t / 2), y0, t, y1 - y0); };
    const hline = (y, x0, x1, bold) => { ctx.fillStyle = bold ? st.bold : st.line; const t = bold ? 2 : 1; ctx.fillRect(x0, Math.round(y - t / 2), x1 - x0, t); };
    for (let c = 0; c <= w; c++) vline(left + c * cs, gy0, top + h * cs, c % st.boldEvery === 0 || c === w);
    for (let r = 0; r <= h; r++) hline(top + r * cs, gx0, left + w * cs, r % st.boldEvery === 0 || r === h);
    if (st.lattice) {
      for (let k = 1; k <= maxRow; k++) vline(left - k * cs, top, top + h * cs, false);
      for (let k = 1; k <= maxCol; k++) hline(top - k * cs, left, left + w * cs, false);
    }
    return { canvas: cv, clues, state, digits };
  }

  global.ShotFixtures = { STYLES, draw, partialState };
})(typeof window !== 'undefined' ? window : globalThis);
