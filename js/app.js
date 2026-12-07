/*
 * Nonograms: game controller (library, play, hints, editor, settings).
 */
(function () {
  'use strict';

  const S = window.NonogramSolver;
  const H = window.NonogramHints;
  const { UNKNOWN, FILLED, EMPTY } = S;
  const $ = id => document.getElementById(id);

  // ===========================================================================
  // Storage (all access guarded: private windows may block it)
  // ===========================================================================
  const KEY = { settings: 'nono.v1.settings', progress: 'nono.v1.progress', custom: 'nono.v1.custom' };
  function load(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (_) { return fallback; }
  }
  let storeWarned = false;
  function store(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) {
      // usually a full browser storage (big puzzles take more room); say so once
      if (!storeWarned) { storeWarned = true; setTimeout(() => toast('Could not save: the browser’s storage for this page is full or blocked.'), 0); }
      return false;
    }
  }

  // Largest puzzle side, in squares
  const MAX_SIZE = 100;

  const settings = Object.assign({ mistakes: 'idle', mistakeDelay: 10, crosshair: true, greyClues: true }, load(KEY.settings, {}));
  let progress = load(KEY.progress, {});
  let customPuzzles = load(KEY.custom, []);

  // ===========================================================================
  // Puzzle registry
  // ===========================================================================
  const evalCache = new Map();
  function prepareCustom(p) {
    // older saves may still have empty edge rows/columns: drop them like on save
    // (a puzzle read from a screenshot keeps its exact size, so its squares stay where they were)
    const rows = p.imported ? p.rows : window.NonogramPuzzles.trimRows(p.rows);
    const solution = window.NonogramPuzzles.toMatrix(rows);
    return { ...p, rows, width: rows[0].length, height: rows.length, solution, builtIn: false };
  }
  function allPuzzles() {
    return window.NonogramPuzzles.PUZZLES.concat(customPuzzles.map(prepareCustom));
  }
  function findPuzzle(id) { return allPuzzles().find(p => p.id === id); }
  function puzzleInfo(p) {
    // your own puzzles store their difficulty when saved (big ones take a moment to rate)
    if (!p.builtIn && p.difficulty) return { difficulty: p.difficulty };
    const key = p.id + ':' + p.rows.join('');
    if (!evalCache.has(key)) evalCache.set(key, S.evaluatePuzzle(p.solution));
    return evalCache.get(key);
  }
  function displayName(p, index) {
    if (!p.builtIn) return p.name || 'My puzzle';
    const solved = progress[p.id] && progress[p.id].solved;
    return solved ? p.name : `Puzzle ${index + 1}`;
  }

  const encodeGrid = g => g.map(r => r.join('')).join('');
  const decodeGrid = (s, h, w) => Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => +s[r * w + c] || 0));

  // ===========================================================================
  // Navigation
  // ===========================================================================
  let currentView = 'library';
  function show(view) {
    currentView = view;
    ['library', 'game', 'editor', 'shot'].forEach(v => { $('view-' + v).hidden = v !== view; });
    document.querySelectorAll('.topbar nav [data-nav]').forEach(b => b.classList.toggle('active', b.dataset.nav === view));
    if (view === 'library') renderLibrary();
    if (view === 'editor') edBoard.fit();
    if (view === 'game') board.fit();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.nav === 'library') { saveGame(); show('library'); }
    else if (b.dataset.nav === 'editor') openEditor(null);
  }));

  // ===========================================================================
  // Toast & confirm
  // ===========================================================================
  let toastTimer = null;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  function confirmBox(text, okLabel) {
    return new Promise(resolve => {
      const dlg = $('dlg-confirm');
      $('confirm-text').textContent = text;
      $('confirm-ok').textContent = okLabel || 'OK';
      dlg.returnValue = '';
      dlg.onclose = () => resolve(dlg.returnValue === 'ok');
      dlg.showModal();
    });
  }

  // ===========================================================================
  // Thumbnails
  // ===========================================================================
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function drawPicture(canvas, p, grid, mode) {
    const k = Math.max(2, Math.floor(160 / Math.max(p.width, p.height)));
    canvas.width = p.width * k; canvas.height = p.height * k;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = cssVar('--cross'); ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = cssVar('--filled');
    for (let r = 0; r < p.height; r++) for (let c = 0; c < p.width; c++) {
      const on = mode === 'solution' ? p.solution[r][c] : grid && grid[r][c] === FILLED;
      if (on) ctx.fillRect(c * k, r * k, k, k);
    }
  }

  // ===========================================================================
  // Library
  // ===========================================================================
  function fmtTime(sec) {
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
  }

  function renderLibrary() {
    const root = $('library');
    root.innerHTML = '';
    const builtIns = window.NonogramPuzzles.PUZZLES;
    const groups = new Map();
    builtIns.forEach((p, i) => {
      const key = p.group || `${p.width} × ${p.height}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ p, i });
    });
    for (const [key, list] of groups) {
      const solvedCount = list.filter(({ p }) => progress[p.id] && progress[p.id].solved).length;
      root.appendChild(groupEl(`${key}`, `${solvedCount} of ${list.length} solved`, list));
    }
    const custom = customPuzzles.map(prepareCustom);
    const g = groupEl('Your puzzles', custom.length ? '' : '', custom.map((p, i) => ({ p, i })), true);
    if (!custom.length) {
      const note = document.createElement('p');
      note.className = 'empty-note';
      note.innerHTML = 'You haven’t made any puzzles yet. ';
      const b = document.createElement('button');
      b.className = 'small'; b.textContent = 'Create one';
      b.onclick = () => openEditor(null);
      note.appendChild(b);
      g.appendChild(note);
    }
    root.appendChild(g);
  }

  function groupEl(title, sub, list, custom) {
    const sec = document.createElement('section');
    sec.className = 'lib-group';
    sec.innerHTML = `<h2>${title} <span class="muted small-text">${sub}</span></h2>`;
    const grid = document.createElement('div');
    grid.className = 'lib-grid';
    list.forEach(({ p, i }) => grid.appendChild(cardEl(p, i, custom)));
    sec.appendChild(grid);
    return sec;
  }

  function cardEl(p, index, custom) {
    const pr = progress[p.id];
    const info = puzzleInfo(p);
    const card = document.createElement('div');
    card.className = 'card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    const canvas = document.createElement('canvas');
    if (pr && pr.solved) drawPicture(canvas, p, null, 'solution');
    else drawPicture(canvas, p, pr ? decodeGrid(pr.g, p.height, p.width) : null, 'progress');
    card.appendChild(canvas);
    const title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = displayName(p, index);
    card.appendChild(title);
    const meta = document.createElement('div');
    meta.className = 'card-meta';
    const diff = document.createElement('span');
    diff.className = 'diff-' + info.difficulty.split(' ')[0];
    diff.textContent = `${p.width}×${p.height} · ${info.difficulty}`;
    meta.appendChild(diff);
    const badge = document.createElement('span');
    if (pr && pr.solved) { badge.className = 'badge solved'; badge.textContent = '✓ ' + fmtTime(pr.t); }
    else if (pr && /[12]/.test(pr.g)) { badge.className = 'badge progress'; badge.textContent = 'In progress'; }
    if (badge.textContent) meta.appendChild(badge);
    card.appendChild(meta);
    const open = () => startGame(p.id);
    card.addEventListener('click', e => { if (!e.target.closest('button')) open(); });
    card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    if (custom) {
      const actions = document.createElement('div');
      actions.className = 'card-actions';
      const edit = document.createElement('button');
      edit.textContent = 'Edit';
      edit.onclick = () => openEditor(p);
      const del = document.createElement('button');
      del.textContent = 'Delete';
      del.className = 'danger';
      del.onclick = async () => {
        if (!(await confirmBox(`Delete “${p.name}”? This can’t be undone.`, 'Delete'))) return;
        customPuzzles = customPuzzles.filter(x => x.id !== p.id);
        delete progress[p.id];
        store(KEY.custom, customPuzzles); store(KEY.progress, progress);
        renderLibrary();
      };
      actions.append(edit, del);
      card.appendChild(actions);
    }
    return card;
  }

  // ===========================================================================
  // Game
  // ===========================================================================
  const board = window.NonogramBoard.createBoard($('board'), $('board-wrap'), {
    onStrokeStart: gameStrokeStart,
    onStrokeEnd: gameStrokeEnd,
    crosshair: () => settings.crosshair,
    zoomBar: $('zoom-game'),
  });

  let game = null; // { puzzle, clues, grid, undo, redo, time, hints, solved, hint }
  let tool = 'fill';

  function startGame(id) {
    const p = findPuzzle(id);
    if (!p) return;
    const pr = progress[p.id];
    const grid = pr ? decodeGrid(pr.g, p.height, p.width) : S.emptyGrid(p.height, p.width);
    const solutionGrid = p.solution.map(r => r.map(v => (v ? FILLED : EMPTY)));
    game = {
      puzzle: p,
      clues: S.cluesFromSolution(solutionGrid),
      grid,
      undo: [], redo: [],
      time: pr ? pr.t : 0,
      hints: pr ? pr.h || 0 : 0,
      solved: !!(pr && pr.solved),
      hint: null,
    };
    const index = window.NonogramPuzzles.PUZZLES.indexOf(p);
    $('game-title').textContent = displayName(p, index);
    $('game-meta').textContent = `${p.width}×${p.height} · ${puzzleInfo(p).difficulty}`;
    show('game');
    board.build(game.clues, p.height, p.width);
    board.renderGrid(grid);
    board.setSolved(game.solved);
    updateAllClues();
    closeHint();
    updateButtons();
    updateTimer();
    applyMistakeSetting();
  }

  function setTool(t) {
    tool = t;
    $('tool-fill').classList.toggle('active', t === 'fill');
    $('tool-x').classList.toggle('active', t === 'x');
    $('tool-fill').setAttribute('aria-checked', t === 'fill');
    $('tool-x').setAttribute('aria-checked', t === 'x');
  }
  $('tool-fill').onclick = () => setTool('fill');
  $('tool-x').onclick = () => setTool('x');

  // ----- strokes -------------------------------------------------------------
  function gameStrokeStart(r, c, button) {
    if (!game || game.solved) return null;
    const toolValue = button === 2 || tool === 'x' ? EMPTY : FILLED;
    const start = game.grid[r][c];
    const target = start === toolValue ? UNKNOWN : toolValue;
    const changes = new Map();
    return {
      changes,
      visit(rr, cc) {
        const key = rr * 1000 + cc;
        if (changes.has(key)) return;
        const cur = game.grid[rr][cc];
        const isStart = rr === r && cc === c;
        let ok;
        if (target === UNKNOWN) ok = cur === toolValue;          // erasing: only squares like the first one
        else ok = isStart ? cur !== target : cur === UNKNOWN;  // painting: never overwrite other marks
        if (!ok) return;
        changes.set(key, { r: rr, c: cc, from: cur, to: target });
        game.grid[rr][cc] = target;
        board.setCell(rr, cc, target);
        clearWrong(rr, cc);
      },
      cancel() {
        changes.forEach(({ r: rr, c: cc, from }) => { game.grid[rr][cc] = from; board.setCell(rr, cc, from); });
        changes.clear();
      },
    };
  }

  function gameStrokeEnd(stroke) {
    if (!stroke.changes.size) return;
    commit([...stroke.changes.values()]);
  }

  /** Record a change list (already applied to the grid) and react to it. */
  function commit(changes) {
    game.undo.push(changes);
    if (game.undo.length > 500) game.undo.shift();
    game.redo = [];
    afterChange(changes);
  }

  function applyChanges(changes, dir) {
    for (const ch of changes) {
      const v = dir === 'undo' ? ch.from : ch.to;
      game.grid[ch.r][ch.c] = v;
      board.setCell(ch.r, ch.c, v);
      clearWrong(ch.r, ch.c);
    }
  }

  function undo() {
    if (!game || game.solved || !game.undo.length) return;
    const ch = game.undo.pop();
    applyChanges(ch, 'undo');
    game.redo.push(ch);
    afterChange(ch);
  }
  function redo() {
    if (!game || game.solved || !game.redo.length) return;
    const ch = game.redo.pop();
    applyChanges(ch, 'redo');
    game.undo.push(ch);
    afterChange(ch);
  }
  $('btn-undo').onclick = undo;
  $('btn-redo').onclick = redo;

  function afterChange(changes) {
    const rows = new Set(changes.map(x => x.r)), cols = new Set(changes.map(x => x.c));
    rows.forEach(r => updateClue('row', r));
    cols.forEach(c => updateClue('col', c));
    closeHint();
    updateButtons();
    scheduleMistakeCheck();
    if (checkWin()) return;
    saveGame();
  }

  function updateButtons() {
    const active = game && !game.solved;
    $('btn-undo').disabled = !active || !game.undo.length;
    $('btn-redo').disabled = !active || !game.redo.length;
    $('btn-hint').disabled = !active;
    $('btn-check').disabled = !active;
    $('btn-restart').disabled = !game;
    $('stat-hints').textContent = `Hints used: ${game ? game.hints : 0}`;
  }

  // ----- clues ---------------------------------------------------------------
  function updateClue(type, idx) {
    const line = S.getLine(game.grid, type, idx);
    const target = type === 'row' ? game.clues.rows[idx] : game.clues.cols[idx];
    board.setClueDone(type, idx, settings.greyClues ? S.finishedBlocks(target, line) : false);
  }
  function updateAllClues() {
    for (let r = 0; r < game.puzzle.height; r++) updateClue('row', r);
    for (let c = 0; c < game.puzzle.width; c++) updateClue('col', c);
  }

  // ----- mistakes ------------------------------------------------------------
  let mistakeTimer = null;
  function wrongCells() {
    const out = [];
    const sol = game.puzzle.solution;
    game.grid.forEach((row, r) => row.forEach((v, c) => {
      if ((v === FILLED && !sol[r][c]) || (v === EMPTY && sol[r][c])) out.push({ r, c, v });
    }));
    return out;
  }
  function showMistakes() {
    board.clearClass('wrong');
    const wrong = wrongCells();
    wrong.forEach(({ r, c }) => board.cellEl(r, c).classList.add('wrong'));
    return wrong.length;
  }
  function clearWrong(r, c) { const el = board.cellEl(r, c); if (el) el.classList.remove('wrong'); }
  function scheduleMistakeCheck() {
    clearTimeout(mistakeTimer);
    if (settings.mistakes === 'idle' && game && !game.solved) mistakeTimer = setTimeout(showMistakes, (+settings.mistakeDelay || 10) * 1000);
  }
  function applyMistakeSetting() {
    $('btn-check').hidden = settings.mistakes !== 'manual';
    clearTimeout(mistakeTimer);
    if (!game) return;
    if (settings.mistakes === 'never') board.clearClass('wrong');
    else if (settings.mistakes === 'idle' && !game.solved) showMistakes();
  }
  $('btn-check').onclick = () => {
    if (!game || game.solved) return;
    const n = showMistakes();
    toast(n ? `${n} ${n === 1 ? 'square is' : 'squares are'} wrong (shown in red).` : 'No mistakes so far ✓');
  };

  // ----- restart -------------------------------------------------------------
  $('btn-restart').onclick = async () => {
    if (!game) return;
    if (!(await confirmBox('Start this puzzle again? Your progress and time on it will be cleared.', 'Restart'))) return;
    delete progress[game.puzzle.id];
    store(KEY.progress, progress);
    startGame(game.puzzle.id);
  };

  // ----- win -----------------------------------------------------------------
  function checkWin() {
    const sol = game.puzzle.solution;
    for (let r = 0; r < game.puzzle.height; r++) for (let c = 0; c < game.puzzle.width; c++) {
      if ((game.grid[r][c] === FILLED) !== !!sol[r][c]) return false;
    }
    game.solved = true;
    clearTimeout(mistakeTimer);
    board.clearClass('wrong');
    board.setSolved(true);
    closeHint();
    updateButtons();
    saveGame();
    const p = game.puzzle;
    setTimeout(() => {
      drawPicture($('win-canvas'), p, null, 'solution');
      $('win-title').textContent = p.builtIn ? `Solved: ${p.name}!` : `Solved: ${p.name || 'your puzzle'}!`;
      $('win-stats').textContent = `Time ${fmtTime(game.time)} · ${game.hints === 0 ? 'no hints' : game.hints === 1 ? '1 hint' : game.hints + ' hints'}`;
      $('game-title').textContent = displayName(p, window.NonogramPuzzles.PUZZLES.indexOf(p));
      $('dlg-win').showModal();
    }, 450);
    return true;
  }
  $('win-library').onclick = () => { $('dlg-win').close(); show('library'); };
  $('win-next').onclick = () => {
    $('dlg-win').close();
    const list = allPuzzles();
    const i = list.findIndex(p => p.id === game.puzzle.id);
    const ordered = list.slice(i + 1).concat(list.slice(0, i));
    const next = ordered.find(p => !(progress[p.id] && progress[p.id].solved)) || ordered[0];
    if (next) startGame(next.id); else show('library');
  };

  // ----- save & timer --------------------------------------------------------
  function saveGame() {
    if (!game) return;
    progress[game.puzzle.id] = { g: encodeGrid(game.grid), t: Math.floor(game.time), h: game.hints, solved: game.solved };
    store(KEY.progress, progress);
  }
  function updateTimer() { $('timer').textContent = game ? fmtTime(game.time) : '0:00'; }
  let tickCount = 0;
  setInterval(() => {
    if (!game || game.solved || currentView !== 'game' || document.hidden) return;
    if (document.querySelector('dialog[open]')) return;
    game.time += 1;
    updateTimer();
    if (++tickCount % 10 === 0) saveGame();
  }, 1000);
  window.addEventListener('beforeunload', saveGame);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(); });

  // ===========================================================================
  // Hints
  // ===========================================================================
  function closeHint() {
    if (game) game.hint = null;
    $('hint-panel').hidden = true;
    board.clearClass('hint-line', 'hint-cell', 'hint-f', 'hint-x');
  }
  $('hint-close').onclick = closeHint;

  function mistakeHint(wrong) {
    const m = wrong[0];
    const what = m.v === FILLED ? 'is filled but should be empty' : 'is marked empty but should be filled';
    const n = wrong.length;
    return {
      kind: 'mistake',
      title: 'Check your marks',
      level1: `Before the next step, something needs fixing: there is a mistake in Row ${m.r + 1}.`,
      level2: `The square at ${H.cellName(m.r, m.c)} ${what}.`,
      level3: `Hints can only reason from correct marks. ${n === 1 ? 'This is the only mistake' : `There are ${n} mistakes in total`}. Remove ${n === 1 ? 'it' : 'them'} and ask for another hint.`,
      focus: { type: 'row', idx: m.r },
      focus2: { cell: m },
      applyLabel: n === 1 ? 'Remove the mistake' : `Remove all ${n} mistakes`,
      wrong,
    };
  }

  function requestHint() {
    if (!game || game.solved) return;
    if (game.hint && game.hint.level < 3) { game.hint.level++; renderHint(); return; }
    if (game.hint) return; // already fully shown
    const wrong = wrongCells();
    let hint;
    if (wrong.length) {
      hint = mistakeHint(wrong);
    } else {
      const step = S.findNextStep(game.grid, game.clues);
      if (step.technique === 'stuck' || step.technique === 'invalid' || step.technique === 'solved') {
        hint = { kind: 'none', title: 'Hint', level1: 'No logical step found from here. Try removing a few recent marks.', level2: '', level3: '' };
      } else {
        hint = Object.assign({ kind: 'step', title: 'Hint' }, H.buildHint(step));
      }
    }
    hint.level = 1;
    game.hint = hint;
    game.hints++;
    updateButtons();
    saveGame();
    renderHint();
  }
  $('btn-hint').onclick = requestHint;
  $('hint-more').onclick = requestHint;

  function renderHint() {
    const h = game.hint;
    if (!h) return;
    $('hint-panel').hidden = false;
    $('hint-title').textContent = h.kind === 'step' ? `Hint · ${h.techniqueName}` : h.title;
    if (h.kind === 'step' && h.level < 2) $('hint-title').textContent = 'Hint';
    const parts = [];
    parts.push(`<p class="hint-level"><span class="lvl">Where to look</span>${h.level1}</p>`);
    if (h.level >= 2 && h.level2) parts.push(`<p class="hint-level"><span class="lvl">${h.kind === 'mistake' ? 'Which square' : 'Technique'}</span>${h.level2}</p>`);
    if (h.level >= 3 && h.level3) {
      parts.push(`<div class="hint-level"><span class="lvl">${h.kind === 'mistake' ? 'What to do' : 'Why'}</span>${h.level3}${h.diagram ? `<div class="diagram">${h.diagram}</div>` : ''}</div>`);
    }
    $('hint-body').innerHTML = parts.join('');
    const more = h.kind !== 'none' && h.level < 3;
    $('hint-more').hidden = !more;
    $('hint-more').textContent = h.level === 1 ? 'Which technique?' : 'Explain it';
    if (h.kind === 'mistake') $('hint-more').textContent = h.level === 1 ? 'Which square?' : 'What do I do?';
    const canApply = h.level >= 3 && (h.kind === 'step' || h.kind === 'mistake');
    $('hint-apply').hidden = !canApply;
    $('hint-apply').textContent = h.kind === 'mistake' ? h.applyLabel : 'Apply to board';

    // board highlights
    board.clearClass('hint-line', 'hint-cell', 'hint-f', 'hint-x');
    const f = h.focus;
    if (f && f.type) board.lineEls(f.type, f.idx).forEach(el => el.classList.add('hint-line'));
    if (f && f.cell) board.cellEl(f.cell.r, f.cell.c).classList.add('hint-cell');
    if (h.kind === 'mistake' && h.level >= 2) h.wrong.slice(0, h.level >= 3 ? h.wrong.length : 1)
      .forEach(m => board.cellEl(m.r, m.c).classList.add('hint-cell'));
    if (h.kind === 'step' && h.level >= 3) {
      h.cells.forEach(({ r, c, v }) => board.cellEl(r, c).classList.add('hint-cell', v === FILLED ? 'hint-f' : 'hint-x'));
    }
    // on a big, scrolled board, bring the hinted area into view
    const target = (f && f.cell) || (h.cells && h.cells[0]) || (h.wrong && h.wrong[0]);
    if (target) board.reveal(target.r, target.c);
    if ($('hint-panel').getBoundingClientRect().top > window.innerHeight) {
      $('hint-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  $('hint-apply').onclick = () => {
    const h = game && game.hint;
    if (!h) return;
    let changes;
    if (h.kind === 'mistake') {
      changes = h.wrong.map(({ r, c }) => ({ r, c, from: game.grid[r][c], to: UNKNOWN }));
    } else {
      changes = h.cells.filter(({ r, c }) => game.grid[r][c] === UNKNOWN)
        .map(({ r, c, v }) => ({ r, c, from: UNKNOWN, to: v }));
    }
    if (!changes.length) { closeHint(); return; }
    applyChanges(changes, 'redo');
    commit(changes);
  };

  // ===========================================================================
  // Editor
  // ===========================================================================
  const edBoard = window.NonogramBoard.createBoard($('editor-board'), $('editor-wrap'), {
    onStrokeStart: edStrokeStart,
    onStrokeEnd: () => {},
    crosshair: () => settings.crosshair,
    zoomBar: $('zoom-editor'),
  });
  let ed = { w: 10, h: 10, grid: null, editingId: null, checked: null };
  let fixRun = 0;

  function edClues() {
    return S.cluesFromSolution(ed.grid.map(r => r.map(v => (v ? FILLED : EMPTY))));
  }
  /** Update the clues of one row and one column after a square changed. */
  function edLineClues(r, c) {
    const toLine = arr => arr.map(v => (v ? FILLED : EMPTY));
    edBoard.setLineClue('row', r, S.cluesFromLine(toLine(ed.grid[r])));
    edBoard.setLineClue('col', c, S.cluesFromLine(toLine(ed.grid.map(row => row[c]))));
  }
  function edRender(rebuild) {
    const clues = edClues();
    if (rebuild) edBoard.build(clues, ed.h, ed.w); else edBoard.setClues(clues);
    for (let r = 0; r < ed.h; r++) for (let c = 0; c < ed.w; c++) edBoard.setCell(r, c, ed.grid[r][c] ? FILLED : UNKNOWN);
    if (!rebuild) edBoard.fit();
  }
  function edDirty() {
    ed.checked = null;
    fixRun++; // stops a running auto-fix
    $('ed-save').disabled = true;
    $('ed-result').hidden = true;
    edBoard.clearClass('alt-diff', 'stuck', 'fixed');
  }
  function edStrokeStart(r, c, button) {
    const target = button === 2 ? 0 : (ed.grid[r][c] ? 0 : 1);
    const changed = [];
    return {
      cancel() {
        changed.forEach(([rr, cc]) => {
          ed.grid[rr][cc] = 1 - target;
          edBoard.setCell(rr, cc, ed.grid[rr][cc] ? FILLED : UNKNOWN);
          edLineClues(rr, cc);
        });
        changed.length = 0;
      },
      visit(rr, cc) {
        if (ed.grid[rr][cc] === target) return;
        changed.push([rr, cc]);
        ed.grid[rr][cc] = target;
        edBoard.setCell(rr, cc, target ? FILLED : UNKNOWN);
        edLineClues(rr, cc);
        edDirty();
      },
    };
  }

  function openEditor(p) {
    if (p) {
      ed = { w: p.width, h: p.height, grid: p.solution.map(r => r.slice()), editingId: p.id, checked: null };
      $('ed-name').value = p.name || '';
    } else {
      ed = { w: 10, h: 10, grid: Array.from({ length: 10 }, () => new Array(10).fill(0)), editingId: null, checked: null };
      $('ed-name').value = '';
    }
    $('ed-w').value = ed.w; $('ed-h').value = ed.h;
    show('editor');
    edRender(true);
    edDirty();
  }

  $('ed-resize').onclick = () => {
    const w = Math.max(3, Math.min(MAX_SIZE, +$('ed-w').value || 10));
    const h = Math.max(3, Math.min(MAX_SIZE, +$('ed-h').value || 10));
    $('ed-w').value = w; $('ed-h').value = h;
    ed.grid = Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => (ed.grid[r] && ed.grid[r][c]) || 0));
    ed.w = w; ed.h = h;
    edRender(true); edDirty();
  };
  $('ed-clear').onclick = () => { ed.grid = ed.grid.map(r => r.map(() => 0)); edRender(false); edDirty(); };
  $('ed-invert').onclick = () => { ed.grid = ed.grid.map(r => r.map(v => (v ? 0 : 1))); edRender(false); edDirty(); };

  function runCheck() {
    const res = $('ed-result');
    edBoard.clearClass('alt-diff', 'stuck');
    if (!ed.grid.some(r => r.some(Boolean))) {
      res.className = 'ed-result bad'; res.hidden = false;
      res.textContent = 'Draw something first.';
      return;
    }
    const ev = S.evaluatePuzzle(ed.grid);
    res.hidden = false;
    const fixBtn = '<br><button type="button" class="small primary" id="ed-autofix">Auto-fix</button>' +
      '<span class="muted small-text">changes as few squares as possible</span>';
    if (!ev.unique && ev.altSolution) {
      res.className = 'ed-result bad';
      res.innerHTML = '<b>More than one solution.</b> The squares outlined in red could also be drawn differently and still match the clues. Change the picture around them.' + fixBtn;
      if (ev.altSolution) ev.altSolution.forEach((row, r) => row.forEach((v, c) => {
        if ((v === FILLED) !== !!ed.grid[r][c]) edBoard.cellEl(r, c).classList.add('alt-diff');
      }));
      $('ed-autofix').onclick = autoFix;
    } else if (!ev.logical) {
      res.className = 'ed-result bad';
      res.innerHTML = '<b>Needs guessing.</b> ' + (ev.unique ? 'The puzzle has one solution, but the' : 'The') +
        ' hint techniques get stuck on the highlighted squares. Adjust the picture there.' +
        (S.isBig(ed.h, ed.w) ? ' Puzzles larger than 30×30 must be solvable with line techniques alone (no Contradiction steps), so hints stay quick.' : '') + fixBtn;
      const ls = S.logicalSolve(ev.clues, ed.h, ed.w);
      ls.grid.forEach((row, r) => row.forEach((v, c) => { if (v === UNKNOWN) edBoard.cellEl(r, c).classList.add('stuck'); }));
      $('ed-autofix').onclick = autoFix;
    } else {
      res.className = 'ed-result good';
      res.innerHTML = `<b>✓ Good puzzle.</b> One solution, solvable without guessing. Difficulty: <b>${ev.difficulty}</b>.` + qualityHtml();
      ed.checked = ev;
    }
    $('ed-save').disabled = !ed.checked;
  }
  /** Advice on how interesting the puzzle is to solve (shown once it is valid; never blocks saving). */
  function qualityHtml() {
    const Q = window.NonogramQuality;
    const rows = window.NonogramPuzzles.trimRows(ed.grid.map(r => r.map(v => (v ? '#' : '.')).join('')));
    const a = Q.assess(window.NonogramPuzzles.toMatrix(rows));
    const esc = s => String(s).replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
    const items = a.checks.map(c =>
      `<li class="${c.ok ? 'q-ok' : 'q-bad'}">${c.ok ? '✓' : '!'} ${esc(c.label)}: <b>${esc(c.shown)}</b> <span class="muted">(${esc(c.target)})</span>` +
      (c.ok ? '' : `<br><span class="q-advice">${esc(c.advice)}</span>`) + '</li>').join('');
    const head = a.warmUp
      ? 'Small puzzles are warm-ups, so these are just for information:'
      : a.passed === a.total ? 'It should also be interesting to solve:' : `Interest: ${a.passed} of ${a.total} targets met. You can still save it, but consider:`;
    return `<div class="quality"><b>Puzzle quality.</b> ${head}<ul>${items}</ul></div>`;
  }

  $('ed-check').onclick = () => {
    if (!S.isBig(ed.h, ed.w)) { runCheck(); return; }
    // big puzzles take a moment: show that something is happening first
    const res = $('ed-result');
    res.className = 'ed-result'; res.hidden = false; res.textContent = 'Checking…';
    $('ed-check').disabled = true;
    setTimeout(() => { try { runCheck(); } finally { $('ed-check').disabled = false; } }, 30);
  };

  $('ed-save').onclick = () => {
    if (!ed.checked) return;
    const name = $('ed-name').value.trim() || 'My puzzle';
    // empty rows and columns at the edges are dropped: they only make the puzzle bigger
    const rows = window.NonogramPuzzles.trimRows(ed.grid.map(r => r.map(v => (v ? '#' : '.')).join('')));
    const id = ed.editingId || 'c-' + Date.now().toString(36);
    const entry = { id, name, rows, difficulty: ed.checked.difficulty };
    const i = customPuzzles.findIndex(p => p.id === id);
    if (i >= 0) customPuzzles[i] = entry; else customPuzzles.push(entry);
    delete progress[id];
    store(KEY.custom, customPuzzles); store(KEY.progress, progress);
    startGame(id);
  };

  // ----- codes ---------------------------------------------------------------
  function encodePuzzle(name, grid) {
    const bits = grid.flat().map(v => (v ? 1 : 0));
    let hex = '';
    for (let i = 0; i < bits.length; i += 4) {
      hex += ((bits[i] << 3) | ((bits[i + 1] || 0) << 2) | ((bits[i + 2] || 0) << 1) | (bits[i + 3] || 0)).toString(16);
    }
    return `NONO1.${grid[0].length}x${grid.length}.${hex}.${encodeURIComponent(name || '')}`;
  }
  function decodePuzzle(code) {
    const m = /^NONO1\.(\d+)x(\d+)\.([0-9a-f]+)\.?(.*)$/i.exec(code.trim());
    if (!m) throw new Error('That doesn’t look like a puzzle code.');
    const w = +m[1], h = +m[2];
    if (w < 3 || h < 3 || w > MAX_SIZE || h > MAX_SIZE) throw new Error(`Puzzle size must be between 3 and ${MAX_SIZE}.`);
    const bits = [];
    for (const ch of m[3]) { const n = parseInt(ch, 16); bits.push((n >> 3) & 1, (n >> 2) & 1, (n >> 1) & 1, n & 1); }
    if (bits.length < w * h) throw new Error('The code is incomplete.');
    const grid = Array.from({ length: h }, (_, r) => bits.slice(r * w, r * w + w));
    let name = '';
    try { name = decodeURIComponent(m[4] || ''); } catch (_) { name = ''; }
    return { name, grid };
  }

  function codeDialog({ title, help, text, readOnly }) {
    return new Promise(resolve => {
      const dlg = $('dlg-code');
      $('code-title').textContent = title;
      $('code-help').textContent = help;
      $('code-text').value = text || '';
      $('code-text').readOnly = !!readOnly;
      $('code-error').hidden = true;
      dlg.returnValue = '';
      dlg.onclose = () => resolve(dlg.returnValue === 'ok' ? $('code-text').value : null);
      dlg.showModal();
      if (readOnly) $('code-text').select(); else $('code-text').focus();
    });
  }

  $('ed-export').onclick = async () => {
    const code = encodePuzzle($('ed-name').value.trim(), ed.grid);
    let copied = false;
    try { await navigator.clipboard.writeText(code); copied = true; } catch (_) { /* ignore */ }
    await codeDialog({
      title: 'Puzzle code',
      help: copied ? 'Copied to the clipboard. Send it to someone so they can paste it into their editor.' : 'Copy this code and send it to someone so they can paste it into their editor.',
      text: code, readOnly: true,
    });
  };
  $('ed-import').onclick = async () => {
    const text = await codeDialog({ title: 'Paste a puzzle code', help: 'Paste a code that starts with NONO1.', text: '' });
    if (text == null) return;
    try {
      const { name, grid } = decodePuzzle(text);
      ed = { w: grid[0].length, h: grid.length, grid, editingId: null, checked: null };
      $('ed-name').value = name; $('ed-w').value = ed.w; $('ed-h').value = ed.h;
      edRender(true); edDirty();
      toast('Puzzle loaded. Check it, then save it to play.');
    } catch (err) {
      toast(err.message);
    }
  };

  // ----- auto-fix ------------------------------------------------------------
  async function autoFix() {
    const run = ++fixRun;
    const before = ed.grid.map(r => r.slice());
    const avoid = new Set();
    const changed = [];
    edBoard.clearClass('alt-diff', 'stuck');
    const res = $('ed-result');
    res.className = 'ed-result';
    res.innerHTML = '<b>Auto-fixing…</b> <span id="fix-status">looking for the squares to change</span>' +
      '<progress id="fix-prog" max="1" value="0"></progress>' +
      '<button type="button" class="small" id="fix-stop">Stop</button>';
    let stop = false;
    $('fix-stop').onclick = () => { stop = true; };
    $('ed-check').disabled = true;
    let firstStuck = null;
    try {
      for (let step = 0; step < Math.max(200, Math.round(ed.w * ed.h / 20)) && !stop; step++) {
        await new Promise(r => setTimeout(r, 0)); // let the page update between steps
        if (run !== fixRun) return;                // the drawing was edited meanwhile
        const s = S.repairStep(ed.grid, avoid, 60);
        if (s.solved || s.r < 0) break;
        if (firstStuck == null) firstStuck = s.stuck;
        ed.grid[s.r][s.c] ^= 1;
        avoid.add(s.r + ',' + s.c);
        changed.push([s.r, s.c]);
        edBoard.setCell(s.r, s.c, ed.grid[s.r][s.c] ? FILLED : UNKNOWN);
        edBoard.cellEl(s.r, s.c).classList.add('fixed');
        edLineClues(s.r, s.c);
        $('fix-status').textContent = `${changed.length} square${changed.length === 1 ? '' : 's'} changed, ${s.stuck} still uncertain`;
        $('fix-prog').value = Math.max(0, 1 - s.stuck / firstStuck);
      }
    } finally {
      $('ed-check').disabled = false;
    }
    if (run !== fixRun) return;
    runCheck();
    // ed-check doesn't clear .fixed, so the changed squares stay outlined
    changed.forEach(([r, c]) => edBoard.cellEl(r, c).classList.add('fixed'));
    if (!changed.length) return;
    const note = document.createElement('div');
    note.className = 'small-text';
    note.innerHTML = `<br>Auto-fix changed <b>${changed.length}</b> square${changed.length === 1 ? '' : 's'} (outlined in blue). ` +
      '<button type="button" class="small" id="fix-undo">Undo auto-fix</button>';
    res.appendChild(note);
    $('fix-undo').onclick = () => {
      ed.grid = before;
      edRender(false); edDirty();
      runCheck();
    };
  }

  // ----- picture import ------------------------------------------------------
  const IMG = window.NonogramImage;
  let imgState = null;
  const clampSize = v => Math.max(3, Math.min(MAX_SIZE, Math.round(+v) || 3));

  function imgAspect() {
    const crop = $('img-trim').checked ? imgState.trimmed : imgState.full;
    return crop.h / crop.w;
  }
  function imgFitSize(changed) {
    if (!$('img-keep').checked) return;
    const a = imgAspect();
    if (changed === 'h') $('img-w').value = clampSize(+$('img-h').value / a);
    else $('img-h').value = clampSize(+$('img-w').value * a);
  }
  function imgUpdate(resample, autoThreshold) {
    const st = imgState;
    const w = clampSize($('img-w').value), h = clampSize($('img-h').value);
    if (resample || !st.dark || st.dark.length !== h || st.dark[0].length !== w) {
      st.crop = $('img-trim').checked ? st.trimmed : st.full;
      st.dark = IMG.sampleGrid(st.img, st.crop, w, h);
    }
    if (autoThreshold) $('img-threshold').value = Math.round(IMG.otsu(st.dark.flat()) * 100);
    st.grid = IMG.toGrid(st.dark, +$('img-threshold').value / 100, $('img-invert').checked, $('img-clean').checked);
    // preview
    const cv = $('img-preview');
    const px = Math.max(4, Math.floor(240 / Math.max(w, h)));
    cv.width = w * px; cv.height = h * px;
    const ctx = cv.getContext('2d');
    const css = getComputedStyle(document.documentElement);
    ctx.fillStyle = css.getPropertyValue('--cell-bg').trim() || '#fff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = css.getPropertyValue('--filled').trim() || '#000';
    let filled = 0;
    st.grid.forEach((row, r) => row.forEach((v, c) => { if (v) { filled++; ctx.fillRect(c * px, r * px, px, px); } }));
    $('img-info').textContent = `Puzzle: ${w}×${h}, ${Math.round(100 * filled / (w * h))}% filled`;
  }

  function nameFromFile(file) {
    const base = ((file && file.name) || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    if (!base || /^image$/i.test(base)) return 'My picture';
    return (base.charAt(0).toUpperCase() + base.slice(1)).slice(0, 40);
  }

  async function openImageImport(file) {
    let loaded;
    try { loaded = await IMG.loadImage(file); } catch (err) { toast(err.message); return; }
    const { img, url } = loaded;
    const full = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
    imgState = { img, url, full, trimmed: IMG.trimBounds(img), dark: null };
    $('img-orig').src = url;
    $('img-invert').checked = false;
    // biggest side 20 squares, the other in proportion
    const a = imgAspect();
    if (a <= 1) { $('img-w').value = 20; $('img-h').value = clampSize(20 * a); }
    else { $('img-h').value = 20; $('img-w').value = clampSize(20 / a); }
    imgUpdate(true, true);
    const dlg = $('dlg-image');
    dlg.returnValue = '';
    dlg.onclose = () => {
      URL.revokeObjectURL(url);
      if (dlg.returnValue !== 'ok') { imgState = null; return; }
      const grid = imgState.grid.map(r => r.slice());
      imgState = null;
      ed = { w: grid[0].length, h: grid.length, grid, editingId: null, checked: null };
      $('ed-name').value = nameFromFile(file);
      $('ed-w').value = ed.w; $('ed-h').value = ed.h;
      if (currentView !== 'editor') show('editor');
      edRender(true); edDirty();
      $('ed-check').onclick();
    };
    dlg.showModal();
  }

  $('img-w').addEventListener('input', () => { imgFitSize('w'); imgUpdate(false, false); });
  $('img-h').addEventListener('input', () => { imgFitSize('h'); imgUpdate(false, false); });
  $('img-keep').addEventListener('change', () => { imgFitSize('w'); imgUpdate(false, false); });
  $('img-trim').addEventListener('change', () => { imgFitSize('w'); imgUpdate(true, false); });
  $('img-threshold').addEventListener('input', () => imgUpdate(false, false));
  $('img-invert').addEventListener('change', () => imgUpdate(false, false));
  $('img-clean').addEventListener('change', () => imgUpdate(false, false));

  $('ed-image').onclick = () => $('ed-image-file').click();
  $('ed-image-file').onchange = e => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) openImageImport(f);
  };
  // drop a picture on the editor
  const edView = $('view-editor');
  edView.addEventListener('dragover', e => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    $('editor-wrap').classList.add('editor-drop');
  });
  edView.addEventListener('dragleave', e => {
    if (!edView.contains(e.relatedTarget)) $('editor-wrap').classList.remove('editor-drop');
  });
  edView.addEventListener('drop', e => {
    $('editor-wrap').classList.remove('editor-drop');
    const f = e.dataTransfer && Array.from(e.dataTransfer.files || []).find(x => /^image\//.test(x.type));
    if (!f) return;
    e.preventDefault();
    openImageImport(f);
  });
  // paste a picture (Ctrl+V) while in the editor
  document.addEventListener('paste', e => {
    if (currentView !== 'editor' || document.querySelector('dialog[open]')) return;
    if (e.target.closest && e.target.closest('input, textarea')) return;
    const item = Array.from((e.clipboardData && e.clipboardData.items) || []).find(i => /^image\//.test(i.type));
    if (!item) return;
    e.preventDefault();
    openImageImport(item.getAsFile());
  });

  // ===========================================================================
  // Continue a puzzle from a screenshot
  // ===========================================================================
  const SHOT = window.NonogramShot;
  const shotBoard = window.NonogramBoard.createBoard($('shot-board'), $('shot-wrap'), {
    onStrokeStart: shotStrokeStart,
    onStrokeEnd: () => {},
    crosshair: () => settings.crosshair,
    zoomBar: $('zoom-shot'),
  });
  // { res: what the reader found, canvas: the picture, labels: digit per group, cells: squares,
  //   override: clues typed by hand per line, sel: selected digit group }
  let shot = null;
  const lineName = (type, i) => `${type === 'row' ? 'Row' : 'Column'} ${i + 1}`;

  // a tap on a square steps it on: empty → filled → marked empty → empty; dragging copies that to more squares
  const NEXT_MARK = { [UNKNOWN]: FILLED, [FILLED]: EMPTY, [EMPTY]: UNKNOWN };
  function shotStrokeStart(r, c) {
    if (!shot) return null;
    const target = NEXT_MARK[shot.cells[r][c]];
    const changed = [];
    return {
      visit(rr, cc) {
        if (shot.cells[rr][cc] === target) return;
        changed.push([rr, cc, shot.cells[rr][cc]]);
        shot.cells[rr][cc] = target;
        shotBoard.setCell(rr, cc, target);
        shotCheckSoon();
      },
      cancel() {
        changed.forEach(([rr, cc, v]) => { shot.cells[rr][cc] = v; shotBoard.setCell(rr, cc, v); });
        changed.length = 0;
        shotCheckSoon();
      },
    };
  }

  async function openShot(file) {
    let loaded;
    try { loaded = await IMG.loadImage(file); } catch (err) { toast(err.message); return; }
    toast('Reading the screenshot…');
    await new Promise(r => setTimeout(r, 40)); // let the message show before the work starts
    const { img, url } = loaded;
    const k = Math.min(1, 3200 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * k));
    cv.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    URL.revokeObjectURL(url);
    let res;
    try { res = SHOT.read(SHOT.grayFromCanvas(cv)); } catch (err) { res = { ok: false, error: 'The picture could not be read.' }; }
    if (res.ok && (res.rows > MAX_SIZE || res.cols > MAX_SIZE)) res = { ok: false, error: `The grid found is larger than ${MAX_SIZE}×${MAX_SIZE}.` };
    if (!res.ok) { toast(res.error); return; }
    shot = {
      res, canvas: cv,
      labels: res.clusters.map(c => c.guess || ''),
      cells: res.cells.map(r => r.slice()),
      override: { row: {}, col: {} },
      sel: -1,
    };
    const base = nameFromFile(file);
    // camera and screenshot file names (IMG 2041, Screenshot 2026-…) make poor puzzle names
    const plain = base === 'My picture' || /^(img|image|screenshot|screen shot|skærmbillede|photo|pxl|dsc)(\b|\d|$)/i.test(base) || !/[a-z]{3}/i.test(base);
    $('shot-name').value = plain ? `Screenshot ${res.cols}×${res.rows}` : base;
    show('shot');
    renderShotGroups();
    shotBoard.build(shotDisplayClues(shotClues()), res.rows, res.cols);
    shotBoard.renderGrid(shot.cells);
    shotCheck();
    drawShotPic();
    toast(`Found a ${res.cols}×${res.rows} puzzle. Check the digits and squares.`);
  }

  /** Clues from the digit groups, with lines typed by hand taking priority. null = unknown digit. */
  function shotClues() {
    const read = SHOT.cluesFrom(shot.res, shot.labels);
    const pick = (type, list) => list.map((cl, i) => (i in shot.override[type] ? shot.override[type][i] : cl));
    return { rows: pick('row', read.rows), cols: pick('col', read.cols) };
  }
  const shotDisplayClues = cl => ({
    rows: cl.rows.map(l => l.map(n => (n == null ? '?' : n))),
    cols: cl.cols.map(l => l.map(n => (n == null ? '?' : n))),
  });
  const glyphOk = v => /^([0-9]+|-)$/.test(String(v).trim());

  function renderShotGroups() {
    const root = $('shot-groups');
    root.innerHTML = '';
    const { clusters, glyphs } = shot.res;
    // sorted by the guessed digit, so two groups with the same guess sit side by side
    const order = clusters.map((_, i) => i).sort((a, b) =>
      String(clusters[a].guess).localeCompare(String(clusters[b].guess)) || clusters[b].count - clusters[a].count);
    for (const ci of order) {
      const cl = clusters[ci], g = glyphs[cl.glyph];
      const box = document.createElement('label');
      box.className = 'shot-group';
      box.dataset.group = ci;
      const cv = document.createElement('canvas');
      const x0 = Math.max(0, g.x0 - 1), y0 = Math.max(0, g.y0 - 1);
      const w = Math.min(shot.canvas.width - x0, g.x1 - g.x0 + 3), h = Math.min(shot.canvas.height - y0, g.y1 - g.y0 + 3);
      cv.width = w; cv.height = h;
      cv.style.objectFit = 'contain';
      cv.getContext('2d').drawImage(shot.canvas, x0, y0, w, h, 0, 0, w, h);
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.maxLength = 3;
      input.autocomplete = 'off';
      input.value = shot.labels[ci];
      input.setAttribute('aria-label', `Digit shown in this group (${cl.count} ${cl.count === 1 ? 'time' : 'times'})`);
      box.classList.toggle('unknown', !glyphOk(input.value));
      input.addEventListener('input', () => {
        shot.labels[ci] = input.value.trim();
        box.classList.toggle('unknown', !glyphOk(input.value));
        shotUpdateClues();
      });
      input.addEventListener('focus', () => { selectShotGroup(ci); input.select(); });
      const cnt = document.createElement('span');
      cnt.className = 'cnt';
      cnt.textContent = '×' + cl.count;
      box.append(cv, input, cnt);
      root.appendChild(box);
    }
  }

  /** Highlight where one digit group is used: on the picture and on the board's clues. */
  function selectShotGroup(ci) {
    shot.sel = ci;
    document.querySelectorAll('.shot-group').forEach(b => b.classList.toggle('sel', +b.dataset.group === ci));
    shotMarkGroupLines();
    drawShotPic();
  }
  function shotMarkGroupLines() {
    shotBoard.clearClass('sel-group');
    if (!shot || shot.sel < 0) return;
    const uses = nums => nums.some(n => n.some(gi => shot.res.glyphs[gi].cluster === shot.sel));
    shot.res.rowNumbers.forEach((nums, i) => { if (!(i in shot.override.row) && uses(nums)) shotBoard.lineEls('row', i)[0].classList.add('sel-group'); });
    shot.res.colNumbers.forEach((nums, i) => { if (!(i in shot.override.col) && uses(nums)) shotBoard.lineEls('col', i)[0].classList.add('sel-group'); });
  }

  function shotUpdateClues() {
    shotBoard.setClues(shotDisplayClues(shotClues()));
    shotMarkGroupLines();
    shotCheck();
  }

  let shotCheckTimer = null;
  function shotCheckSoon() { clearTimeout(shotCheckTimer); shotCheckTimer = setTimeout(shotCheck, 120); }

  /** What still needs fixing (bad: blocks playing) and lines whose squares don't fit their clue (warn). */
  function shotProblems() {
    const clues = shotClues();
    const h = shot.res.rows, w = shot.res.cols;
    const bad = [], warn = [];
    [['row', clues.rows, w], ['col', clues.cols, h]].forEach(([type, list, len]) => list.forEach((cl, i) => {
      const name = lineName(type, i);
      if (cl.some(n => n == null)) bad.push({ type, i, text: `${name}: a digit is not known yet` });
      else if (cl.reduce((a, b) => a + b, 0) + cl.length - 1 > len) bad.push({ type, i, text: `${name}: ${cl.join(' ')} doesn’t fit in ${len} squares` });
      else if (!S.solveLineExact(cl, S.getLine(shot.cells, type, i)).ok) warn.push({ type, i, text: `${name}: the squares don’t fit the clue` });
    }));
    if (!bad.length) {
      const sum = list => list.reduce((a, l) => a + l.reduce((x, y) => x + y, 0), 0);
      const sr = sum(clues.rows), sc = sum(clues.cols);
      if (sr !== sc) bad.push({ text: `The row clues add up to ${sr} filled squares, the column clues to ${sc}: a number is misread somewhere.` });
    }
    return { clues, bad, warn };
  }

  function shotCheck() {
    if (!shot) return;
    clearTimeout(shotCheckTimer);
    const { bad, warn } = shotProblems();
    shotBoard.clearClass('bad', 'warn', 'edited');
    ['row', 'col'].forEach(type => Object.keys(shot.override[type]).forEach(i => shotBoard.lineEls(type, +i)[0].classList.add('edited')));
    bad.forEach(p => { if (p.type) shotBoard.lineEls(p.type, p.i)[0].classList.add('bad'); });
    warn.forEach(p => shotBoard.lineEls(p.type, p.i)[0].classList.add('warn'));
    const el = $('shot-status');
    const list = items => '<ul class="shot-status-list">' + items.slice(0, 6).map((p, k) =>
      `<li>${p.text}${p.type ? ` <button type="button" class="small" data-fix="${k}">Edit</button>` : ''}</li>`).join('') +
      (items.length > 6 ? `<li class="muted">and ${items.length - 6} more</li>` : '') + '</ul>';
    if (bad.length) {
      el.className = 'ed-result bad';
      el.innerHTML = `<b>${bad.length === 1 ? 'One clue needs' : bad.length + ' things need'} fixing</b> (marked in red):` + list(bad);
    } else {
      el.className = 'ed-result good';
      el.innerHTML = '<b>✓ Every clue is complete.</b> Compare them with your screenshot, then press Play.' +
        (warn.length ? `<br><span class="small-text">Lines marked in yellow have squares that don’t fit their clue: a square may be misread (tap it to fix), a clue may be wrong, or it is a mistake in your solving, which the game will point out.</span>` + list(warn) : '');
    }
    const items = bad.length ? bad : warn;
    el.querySelectorAll('[data-fix]').forEach(b => { b.onclick = () => { const p = items[+b.dataset.fix]; editShotClue(p.type, p.i); }; });
    $('shot-play').disabled = bad.length > 0;
  }

  // ----- typing a clue by hand -------------------------------------------------
  function parseClue(text, len) {
    const parts = text.trim().split(/[\s,;.]+/).filter(Boolean);
    if (parts.some(p => !/^\d+$/.test(p))) throw new Error('Use only numbers, with spaces between them.');
    const nums = parts.map(Number).filter(n => n > 0);
    if (nums.reduce((a, b) => a + b, 0) + nums.length - 1 > len) throw new Error(`That doesn’t fit in ${len} squares.`);
    return nums;
  }
  let clueEditing = null;
  function editShotClue(type, i) {
    const cl = shotClues()[type === 'row' ? 'rows' : 'cols'][i];
    clueEditing = { type, i, len: type === 'row' ? shot.res.cols : shot.res.rows };
    $('clue-title').textContent = `${lineName(type, i)} (${clueEditing.len} squares)`;
    $('clue-text').value = cl.map(n => (n == null ? '?' : n)).join(' ');
    $('clue-error').hidden = true;
    $('clue-reset').hidden = !(i in shot.override[type]);
    const dlg = $('dlg-clue');
    dlg.returnValue = '';
    dlg.onclose = () => {
      const ed = clueEditing;
      clueEditing = null;
      if (!ed || !shot) return;
      if (dlg.returnValue === 'reset') delete shot.override[ed.type][ed.i];
      else if (dlg.returnValue === 'ok') shot.override[ed.type][ed.i] = parseClue($('clue-text').value, ed.len);
      else return;
      shotUpdateClues();
    };
    dlg.showModal();
    $('clue-text').select();
  }
  $('clue-ok').addEventListener('click', e => {
    if (!clueEditing) return;
    try { parseClue($('clue-text').value, clueEditing.len); } catch (err) {
      e.preventDefault();
      $('clue-error').textContent = err.message;
      $('clue-error').hidden = false;
    }
  });
  $('clue-reset').onclick = () => $('dlg-clue').close('reset');
  // Enter means OK (the form's first submit button is Cancel)
  $('clue-text').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('clue-ok').click(); } });
  // a tap on a clue opens it (tracked by hand: on touch the board captures the pointer, so no click reaches the clue)
  let clueTap = null;
  $('shot-board').addEventListener('pointerdown', e => {
    const d = e.target.closest('.clue');
    clueTap = d ? { d, x: e.clientX, y: e.clientY, id: e.pointerId } : null;
  });
  $('shot-board').addEventListener('pointerup', e => {
    const t = clueTap;
    clueTap = null;
    if (!t || t.id !== e.pointerId || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 10 || !shot) return;
    for (const type of ['row', 'col']) {
      const n = type === 'row' ? shot.res.rows : shot.res.cols;
      for (let i = 0; i < n; i++) if (shotBoard.lineEls(type, i)[0] === t.d) { editShotClue(type, i); return; }
    }
  });

  /** The screenshot, with the grid and digit marks that were found drawn on top. */
  function drawShotPic() {
    if (!shot) return;
    const src = shot.canvas, cv = $('shot-canvas');
    const k = Math.min(1, 900 / src.width);
    cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k);
    const ctx = cv.getContext('2d');
    ctx.drawImage(src, 0, 0, cv.width, cv.height);
    const { xs, ys, glyphs } = shot.res;
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(230,40,40,.7)';
    ctx.beginPath();
    xs.forEach(x => { ctx.moveTo(x * k + 0.5, ys[0] * k); ctx.lineTo(x * k + 0.5, ys[ys.length - 1] * k); });
    ys.forEach(y => { ctx.moveTo(xs[0] * k, y * k + 0.5); ctx.lineTo(xs[xs.length - 1] * k, y * k + 0.5); });
    ctx.stroke();
    glyphs.forEach(g => {
      const sel = g.cluster === shot.sel;
      ctx.lineWidth = sel ? 2 : 1;
      ctx.strokeStyle = sel ? 'rgba(244,180,0,1)' : 'rgba(47,111,222,.6)';
      ctx.strokeRect(g.x0 * k - 1, g.y0 * k - 1, (g.x1 - g.x0) * k + 2, (g.y1 - g.y0) * k + 2);
    });
  }

  // ----- play ----------------------------------------------------------------
  $('shot-play').onclick = () => {
    if (!shot) return;
    const { clues, bad } = shotProblems();
    if (bad.length) { toast('Fix the clues marked in red first.'); return; }
    const el = $('shot-status');
    el.className = 'ed-result'; el.textContent = 'Solving the puzzle…';
    $('shot-play').disabled = true;
    setTimeout(() => {
      try { playShot(clues); } finally { if (shot) $('shot-play').disabled = false; }
    }, 30);
  };

  function playShot(clues) {
    const h = shot.res.rows, w = shot.res.cols;
    const fail = html => { shotCheck(); const el = $('shot-status'); el.className = 'ed-result bad'; el.innerHTML = html; };
    let solution, difficulty;
    const ls = S.logicalSolve(clues, h, w);
    if (ls.solved) {
      solution = ls.grid;
      difficulty = S.rateDifficulty(ls.maxLevel || 1, ls.counts, h, w);
    } else {
      const cs = S.countSolutions(clues, h, w, 2, S.isBig(h, w) ? 4000 : 60000);
      if (cs.count === 0 && cs.complete) {
        fail('<b>These clues have no solution.</b> A number is probably misread: compare the clues with your screenshot, and fix any that differ (tap a clue to type it).');
        return;
      }
      if (cs.count > 1) {
        fail('<b>These clues have more than one solution.</b> A number is probably misread: compare the clues with your screenshot. (If they are right, the puzzle itself can’t be solved without guessing.)');
        return;
      }
      if (!cs.count) {
        fail('<b>This puzzle is too hard to check here.</b> Compare the clues with your screenshot; a misread number can make it unsolvable.');
        return;
      }
      solution = cs.solutions[0];
      difficulty = 'Needs guessing';
    }
    const id = 's-' + Date.now().toString(36);
    const name = $('shot-name').value.trim() || 'Screenshot puzzle';
    // stored exactly as read (no trimming of empty edge lines, so the squares keep their places)
    customPuzzles.push({ id, name, rows: solution.map(r => r.map(v => (v === FILLED ? '#' : '.')).join('')), difficulty, imported: true });
    progress[id] = { g: encodeGrid(shot.cells), t: 0, h: 0, solved: false };
    store(KEY.custom, customPuzzles); store(KEY.progress, progress);
    shot = null;
    startGame(id);
    if (checkWin()) return;
    // tips right away: a mistake in the screenshot first, otherwise the next step (not counted as a used hint)
    const wrong = wrongCells();
    requestHint();
    game.hints = 0;
    updateButtons(); saveGame();
    toast(wrong.length
      ? `${wrong.length} ${wrong.length === 1 ? 'square in your screenshot is' : 'squares in your screenshot are'} wrong. The hint shows where.`
      : 'Your marks are all correct. Here is a tip for the next step.');
  }

  $('btn-shot').onclick = () => $('shot-file').click();
  $('shot-other').onclick = () => $('shot-file').click();
  $('shot-file').onchange = e => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) openShot(f);
  };
  // drop or paste a screenshot on the puzzle list (or on this screen to swap it)
  ['library', 'shot'].forEach(v => {
    const view = $('view-' + v);
    view.addEventListener('dragover', e => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      e.preventDefault();
      view.classList.add('library-drop');
    });
    view.addEventListener('dragleave', e => { if (!view.contains(e.relatedTarget)) view.classList.remove('library-drop'); });
    view.addEventListener('drop', e => {
      view.classList.remove('library-drop');
      const f = e.dataTransfer && Array.from(e.dataTransfer.files || []).find(x => /^image\//.test(x.type));
      if (!f) return;
      e.preventDefault();
      openShot(f);
    });
  });
  document.addEventListener('paste', e => {
    if ((currentView !== 'library' && currentView !== 'shot') || document.querySelector('dialog[open]')) return;
    if (e.target.closest && e.target.closest('input, textarea')) return;
    const item = Array.from((e.clipboardData && e.clipboardData.items) || []).find(i => /^image\//.test(i.type));
    if (!item) return;
    e.preventDefault();
    openShot(item.getAsFile());
  });

  // ===========================================================================
  // Settings
  // ===========================================================================
  $('btn-settings').onclick = () => {
    document.querySelectorAll('input[name="mistakes"]').forEach(i => { i.checked = i.value === settings.mistakes; });
    $('set-crosshair').checked = settings.crosshair;
    $('set-greyclues').checked = settings.greyClues;
    $('set-delay').value = String(settings.mistakeDelay || 10);
    $('dlg-settings').showModal();
  };
  document.querySelectorAll('input[name="mistakes"]').forEach(i => i.addEventListener('change', () => {
    settings.mistakes = i.value; store(KEY.settings, settings); applyMistakeSetting();
  }));
  $('set-delay').onchange = e => {
    settings.mistakeDelay = +e.target.value;
    // picking a delay means "show mistakes after a pause"
    settings.mistakes = 'idle';
    document.querySelectorAll('input[name="mistakes"]').forEach(i => { i.checked = i.value === 'idle'; });
    store(KEY.settings, settings); applyMistakeSetting();
  };
  $('set-crosshair').onchange = e => { settings.crosshair = e.target.checked; store(KEY.settings, settings); };
  $('set-greyclues').onchange = e => {
    settings.greyClues = e.target.checked; store(KEY.settings, settings);
    if (game) updateAllClues();
  };
  $('btn-reset-all').onclick = async () => {
    $('dlg-settings').close();
    if (!(await confirmBox('Clear progress and times for every puzzle? Your own puzzles are kept.', 'Reset progress'))) return;
    progress = {};
    store(KEY.progress, progress);
    if (game) startGame(game.puzzle.id);
    if (currentView === 'library') renderLibrary();
    toast('All progress cleared.');
  };

  // ===========================================================================
  // Keyboard & resize
  // ===========================================================================
  document.addEventListener('keydown', e => {
    if (currentView !== 'game' || document.querySelector('dialog[open]')) return;
    if (e.target.closest && e.target.closest('input, textarea')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
    else if (e.ctrlKey || e.metaKey || e.altKey) return;
    else if (k === 'h') requestHint();
    else if (k === 'f') setTool('fill');
    else if (k === 'x') setTool('x');
    else if (k === 'escape') closeHint();
  });
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (currentView === 'game') board.fit();
      if (currentView === 'editor') edBoard.fit();
      if (currentView === 'shot' && shot) shotBoard.fit();
    }, 100);
  });

  // ===========================================================================
  // Start
  // ===========================================================================
  // A puzzle's size can change (empty edge rows and columns are now trimmed).
  // Saved marks for the old size no longer line up, so drop them; keep solved times.
  (function fixProgressSizes() {
    let changed = false;
    for (const p of allPuzzles()) {
      const pr = progress[p.id];
      if (!pr || typeof pr.g !== 'string' || pr.g.length === p.width * p.height) continue;
      if (pr.solved) pr.g = encodeGrid(p.solution.map(r => r.map(v => (v ? FILLED : EMPTY))));
      else delete progress[p.id];
      changed = true;
    }
    if (changed) store(KEY.progress, progress);
  })();

  updateButtons();
  show('library');

  // read-only handle for debugging in the browser console
  window.__nonogram = { get game() { return game; }, get settings() { return settings; } };
})();
