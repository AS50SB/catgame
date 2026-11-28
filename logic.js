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
    return { size, length, units, conflicts, rows, columns, regions };
  }

  function conflictRule(model, cat, cell) {
    if (model.rows[cat] === model.rows[cell]) return 'row';
    if (model.columns[cat] === model.columns[cell]) return 'column';
    if (model.regions[cat] === model.regions[cell]) return 'region';
    return 'adjacent';
  }

  function place(model, active, cat, trace, hypothetical = false) {
    const groups = trace && { row: [], column: [], region: [], adjacent: [] };
    for (let cell = 0; cell < model.length; cell++) {
      if (!active[cell] || !model.conflicts[cat][cell]) continue;
      active[cell] = 0;
      if (groups) groups[conflictRule(model, cat, cell)].push(cell);
    }
    if (!groups) return;
    const removed = Object.values(groups).flat();
    if (removed.length) trace.push({ kind: 'prune', cat, groups, removed, hypothetical });
  }

  // A cell must be compatible with at least one candidate in every unit.
  // If it conflicts with all candidates of a unit, it can safely be removed.
  function basic(model, active, placed, trace, hypothetical = false) {
    while (true) {
      const candidates = model.units.map(unit => unit.cells.filter(cell => active[cell]));
      const empty = candidates.findIndex(list => list.length === 0);
      if (empty >= 0) return { impossible: model.units[empty] };
      const single = candidates.findIndex(list => list.length === 1 && !placed.has(list[0]));
      if (single >= 0) return { kind: 'forced', cell: candidates[single][0], unit: model.units[single], hypothetical };

      const removed = [];
      let source = -1;
      for (let cell = 0; cell < model.length; cell++) {
        if (!active[cell] || placed.has(cell)) continue;
        const conflicts = model.conflicts[cell];
        const blocking = candidates.findIndex(list => list.every(other => conflicts[other]));
        if (blocking === -1 || (trace && source !== -1 && blocking !== source)) continue;
        active[cell] = 0;
        removed.push(cell);
        source = blocking;
      }
      if (!removed.length) return null;
      trace?.push({ kind: 'blocked', unit: model.units[source], candidates: candidates[source], removed, hypothetical });
    }
  }

  function propagate(model, active, placed, trace) {
    while (true) {
      const step = basic(model, active, placed, trace, true);
      if (!step || step.impossible) return step?.impossible;
      trace?.push(step);
      placed.add(step.cell);
      place(model, active, step.cell, trace, true);
    }
  }

  // One temporary assumption is allowed for a proof by contradiction.
  // A branch only contributes an elimination if propagation proves it impossible.
  function deduction(model, active, placed, advanced, trace) {
    while (true) {
      const step = basic(model, active, placed, trace);
      if (step || !advanced) return step;
      let eliminated = false;
      for (let cell = 0; cell < model.length; cell++) {
        if (!active[cell] || placed.has(cell)) continue;
        const branch = active.slice();
        const branchTrace = trace && [];
        place(model, branch, cell, branchTrace, true);
        const impossible = propagate(model, branch, new Set([...placed, cell]), branchTrace);
        if (!impossible) continue;
        active[cell] = 0;
        trace?.push({ kind: 'assume', cell, hypothetical: true }, ...branchTrace,
          { kind: 'contradiction', cell, unit: impossible, removed: [cell] });
        eliminated = true;
      }
      if (!eliminated) return null;
    }
  }

  function nextMove(model, found, advanced = true) {
    const active = new Uint8Array(model.length).fill(1);
    for (const cat of found) place(model, active, cat);
    return deduction(model, active, new Set(found), advanced);
  }

  function explainNext(model, found) {
    const active = new Uint8Array(model.length).fill(1);
    const steps = [];
    for (const cat of found) place(model, active, cat, steps);
    const move = deduction(model, active, new Set(found), true, steps);
    if (!move || move.impossible) return null;
    steps.push(move);
    return { cell: move.cell, steps };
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

  return { encode, decode, makeModel, conflictRule, nextMove, explainNext, solve };
})();

if (typeof module !== 'undefined') module.exports = CatLogic;
