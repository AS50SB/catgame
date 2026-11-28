'use strict';

const CatLogic = (() => {
  const symbols = '0123456789ab';
  const decode = text => [...text].map(symbol => symbols.indexOf(symbol));
  const encode = values => values.map(value => symbols[value]).join('');

  function makeModel(size, regions) {
    const length = size ** 2;
    const units = ['region', 'row', 'column'].flatMap(kind =>
      Array.from({ length: size }, (_, index) => ({ kind, index, cells: [] })));
    const rows = regions.map((_, cell) => Math.floor(cell / size));
    const columns = regions.map((_, cell) => cell % size);
    const conflicts = Array.from({ length }, () => new Uint8Array(length));

    for (let cell = 0; cell < length; cell++) {
      units[regions[cell]].cells.push(cell);
      units[size + rows[cell]].cells.push(cell);
      units[size * 2 + columns[cell]].cells.push(cell);
      for (let other = 0; other < cell; other++) {
        const rowDistance = Math.abs(rows[cell] - rows[other]);
        const columnDistance = Math.abs(columns[cell] - columns[other]);
        const conflict = regions[cell] === regions[other] || rowDistance === 0 || columnDistance === 0 ||
          (rowDistance <= 1 && columnDistance <= 1);
        conflicts[cell][other] = conflicts[other][cell] = Number(conflict);
      }
    }
    return { size, length, units, conflicts };
  }

  function place(model, active, cat) {
    for (let cell = 0; cell < model.length; cell++) {
      if (model.conflicts[cat][cell]) active[cell] = 0;
    }
  }

  // A cell must be compatible with at least one candidate in every unit.
  // If it conflicts with all candidates of a unit, it can safely be removed.
  function basic(model, active, placed, reasons) {
    while (true) {
      const candidates = model.units.map(unit => unit.cells.filter(cell => active[cell]));
      const empty = candidates.findIndex(list => list.length === 0);
      if (empty >= 0) return { impossible: model.units[empty] };
      const single = candidates.findIndex(list => list.length === 1 && !placed.has(list[0]));
      if (single >= 0) {
        const unit = model.units[single];
        const cell = candidates[single][0];
        const removal = reasons && [...unit.cells].reverse().find(removed => reasons.has(removed));
        return { cell, unit, reason: reasons?.get(removal) };
      }

      let changed = false;
      for (let cell = 0; cell < model.length; cell++) {
        if (!active[cell] || placed.has(cell)) continue;
        const conflicts = model.conflicts[cell];
        const blocking = candidates.findIndex(list => list.every(other => conflicts[other]));
        if (blocking === -1) continue;
        active[cell] = 0;
        reasons?.set(cell, { kind: 'blocked', cell, unit: model.units[blocking] });
        changed = true;
      }
      if (!changed) return null;
    }
  }

  function propagate(model, active, placed) {
    while (true) {
      const step = basic(model, active, placed);
      if (!step || step.impossible) return step?.impossible;
      placed.add(step.cell);
      place(model, active, step.cell);
    }
  }

  // One temporary assumption is allowed for a proof by contradiction.
  // A branch only contributes an elimination if propagation proves it impossible.
  function deduction(model, active, placed, advanced, reasons) {
    while (true) {
      const step = basic(model, active, placed, reasons);
      if (step || !advanced) return step;
      let eliminated = false;
      for (let cell = 0; cell < model.length; cell++) {
        if (!active[cell] || placed.has(cell)) continue;
        const branch = active.slice();
        place(model, branch, cell);
        const impossible = propagate(model, branch, new Set([...placed, cell]));
        if (!impossible) continue;
        active[cell] = 0;
        reasons?.set(cell, { kind: 'contradiction', cell, unit: impossible });
        eliminated = true;
      }
      if (!eliminated) return null;
    }
  }

  function nextMove(model, found, advanced = true) {
    const active = new Uint8Array(model.length).fill(1);
    for (const cat of found) place(model, active, cat);
    return deduction(model, active, new Set(found), advanced, new Map());
  }

  function solve(model, advanced = false) {
    const active = new Uint8Array(model.length).fill(1);
    const placed = new Set();
    while (placed.size < model.size) {
      const step = deduction(model, active, placed, advanced);
      if (!step || step.impossible) return null;
      placed.add(step.cell);
      place(model, active, step.cell);
    }
    return [...placed].sort((a, b) => a - b);
  }

  return { encode, decode, makeModel, nextMove, solve };
})();

if (typeof module !== 'undefined') module.exports = CatLogic;
