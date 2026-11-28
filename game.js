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
const lossDialog = select('loss');
const levelPicker = select('level-picker');
const hintPanel = select('hint-panel');
const storageKey = 'maomao-sudoku-v2';
const doubleTapMs = 350;
const clearMarkMs = 2000;
const dragThreshold = 7;
const regionNames = ['金黄', '翡翠绿', '薰衣草紫', '橘橙', '湖蓝', '玫瑰粉', '青蓝', '青柠绿', '珊瑚红', '靛蓝', '焦糖棕', '兰花紫'];

function freshGame(size, index) {
  return { size, index, marks: {}, found: [], elapsed: 0, mistakes: 0, phase: 'playing' };
}

function lifeLimit(size) {
  return 2 + Math.floor((size - 5) / 2);
}

function readStored(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function validLevel(size, index) {
  return Number.isInteger(size) && Number.isInteger(index) && Boolean(puzzles[size]?.[index]);
}

function levelKey(size, index) {
  return `${size}:${index}`;
}

const previous = readStored('maomao-sudoku-v1');
const savedSession = readStored(storageKey);
const session = {
  livesEnabled: savedSession?.livesEnabled !== false,
  lastBySize: { ...savedSession?.lastBySize },
  progress: { ...savedSession?.progress }
};
const levelRecords = new Map();
let storedSessionJson;

function randomLevelIndex(size, except = -1) {
  const others = puzzles[size].map((_, index) => index).filter(index => index !== except);
  const unplayed = others.filter(index => !session.progress[levelKey(size, index)]);
  const unfinished = others.filter(index => session.progress[levelKey(size, index)] !== 'won');
  const choices = unplayed.length ? unplayed : unfinished.length ? unfinished : others;
  return choices[Math.floor(Math.random() * choices.length)];
}

function puzzleFor(game) {
  const puzzle = puzzles[game.size][game.index];
  return {
    regions: CatLogic.decode(puzzle.regions),
    cats: CatLogic.decode(puzzle.cats).map((column, row) => row * game.size + column)
  };
}

function restore(size, index) {
  const key = levelKey(size, index);
  const legacy = previous?.size === size && previous?.index === index ? previous : null;
  const stored = levelRecords.get(key) ?? readStored(`${storageKey}:${key}`) ?? legacy;
  const game = freshGame(size, index);
  if (!stored) return game;
  const { cats } = puzzleFor(game);
  if (Array.isArray(stored.found)) game.found = cats.filter(cell => stored.found.includes(cell));
  if (stored.marks && typeof stored.marks === 'object') {
    for (const [cell, time] of Object.entries(stored.marks)) {
      if (/^(0|[1-9]\d*)$/.test(cell) && Number(cell) < size ** 2 && Number.isFinite(time) && !game.found.includes(Number(cell))) {
        game.marks[cell] = Math.min(time, Date.now());
      }
    }
  }
  if (Number.isFinite(stored.elapsed)) game.elapsed = Math.max(0, stored.elapsed);
  if (Number.isInteger(stored.mistakes)) game.mistakes = Math.min(lifeLimit(size), Math.max(0, stored.mistakes));
  if (game.found.length === size) game.phase = 'won';
  else if (stored.phase === 'revealed') game.phase = 'revealed';
  else if (session.livesEnabled && game.mistakes >= lifeLimit(size)) game.phase = 'lost';
  return game;
}

function openingGame() {
  const savedLevel = validLevel(savedSession?.size, savedSession?.index) ? savedSession : previous;
  if (!validLevel(savedLevel?.size, savedLevel?.index)) return freshGame(6, randomLevelIndex(6));
  const last = restore(savedLevel.size, savedLevel.index);
  if (last.phase === 'lost' || (last.phase === 'playing' && (hasProgress(last) || last.elapsed > 0))) return last;

  let recent = null;
  for (const [key, status] of Object.entries(session.progress)) {
    if (status !== 'progress') continue;
    const [size, index] = key.split(':').map(Number);
    if (!validLevel(size, index)) continue;
    const record = readStored(`${storageKey}:${key}`);
    if (record?.phase === 'playing' && Number.isFinite(record.updatedAt) && (!recent || record.updatedAt > recent.updatedAt)) {
      recent = { size, index, updatedAt: record.updatedAt };
    }
  }
  return recent ? restore(recent.size, recent.index) : restore(last.size, randomLevelIndex(last.size, last.index));
}

let state = openingGame();
let puzzle = puzzleFor(state);
let model = CatLogic.makeModel(state.size, puzzle.regions);
let cells = [];
let activeCell = 0;
let pendingTap = null;
let gesture = null;
let hintPlan = null;
let hintStep = 0;
let hintCell = -1;
let hintSources = new Set();
let hintRemoved = new Set();
let hintExcluded = new Set();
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
  const key = levelKey(state.size, state.index);
  const snapshot = { ...state, elapsed: elapsed(), updatedAt: Date.now() };
  levelRecords.set(key, snapshot);
  session.lastBySize[state.size] = state.index;
  if (state.phase === 'won') session.progress[key] = 'won';
  else if (session.progress[key] !== 'won') {
    if (hasProgress() || snapshot.elapsed > 0) session.progress[key] = 'progress';
    else delete session.progress[key];
  }
  try {
    localStorage.setItem(`${storageKey}:${key}`, JSON.stringify(snapshot));
    const metadata = JSON.stringify({ ...session, size: state.size, index: state.index });
    if (metadata !== storedSessionJson) {
      localStorage.setItem(storageKey, metadata);
      storedSessionJson = metadata;
    }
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
  return `${regionNames[region]}区域`;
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
  cell.classList.toggle('hint-source', hintSources.has(index));
  cell.classList.toggle('hint-removed', hintRemoved.has(index));
  cell.classList.toggle('hint-excluded', hintExcluded.has(index));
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
    if (wrongCell === index) piece.append(select('miss-template').content.cloneNode(true));
  }
}

function paintLives(lostHeart = false) {
  select('life-toggle').setAttribute('aria-checked', String(session.livesEnabled));
  const hearts = select('life-hearts');
  hearts.hidden = !session.livesEnabled;
  if (hearts.hidden) return;
  const max = lifeLimit(state.size);
  const remaining = max - state.mistakes;
  const icons = Array.from({ length: max }, (_, index) => {
    const icon = select('heart-template').content.firstElementChild.cloneNode(true);
    icon.classList.toggle('is-empty', index >= remaining);
    icon.classList.toggle('just-lost', lostHeart && index === remaining);
    return icon;
  });
  hearts.replaceChildren(...icons);
  hearts.setAttribute('aria-label', `剩余 ${remaining} 颗心，共 ${max} 颗`);
}

function paintScore(lostHeart = false) {
  const count = state.found.length;
  select('cat-count').textContent = count;
  select('cat-total').textContent = `/ ${state.size}`;
  progress.setAttribute('aria-valuemax', state.size);
  progress.setAttribute('aria-valuenow', count);
  progress.style.setProperty('--progress', `${count / state.size * 100}%`);
  select('puzzle-index').textContent = `第 ${state.index + 1} / ${puzzles[state.size].length} 关`;
  select('hint').disabled = state.phase !== 'playing';
  select('reveal').disabled = state.phase === 'won' || state.phase === 'revealed';
  sizeMenu.value = state.size;
  zoom.hidden = state.size < 9;
  paintLives(lostHeart);
}

function renderBoard() {
  activeCell = 0;
  cells = [];
  board.style.setProperty('--size', state.size);
  board.dataset.size = state.size;
  board.classList.toggle('is-dense', state.size >= 8);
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
  wrongNotice.hidden = true;
  select('wrong-message').textContent = '';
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
    if (session.livesEnabled) {
      state.mistakes++;
      if (state.mistakes >= lifeLimit(state.size)) endForLoss();
      paintScore(true);
    }
    select('wrong-message').textContent = `${cellLabel(cell)}没有猫${session.livesEnabled ? ' · 扣 1 颗心' : ''}`;
    wrongNotice.hidden = false;
    wrongTimeout = setTimeout(clearWrong, 2400);
    save();
    return;
  }

  clearHint();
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
      if (state === wonGame && !document.querySelector('dialog[open]')) successDialog.showModal();
    }, 350);
  }
}

function endForLoss() {
  state.phase = 'lost';
  clearHint();
  pauseTimer();
  announce('生命用完了。重开可补满，关闭生命值可继续练习。', 'loss');
  const lostGame = state;
  setTimeout(() => {
    if (state === lostGame && state.phase === 'lost' && !document.querySelector('dialog[open]')) lossDialog.showModal();
  }, 380);
}

function setLivesEnabled(enabled) {
  pendingTap = null;
  session.livesEnabled = enabled;
  if (!enabled && state.phase === 'lost') {
    state.phase = 'playing';
    clearWrong();
    announce();
    startTimer();
  } else if (enabled && state.phase === 'playing' && state.mistakes >= lifeLimit(state.size)) {
    endForLoss();
  }
  paintScore();
  save();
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

const conflictNames = { row: '同一行', column: '同一列', region: '同一色区', adjacent: '相邻（含对角）' };

function hintDescription(step) {
  switch (step.kind) {
    case 'prune': {
      const lists = Object.entries(step.groups).filter(([, removed]) => removed.length).map(([rule, removed]) =>
        `${conflictNames[rule]}：${removed.map(cellLabel).join('、')}。`);
      return {
        title: step.hypothetical ? '沿着假设排除冲突' : '从已经找到的猫开始',
        copy: `${cellLabel(step.cat)}${step.hypothetical ? '暂时视为有猫' : '已经有猫'}。同行、同列、同色区与周围八格都不能再放猫，本步排除 ${step.removed.length} 格。`,
        lists
      };
    }
    case 'blocked':
      return {
        title: step.hypothetical ? '在假设下排除冲突格' : '排除和所有候选都冲突的格子',
        copy: `${unitLabel(step.unit)}一定要有一只猫，还剩 ${step.candidates.length} 个候选（紫框）。粉色虚线框里的每个格子都与这些候选逐一冲突，可以排除。`,
        lists: step.removed.map(cell => `${cellLabel(cell)}：${step.candidates.map(candidate =>
          `与${cellLabel(candidate)}${conflictNames[CatLogic.conflictRule(model, cell, candidate)]}`).join('，')}。`)
      };
    case 'assume':
      return { title: '临时验证一种摆法', copy: `先假设${cellLabel(step.cell)}有猫。接下来按相同规则推理，检查这个假设能否成立。` };
    case 'contradiction':
      return { title: '假设导致矛盾', copy: `刚才的推理让${unitLabel(step.unit)}一个候选都没有，但这里必须有一只猫。因此排除原先假设的${cellLabel(step.cell)}，撤回其余临时标记。` };
    default:
      return {
        title: step.hypothetical ? '假设下只剩一个候选' : '确定下一只小猫的位置',
        copy: `${unitLabel(step.unit)}必须有一只猫，只剩${cellLabel(step.cell)}。${step.hypothetical ? '先按这个结果继续验证假设。' : '双击高亮的格子确认。'}`
      };
  }
}

function paintHint() {
  const steps = hintPlan.steps;
  const step = steps[hintStep];
  const previous = new Set();
  let hypothetical = new Set();
  for (const completed of steps.slice(0, hintStep)) {
    if (completed.kind === 'assume' || completed.kind === 'contradiction') hypothetical = new Set();
    for (const cell of completed.removed ?? []) (completed.hypothetical ? hypothetical : previous).add(cell);
  }
  hintExcluded = new Set([...previous, ...hypothetical]);
  hintSources = new Set(step.candidates ?? (step.kind === 'contradiction' ? step.unit.cells : [step.cat ?? step.cell]));
  hintRemoved = new Set(step.removed ?? []);
  hintCell = step.kind === 'forced' && !step.hypothetical ? step.cell : -1;
  cells.forEach((_, cell) => paintCell(cell));

  const { title, copy, lists = [] } = hintDescription(step);
  select('hint-step-count').textContent = `${hintStep + 1} / ${steps.length}`;
  select('hint-step-title').textContent = title;
  select('hint-step-copy').textContent = copy;
  const details = select('hint-details');
  details.open = false;
  details.hidden = !lists.length;
  select('hint-details-list').replaceChildren(...lists.map(text => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  select('hint-prev').disabled = hintStep === 0;
  select('hint-next').disabled = hintStep === steps.length - 1;
  hintPanel.hidden = false;
  showOnZoomedBoard(step.cell ?? step.cat ?? step.candidates[0]);
}

function clearHint() {
  if (!hintPlan) return;
  hintPlan = null;
  hintCell = -1;
  hintSources.clear();
  hintRemoved.clear();
  hintExcluded.clear();
  hintPanel.hidden = true;
  cells.forEach((_, cell) => paintCell(cell));
}

function giveHint() {
  if (state.phase !== 'playing') return;
  pendingTap = null;
  clearWrong();
  startTimer();
  if (!hintPlan) {
    hintPlan = CatLogic.explainNext(model, state.found);
    if (!hintPlan) {
      announce('暂时没有可验证的提示。', 'hint');
      return;
    }
    hintStep = 0;
    paintHint();
  }
  hintPanel.scrollIntoView({ block: 'nearest' });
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

function loadGame(size, index, restart = false) {
  if (!restart && state.size === size && state.index === index) return;
  if (!restart) save();
  clearWrong();
  clearHint();
  if (state.size !== size) setZoom(false);
  state = restart ? freshGame(size, index) : restore(size, index);
  puzzle = puzzleFor(state);
  model = CatLogic.makeModel(size, puzzle.regions);
  activeSince = null;
  pendingTap = null;
  gesture = null;
  renderBoard();
  showPhaseFeedback();
  if (state.phase === 'playing' && state.elapsed > 0 && !document.hidden) startTimer();
  save();
}

function showPhaseFeedback() {
  if (state.phase === 'won') announce(`找到全部 ${state.size} 只小猫啦！`, 'win');
  else if (state.phase === 'revealed') announce('答案已揭晓。紫边格子是还没找到的小猫。', 'hint');
  else if (state.phase === 'lost') announce('生命用完了。重开可补满，关闭生命值可继续练习。', 'loss');
  else announce();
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

function hasProgress(game = state) {
  return game.found.length > 0 || Object.keys(game.marks).length > 0 || game.mistakes > 0 || game.phase !== 'playing';
}

function showLevels() {
  pendingTap = null;
  save();
  const grid = select('level-grid');
  const count = puzzles[state.size].length;
  const fragment = document.createDocumentFragment();
  let wins = 0;
  for (let index = 0; index < count; index++) {
    const phase = session.progress[levelKey(state.size, index)];
    if (phase === 'won') wins++;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'level-button';
    button.dataset.level = index;
    if (phase) button.dataset.phase = phase;
    if (index === state.index) button.setAttribute('aria-current', 'true');
    button.setAttribute('aria-label', `第 ${index + 1} 关，${phase === 'won' ? '已通关' : phase === 'progress' ? '有进度' : '未开始'}`);
    button.textContent = index + 1;
    fragment.append(button);
  }
  select('level-summary').textContent = `${state.size}×${state.size} · 已通关 ${wins} / ${count}`;
  grid.replaceChildren(fragment);
  levelPicker.showModal();
  const current = grid.querySelector('[aria-current="true"]');
  current.focus({ preventScroll: true });
  current.scrollIntoView({ block: 'nearest' });
}

function randomLevel() {
  if (levelPicker.open) levelPicker.close();
  loadGame(state.size, randomLevelIndex(state.size, state.index));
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
select('hint-close').addEventListener('click', () => {
  clearHint();
  select('hint').focus({ preventScroll: true });
});
select('hint-prev').addEventListener('click', () => {
  hintStep--;
  paintHint();
});
select('hint-next').addEventListener('click', () => {
  hintStep++;
  paintHint();
});
select('restart').addEventListener('click', () => {
  const reset = () => loadGame(state.size, state.index, true);
  if (hasProgress() || elapsed() > 0) ask('重开本关？', '清空本局标记、找猫进度和计时，并补满生命。', '重开', reset);
  else reset();
});
select('reveal').addEventListener('click', () => {
  ask('揭晓答案？', '会显示本关所有小猫的位置，并结束本局。', '揭晓答案', () => {
    clearHint();
    clearWrong();
    state.phase = 'revealed';
    pauseTimer();
    cells.forEach((_, index) => paintCell(index));
    paintScore();
    announce('答案已揭晓。紫边格子是还没找到的小猫。', 'hint');
    save();
  });
});
select('life-toggle').addEventListener('click', () => setLivesEnabled(!session.livesEnabled));
select('loss-retry').addEventListener('click', () => {
  lossDialog.close();
  loadGame(state.size, state.index, true);
});
select('loss-practice').addEventListener('click', () => {
  lossDialog.close();
  setLivesEnabled(false);
});
select('pick-level').addEventListener('click', showLevels);
select('level-close').addEventListener('click', () => levelPicker.close());
select('level-random').addEventListener('click', randomLevel);
select('level-grid').addEventListener('click', event => {
  const button = event.target.closest('[data-level]');
  if (!button) return;
  levelPicker.close();
  loadGame(state.size, Number(button.dataset.level));
});
select('next').addEventListener('click', randomLevel);
select('success-close').addEventListener('click', () => successDialog.close());
select('success-next').addEventListener('click', () => {
  successDialog.close();
  randomLevel();
  select('next').focus({ preventScroll: true });
});
sizeMenu.addEventListener('change', () => {
  const size = Number(sizeMenu.value);
  sizeMenu.value = state.size;
  if (size !== state.size) {
    const index = session.lastBySize[size];
    loadGame(size, validLevel(size, index) ? index : randomLevelIndex(size));
  }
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
showPhaseFeedback();
if (state.phase === 'playing' && state.elapsed > 0 && !document.hidden) startTimer();
save();

if ('serviceWorker' in navigator && ['http:', 'https:'].includes(location.protocol)) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
