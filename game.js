'use strict';

const puzzles = window.CAT_PUZZLES;
const select = id => document.getElementById(id);
const board = select('board');
const boardScroll = select('board-scroll');
const sizeMenu = select('board-size');
const zoom = select('zoom');
const panButton = select('pan-board');
const feedback = select('feedback');
const wrongNotice = select('wrong-notice');
const progress = select('progress');
const rules = select('rules');
const confirmDialog = select('confirm');
const successDialog = select('success');
const storageKey = 'maomao-sudoku-v1';
const doubleTapMs = 350;
const clearMarkMs = 2000;
const dragThreshold = 7;
const regionNames = ['金黄', '翡翠绿', '薰衣草紫', '橘橙', '湖蓝', '玫瑰粉', '青蓝', '青柠绿', '珊瑚红', '靛蓝', '焦糖棕', '兰花紫'];

function freshGame(size, index) {
  return { size, index, marks: {}, found: [], elapsed: 0, phase: 'playing' };
}

function puzzleFor(game) {
  const puzzle = puzzles[game.size][game.index];
  return {
    regions: CatLogic.decode(puzzle.regions),
    cats: CatLogic.decode(puzzle.cats).map((column, row) => row * game.size + column)
  };
}

function restore() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (!stored || !Object.hasOwn(puzzles, stored.size) || !Number.isInteger(stored.size) ||
        !Number.isInteger(stored.index) || !puzzles[stored.size][stored.index]) return freshGame(6, 0);
    const game = freshGame(stored.size, stored.index);
    const { cats } = puzzleFor(game);
    if (Array.isArray(stored.found)) game.found = cats.filter(cell => stored.found.includes(cell));
    if (stored.marks && typeof stored.marks === 'object') {
      for (const [cell, time] of Object.entries(stored.marks)) {
        if (/^(0|[1-9]\d*)$/.test(cell) && Number(cell) < game.size ** 2 && Number.isFinite(time) && !game.found.includes(Number(cell))) {
          game.marks[cell] = Math.min(time, Date.now());
        }
      }
    }
    if (Number.isFinite(stored.elapsed)) game.elapsed = Math.max(0, stored.elapsed);
    if (game.found.length === game.size) game.phase = 'won';
    else if (stored.phase === 'revealed') game.phase = 'revealed';
    return game;
  } catch {
    return freshGame(6, 0);
  }
}

let state = restore();
let puzzle = puzzleFor(state);
let model = CatLogic.makeModel(state.size, puzzle.regions);
let cells = [];
let activeCell = 0;
let pendingTap = null;
let gesture = null;
let hintCell = -1;
let wrongCell = -1;
let wrongTimeout;
let activeSince = null;
let confirmedAction;

function elapsed() {
  return state.elapsed + (activeSince === null ? 0 : performance.now() - activeSince);
}

function updateTimer() {
  const seconds = Math.floor(elapsed() / 1000);
  select('timer').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ ...state, elapsed: elapsed() }));
  } catch {
    // A browser may disable local storage. The current game still works.
  }
}

function startTimer() {
  if (activeSince === null) activeSince = performance.now();
}

function pauseTimer() {
  state.elapsed = elapsed();
  activeSince = null;
  updateTimer();
}

function announce(message = '', kind = '') {
  feedback.dataset.kind = kind;
  if (feedback.textContent !== message) feedback.textContent = message;
}

function cellLabel(cell) {
  return `第 ${Math.floor(cell / state.size) + 1} 行第 ${cell % state.size + 1} 列`;
}

function regionLabel(region) {
  return state.size >= 9 ? `色区 ${region + 1}（${regionNames[region]}）` : `${regionNames[region]}区域`;
}

function unitLabel(unit) {
  if (unit.kind === 'region') return regionLabel(unit.index);
  return `第 ${unit.index + 1} ${unit.kind === 'row' ? '行' : '列'}`;
}

function paintCell(index, animate = false) {
  const cell = cells[index];
  const piece = cell.firstElementChild;
  const found = state.found.includes(index);
  const revealed = state.phase === 'revealed';
  const shown = found || (revealed && puzzle.cats.includes(index));
  const marked = !revealed && !shown && Object.hasOwn(state.marks, index);
  const hinted = hintCell === index;
  cell.className = 'cell';
  cell.classList.toggle('is-marked', marked);
  cell.classList.toggle('is-hint', hinted);
  cell.classList.toggle('is-wrong', wrongCell === index);
  cell.classList.toggle('answer-cat', shown && revealed && !found);
  cell.classList.toggle('cat-new', shown && animate);
  const label = shown ? (found ? '已找到小猫' : '答案有猫') : marked ? '已打叉' : '空白';
  cell.setAttribute('aria-label', `${cellLabel(index)}，${regionLabel(puzzle.regions[index])}，${label}${hinted ? '，提示格' : ''}`);
  if (shown && piece.firstElementChild?.tagName !== 'IMG') {
    const img = new Image();
    img.src = 'assets/kitten-white.webp';
    img.alt = '';
    img.draggable = false;
    piece.replaceChildren(img);
  } else if (!shown) {
    piece.replaceChildren();
    if (hinted) {
      const dot = document.createElement('span');
      dot.className = 'hint-dot';
      piece.append(dot);
    }
    if (wrongCell === index) {
      const badge = document.createElement('span');
      badge.className = 'wrong-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = '!';
      piece.append(badge);
    }
  }
}

function paintScore() {
  const count = state.found.length;
  select('cat-count').textContent = count;
  select('cat-total').textContent = `/ ${state.size}`;
  progress.setAttribute('aria-valuemax', state.size);
  progress.setAttribute('aria-valuenow', count);
  progress.style.setProperty('--progress', `${count / state.size * 100}%`);
  select('puzzle-index').textContent = `第 ${state.index + 1} / ${puzzles[state.size].length} 题`;
  select('hint').disabled = state.phase !== 'playing';
  select('reveal').disabled = state.phase !== 'playing';
  sizeMenu.value = state.size;
  zoom.hidden = state.size < 9;
}

function renderBoard() {
  activeCell = 0;
  cells = [];
  board.style.setProperty('--size', state.size);
  board.dataset.size = state.size;
  board.classList.toggle('has-region-labels', state.size >= 9);
  board.setAttribute('aria-label', `${state.size}×${state.size} 找猫棋盘`);
  const fragment = document.createDocumentFragment();
  for (let row = 0; row < state.size; row++) {
    const rowElement = document.createElement('div');
    rowElement.className = 'board-row';
    rowElement.setAttribute('role', 'row');
    for (let column = 0; column < state.size; column++) {
      const index = row * state.size + column;
      const slot = document.createElement('div');
      slot.className = 'cell-slot';
      slot.setAttribute('role', 'gridcell');
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.dataset.cell = index;
      cell.dataset.region = puzzle.regions[index];
      cell.tabIndex = index === activeCell ? 0 : -1;
      const piece = document.createElement('span');
      piece.className = 'piece';
      cell.append(piece);
      if (state.size >= 9) {
        const chip = document.createElement('span');
        chip.className = 'region-chip';
        chip.setAttribute('aria-hidden', 'true');
        chip.textContent = puzzle.regions[index] + 1;
        cell.append(chip);
      }
      slot.append(cell);
      rowElement.append(slot);
      cells.push(cell);
      paintCell(index);
    }
    fragment.append(rowElement);
  }
  board.replaceChildren(fragment);
  paintScore();
  updateTimer();
}

function setActive(cell, focus = false) {
  cells[activeCell].tabIndex = -1;
  activeCell = cell;
  cells[cell].tabIndex = 0;
  if (focus) cells[cell].focus();
}

function clearWrong() {
  clearTimeout(wrongTimeout);
  const last = wrongCell;
  wrongCell = -1;
  if (last >= 0) paintCell(last);
  wrongNotice.textContent = '';
}

function markCell(cell, now) {
  if (!Object.hasOwn(state.marks, cell)) {
    state.marks[cell] = now;
  } else if (now - state.marks[cell] >= clearMarkMs) {
    delete state.marks[cell];
  } else {
    return;
  }
  clearWrong();
  paintCell(cell);
  save();
}

function cellAtPoint(x, y) {
  const tile = document.elementFromPoint(x, y)?.closest('[data-cell]');
  return tile && board.contains(tile) ? Number(tile.dataset.cell) : -1;
}

function markAlongDrag(drag, x, y) {
  const dx = x - drag.x;
  const dy = y - drag.y;
  const samples = Math.max(1, Math.ceil(Math.hypot(dx, dy) / drag.step));
  const traversed = new Set();
  for (let sample = 0; sample <= samples; sample++) {
    const cell = cellAtPoint(drag.x + dx * sample / samples, drag.y + dy * sample / samples);
    if (cell >= 0) traversed.add(cell);
  }

  const now = Date.now();
  let changed = false;
  for (const cell of traversed) {
    if (state.found.includes(cell) || Object.hasOwn(state.marks, cell)) continue;
    state.marks[cell] = now;
    paintCell(cell);
    changed = true;
  }
  if (changed) save();
}

board.addEventListener('pointerdown', event => {
  if (!event.isPrimary) {
    gesture = null;
    pendingTap = null;
    return;
  }
  const tile = event.target.closest('[data-cell]');
  if (event.button !== 0 || !tile) return;
  const panning = boardScroll.classList.contains('is-panning');
  if (!panning && state.phase !== 'playing') return;
  gesture = { id: event.pointerId, cell: Number(tile.dataset.cell), x: event.clientX, y: event.clientY,
    step: Math.max(3, tile.offsetWidth / 3), panning, started: false };
});

window.addEventListener('pointermove', event => {
  const drag = gesture;
  if (!drag || drag.id !== event.pointerId) return;
  const x = event.clientX;
  const y = event.clientY;
  if (!drag.started) {
    if (Math.hypot(x - drag.x, y - drag.y) < dragThreshold) return;
    drag.started = true;
    pendingTap = null;
    board.setPointerCapture(event.pointerId);
    if (!drag.panning) {
      clearWrong();
      startTimer();
    }
  }

  if (drag.panning) {
    boardScroll.scrollBy(drag.x - x, drag.y - y);
  } else if (state.phase === 'playing') {
    markAlongDrag(drag, x, y);
  }
  drag.x = x;
  drag.y = y;
});

function endGesture(event) {
  const drag = gesture;
  if (drag?.id !== event.pointerId) return;
  gesture = null;
  if (event.type === 'pointercancel' || drag.panning || state.phase !== 'playing') return;
  if (drag.started) {
    if (event.clientX !== drag.x || event.clientY !== drag.y) markAlongDrag(drag, event.clientX, event.clientY);
  } else if (cellAtPoint(event.clientX, event.clientY) === drag.cell) {
    tapCell(drag.cell, true);
  }
}

window.addEventListener('pointerup', endGesture);
window.addEventListener('pointercancel', endGesture);
board.addEventListener('contextmenu', event => event.preventDefault());
board.addEventListener('touchmove', event => {
  if (gesture?.started && event.touches.length === 1 && event.cancelable) event.preventDefault();
}, { passive: false });

function findCat(cell) {
  clearWrong();
  startTimer();
  if (!puzzle.cats.includes(cell)) {
    wrongCell = cell;
    paintCell(cell);
    wrongNotice.textContent = `找错啦 · ${cellLabel(cell)}没有猫`;
    wrongTimeout = setTimeout(clearWrong, 2400);
    save();
    return;
  }

  const previousHint = hintCell;
  hintCell = -1;
  if (previousHint >= 0 && previousHint !== cell) paintCell(previousHint);
  delete state.marks[cell];
  state.found.push(cell);
  if (state.found.length === state.size) {
    state.phase = 'won';
    pauseTimer();
    announce(`找到全部 ${state.size} 只小猫啦！`, 'win');
  } else {
    announce();
  }
  paintCell(cell, true);
  paintScore();
  save();
  if (state.phase === 'won') {
    select('success-copy').textContent = `${state.size}×${state.size} 棋盘 · 找齐 ${state.size} 只猫 · 用时 ${select('timer').textContent}`;
    const wonGame = state;
    // Let the finishing tap and the last cat animation finish before opening controls.
    setTimeout(() => {
      if (state === wonGame && !rules.open && !confirmDialog.open) successDialog.showModal();
    }, 350);
  }
}

function tapCell(cell, detectDoubleTap) {
  setActive(cell);
  if (state.found.includes(cell)) {
    pendingTap = null;
    return;
  }
  const now = performance.now();
  if (detectDoubleTap && pendingTap?.cell === cell && now - pendingTap.time <= doubleTapMs) {
    const previous = pendingTap.previous;
    if (previous === undefined) delete state.marks[cell];
    else state.marks[cell] = previous;
    pendingTap = null;
    findCat(cell);
    return;
  }

  startTimer();
  pendingTap = detectDoubleTap ? { cell, time: now, previous: state.marks[cell] } : null;
  markCell(cell, Date.now());
}

// Pointer releases handle physical taps. Click covers keyboard and assistive activation.
board.addEventListener('click', event => {
  if (event.detail !== 0 || state.phase !== 'playing') return;
  const tile = event.target.closest('[data-cell]');
  if (tile) tapCell(Number(tile.dataset.cell), false);
});

board.addEventListener('keydown', event => {
  const target = event.target.closest('[data-cell]');
  if (!target) return;
  const cell = Number(target.dataset.cell);
  const column = cell % state.size;
  const row = Math.floor(cell / state.size);
  const movement = {
    ArrowLeft: column > 0 ? -1 : 0,
    ArrowRight: column < state.size - 1 ? 1 : 0,
    ArrowUp: row > 0 ? -state.size : 0,
    ArrowDown: row < state.size - 1 ? state.size : 0
  };
  if (Object.hasOwn(movement, event.key)) {
    event.preventDefault();
    pendingTap = null;
    setActive(cell + movement[event.key], true);
  } else if ((event.key === 'Enter' && event.shiftKey) || (event.repeat && ['Enter', ' '].includes(event.key))) {
    event.preventDefault();
    if (!event.repeat && state.phase === 'playing' && !state.found.includes(cell)) {
      pendingTap = null;
      findCat(cell);
    }
  }
});

function giveHint() {
  if (state.phase !== 'playing') return;
  pendingTap = null;
  clearWrong();
  startTimer();
  const oldHint = hintCell;
  const move = CatLogic.nextMove(model, state.found);
  if (!move || move.impossible) {
    announce('暂时没有可验证的提示。', 'hint');
    return;
  }
  hintCell = move.cell;
  const reason = move.reason;
  let explanation = state.found.length ? '先排除与已找到的小猫冲突的格子。' : '';
  if (reason?.kind === 'blocked') {
    explanation = `${cellLabel(reason.cell)}与${unitLabel(reason.unit)}的每个候选格都冲突，可以排除。`;
  } else if (reason?.kind === 'contradiction') {
    explanation = `如果${cellLabel(reason.cell)}有猫，按规则排下去，${unitLabel(reason.unit)}就会没位置放猫。`;
  }
  announce(`${explanation}${unitLabel(move.unit)}只剩一个可放猫的位置。双击高亮格。`, 'hint');
  if (oldHint >= 0 && oldHint !== hintCell) paintCell(oldHint);
  paintCell(hintCell);
  showOnZoomedBoard(hintCell);
  save();
}

function showOnZoomedBoard(cell) {
  if (!boardScroll.classList.contains('is-zoomed')) return;
  const frame = boardScroll.getBoundingClientRect();
  const target = cells[cell].getBoundingClientRect();
  boardScroll.scrollBy({ left: target.left - frame.left - (frame.width - target.width) / 2,
    top: target.top - frame.top - (frame.height - target.height) / 2 });
}

function setZoom(enabled) {
  boardScroll.classList.toggle('is-zoomed', enabled);
  zoom.setAttribute('aria-pressed', String(enabled));
  zoom.querySelector('span').textContent = enabled ? '缩回棋盘' : '放大棋盘';
  panButton.hidden = !enabled;
  if (enabled) showOnZoomedBoard(activeCell);
  else setPanning(false);
}

function setPanning(enabled) {
  gesture = null;
  pendingTap = null;
  boardScroll.classList.toggle('is-panning', enabled);
  panButton.setAttribute('aria-pressed', String(enabled));
}

function loadGame(size, index) {
  clearWrong();
  if (state.size !== size) setZoom(false);
  state = freshGame(size, index);
  puzzle = puzzleFor(state);
  model = CatLogic.makeModel(size, puzzle.regions);
  activeSince = null;
  pendingTap = null;
  gesture = null;
  hintCell = -1;
  wrongCell = -1;
  announce();
  renderBoard();
  save();
}

function ask(title, copy, label, onConfirm) {
  pendingTap = null;
  confirmedAction = onConfirm;
  select('confirm-title').textContent = title;
  select('confirm-copy').textContent = copy;
  select('confirm-yes').textContent = label;
  confirmDialog.returnValue = '';
  confirmDialog.showModal();
}

function hasProgress() {
  return state.found.length > 0 || Object.keys(state.marks).length > 0 || state.phase !== 'playing';
}

function changePuzzle(size, index) {
  if (state.phase === 'playing' && hasProgress()) {
    ask('换一题？', '当前题目的标记和找猫进度会清空。', '换一题', () => loadGame(size, index));
  } else {
    loadGame(size, index);
  }
}

confirmDialog.addEventListener('close', () => {
  const action = confirmedAction;
  confirmedAction = null;
  if (confirmDialog.returnValue === 'yes') action?.();
});
select('help').addEventListener('click', () => {
  pendingTap = null;
  rules.showModal();
});
select('close-rules').addEventListener('click', () => rules.close());
select('rules-done').addEventListener('click', () => rules.close());
select('hint').addEventListener('click', giveHint);
select('restart').addEventListener('click', () => {
  const reset = () => loadGame(state.size, state.index);
  if (hasProgress() || elapsed() > 0) ask('重开这题？', '标记、找猫进度和计时都会清空。', '重开', reset);
  else reset();
});
select('reveal').addEventListener('click', () => {
  ask('揭晓答案？', '会显示这题所有小猫的位置，并结束本局。', '揭晓答案', () => {
    hintCell = -1;
    clearWrong();
    state.phase = 'revealed';
    pauseTimer();
    cells.forEach((_, index) => paintCell(index));
    paintScore();
    announce('答案已揭晓。紫边格子是还没找到的小猫。', 'hint');
    save();
  });
});
function nextPuzzle() {
  changePuzzle(state.size, (state.index + 1) % puzzles[state.size].length);
}

select('next').addEventListener('click', nextPuzzle);
select('success-close').addEventListener('click', () => successDialog.close());
select('success-next').addEventListener('click', () => {
  successDialog.close();
  nextPuzzle();
  select('next').focus({ preventScroll: true });
});
sizeMenu.addEventListener('change', () => {
  const size = Number(sizeMenu.value);
  sizeMenu.value = state.size;
  if (size !== state.size) changePuzzle(size, 0);
});
zoom.addEventListener('click', () => setZoom(zoom.getAttribute('aria-pressed') === 'false'));
panButton.addEventListener('click', () => setPanning(panButton.getAttribute('aria-pressed') === 'false'));

window.setInterval(() => {
  if (activeSince !== null) updateTimer();
}, 250);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pendingTap = null;
    gesture = null;
    pauseTimer();
    save();
  } else if (state.phase === 'playing' && state.elapsed > 0) {
    startTimer();
  }
});
window.addEventListener('pagehide', save);

renderBoard();
if (state.phase === 'won') announce(`找到全部 ${state.size} 只小猫啦！`, 'win');
if (state.phase === 'revealed') announce('答案已揭晓。紫边格子是还没找到的小猫。', 'hint');
if (state.phase === 'playing' && state.elapsed > 0 && !document.hidden) startTimer();

if ('serviceWorker' in navigator && ['http:', 'https:'].includes(location.protocol)) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
