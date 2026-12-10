/**
 * Hints that coach instead of giving the answer. A hint never fills a cell and never says which value belongs where.
 * - If something on the board cannot be part of the solution, the hint points at the area it is in ("something here is off").
 * - Otherwise it points at the place with the most to learn next and says why, in words.
 */
import { PuzzleGameId } from '../catalog';
import { boxOf, boxShape, sizeOf, SudokuPuzzle } from '../sudoku/engine';
import { BOOKLET_RULES, hasRegions } from '../sudoku/booklet-rules.mjs';
import * as queens from '../queens/engine';
import * as tango from '../tango/engine';
import * as zip from '../zip/engine';
import * as patches from '../patches/engine';
import { patchOptions, solvePatches, solveQueens, solveSudoku, solveTango, solveZip, sudokuCandidates } from './solvers';

export interface Hint {
  /** 'mistake': something placed is wrong. 'nudge': where to look next. 'done': nothing left to hint. 'none': could not work one out. */
  kind: 'mistake' | 'nudge' | 'done' | 'none';
  /** Cells to light up (a row, a rectangle, a handful of cells...). */
  cells: number[];
  title: string;
  text: string;
  /** The one cell the hint is about (lit strongly; the other cells are context), and what belongs in it (shown right on the cell). */
  focus?: number;
  mark?: string;
}

const line = (n: number, kind: 'row' | 'col', index: number): number[] => Array.from({ length: n }, (_, k) => (kind === 'row' ? index * n + k : k * n + index));

const done: Hint = { kind: 'done', cells: [], title: 'Nothing to hint', text: 'The board is already complete.' };
const none: Hint = { kind: 'none', cells: [], title: 'No hint found', text: 'Try the Check button, or undo your last few moves.' };

/** A puzzle's solution only depends on the puzzle, so it is worked out once (a big board can take a third of a second, and the board is checked after every move). */
const once = <P extends object, R>(fn: (p: P) => R): ((p: P) => R) => {
  const seen = new WeakMap<P, R>();
  return (p) => {
    if (!seen.has(p)) seen.set(p, fn(p));
    return seen.get(p) as R;
  };
};
const queensSolution = once(solveQueens);
const tangoSolution = once(solveTango);
const sudokuSolution = once((p: SudokuPuzzle) => solveSudoku([...p.givens].map(Number), p));
const zipSolution = once(solveZip);
const patchesSolution = once(solvePatches);

export function hintFor(game: PuzzleGameId, puzzle: unknown, state: unknown): Hint {
  switch (game) {
    case 'queens':
      return queensHint(puzzle as queens.QueensPuzzle, state as queens.QueensCell[]);
    case 'tango':
      return tangoHint(puzzle as tango.TangoPuzzle, state as tango.TangoCell[]);
    case 'sudoku':
      return sudokuHint(puzzle as SudokuPuzzle, state as number[]);
    case 'zip':
      return zipHint(puzzle as zip.ZipPuzzle, state as zip.ZipPath);
    case 'patches':
      return patchesHint(puzzle as patches.PatchesPuzzle, state as patches.Rect[]);
  }
}

/**
 * The hint the player gets when they ask: one concrete step. It lights up the exact cell, says what belongs there (or that what is
 * there is wrong) and gives the reason in plain words. If something placed is wrong it points at that first. Null when the board is
 * finished or cannot be solved.
 */
export function revealFor(game: PuzzleGameId, puzzle: unknown, state: unknown): Hint | null {
  const first = hintFor(game, puzzle, state);
  if (first.kind === 'done' || first.kind === 'none') return null;
  switch (game) {
    case 'queens':
      return queensReveal(puzzle as queens.QueensPuzzle, state as queens.QueensCell[]);
    case 'tango':
      return tangoReveal(puzzle as tango.TangoPuzzle, state as tango.TangoCell[]);
    case 'sudoku':
      return sudokuReveal(puzzle as SudokuPuzzle, state as number[]);
    case 'zip':
      return zipReveal(puzzle as zip.ZipPuzzle, state as zip.ZipPath);
    case 'patches':
      return patchesReveal(puzzle as patches.PatchesPuzzle, state as patches.Rect[]);
  }
}

function queensReveal(p: queens.QueensPuzzle, board: queens.QueensCell[]): Hint | null {
  const sol = queensSolution(p);
  if (!sol) return null;
  const n = p.size;
  for (let r = 0; r < n; r++) {
    const idx = r * n + sol[r];
    for (let c = 0; c < n; c++)
      if (board[r * n + c] === queens.QUEEN && c !== sol[r] && !queens.isGiven(p, r * n + c))
        return { kind: 'mistake', cells: line(n, 'row', r), focus: r * n + c, mark: '✕', title: 'This queen is wrong', text: `Take this queen off (row ${r + 1}). It may look fine, but the puzzle cannot be finished with it.` };
    if (board[idx] === queens.MARK) return { kind: 'mistake', cells: line(n, 'row', r), focus: idx, mark: '♛', title: 'This ✕ is wrong', text: `Clear this ✕. Row ${r + 1} needs its queen right here.` };
  }
  const queensAt: number[] = [];
  board.forEach((v, i) => v === queens.QUEEN && queensAt.push(i));
  const free = (i: number): boolean => {
    if (board[i] === queens.MARK || board[i] === queens.QUEEN) return false;
    const r = Math.floor(i / n);
    const c = i % n;
    return !queensAt.some((q) => {
      const qr = Math.floor(q / n);
      const qc = q % n;
      return qr === r || qc === c || p.regions[q] === p.regions[i] || (Math.abs(qr - r) <= 1 && Math.abs(qc - c) <= 1);
    });
  };
  const groups: { cells: number[]; label: string }[] = [];
  for (let k = 0; k < n; k++) {
    groups.push({ cells: line(n, 'row', k), label: `row ${k + 1}` }, { cells: line(n, 'col', k), label: `column ${k + 1}` });
    groups.push({ cells: p.regions.map((v, i) => (v === k ? i : -1)).filter((i) => i >= 0), label: 'this colour' });
  }
  for (const g of groups) {
    if (g.cells.some((i) => board[i] === queens.QUEEN)) continue;
    const open = g.cells.filter(free);
    if (open.length === 1)
      return { kind: 'nudge', cells: g.cells, focus: open[0], mark: '♛', title: 'A queen goes here', text: `In ${g.label}, every other cell is ruled out by a queen's row, column, colour or neighbours. This is the only one left, so put a queen here.` };
  }
  // No cell is forced by the simple rules: take the row with the fewest cells left and give the answer for it.
  let best = -1;
  let bestOpen = 99;
  for (let r = 0; r < n; r++) {
    if (board[r * n + sol[r]] === queens.QUEEN) continue;
    const open = line(n, 'row', r).filter(free).length;
    if (open < bestOpen) (best = r), (bestOpen = open);
  }
  if (best < 0) return null;
  return { kind: 'nudge', cells: line(n, 'row', best), focus: best * n + sol[best], mark: '♛', title: 'A queen goes here', text: `Row ${best + 1} has ${bestOpen} cells left, and this is the one that works: the others would leave a colour or column with no room for its queen.` };
}

function tangoReveal(p: tango.TangoPuzzle, board: tango.TangoCell[]): Hint | null {
  const N = tango.SIZE;
  const sol = tangoSolution(p);
  if (!sol) return null;
  const name = (v: string): string => (v === 's' ? 'sun' : 'moon');
  const sym = (v: string): string => (v === 's' ? '☀️' : '🌙');
  const other = (v: string): string => (v === 's' ? 'm' : 's');
  for (let i = 0; i < board.length; i++)
    if (board[i] !== '.' && p.givens[i] === '.' && board[i] !== sol[i])
      return { kind: 'mistake', cells: line(N, 'row', Math.floor(i / N)), focus: i, mark: sym(sol[i]), title: 'This one is wrong', text: `This ${name(board[i])} cannot stay. It should be a ${name(sol[i])}.` };
  const empty = (i: number) => board[i] === '.';
  const forced = (cell: number, value: string, cells: number[], title: string, text: string): Hint => ({ kind: 'nudge', cells, focus: cell, mark: sym(value), title, text });
  // A sign beside a symbol that is already there.
  for (const [a, b, kind] of p.edges) {
    if (empty(a) === empty(b)) continue;
    const [known, open] = empty(a) ? [b, a] : [a, b];
    const value = kind === '=' ? board[known] : other(board[known]);
    return forced(open, value, [a, b], kind === '=' ? 'The = sign decides it' : 'The × sign decides it', kind === '=' ? `The = sign says both cells are the same, and the other one is a ${name(board[known])}. Put a ${name(value)} here.` : `The × sign says the two cells differ, and the other one is a ${name(board[known])}. Put a ${name(value)} here.`);
  }
  const lines: number[][] = [];
  for (let k = 0; k < N; k++) lines.push(line(N, 'row', k), line(N, 'col', k));
  for (const cells of lines) {
    for (let k = 0; k + 1 < N; k++) {
      const [a, b] = [cells[k], cells[k + 1]];
      if (empty(a) || board[a] !== board[b]) continue;
      for (const end of [cells[k - 1], cells[k + 2]]) if (end !== undefined && empty(end))
        return forced(end, other(board[a]), [a, b, end], 'Never three in a row', `Two ${name(board[a])}s sit side by side, so a third ${name(board[a])} here would make three in a row. Put a ${name(other(board[a]))}.`);
    }
    for (let k = 0; k + 2 < N; k++) {
      const [a, m, b] = [cells[k], cells[k + 1], cells[k + 2]];
      if (!empty(a) && board[a] === board[b] && empty(m)) return forced(m, other(board[a]), [a, m, b], 'Between two the same', `A ${name(board[a])} on each side: another ${name(board[a])} in the gap would make three in a row. Put a ${name(other(board[a]))}.`);
    }
  }
  for (const cells of lines) {
    const empties = cells.filter(empty);
    for (const v of ['s', 'm']) {
      if (empties.length && cells.filter((i) => board[i] === v).length === N / 2)
        return forced(empties[0], other(v), cells, 'This line has all its ' + name(v) + 's', `This row or column already holds ${N / 2} ${name(v)}s, which is all it may have. Every empty cell is a ${name(other(v))}: start here.`);
    }
  }
  // Nothing simple: the fullest line, and the answer for its first empty cell.
  let best: number[] | null = null;
  for (const cells of lines) {
    const left = cells.filter(empty).length;
    if (left && (!best || left < best.filter(empty).length)) best = cells;
  }
  if (!best) return null;
  const cell = best.find(empty)!;
  return { kind: 'nudge', cells: best, focus: cell, mark: sym(sol[cell]), title: 'Try this one', text: `No simple rule decides a cell here, but this line is the fullest. This cell is a ${name(sol[cell])}: put it in, then see what it settles.` };
}

function sudokuReveal(p: SudokuPuzzle, board: number[]): Hint | null {
  const n = sizeOf(board.length);
  const sol = sudokuSolution(p);
  if (!sol) return null;
  const rule = p.rule;
  const boxId = (j: number): number => (hasRegions(rule) ? Number(p.regions![j]) : boxOf(j, n));
  for (let i = 0; i < board.length; i++)
    if (board[i] && p.givens[i] === '0' && String(board[i]) !== sol[i])
      return { kind: 'mistake', cells: board.map((_, j) => (boxId(j) === boxId(i) ? j : -1)).filter((j) => j >= 0), focus: i, mark: sol[i], title: 'This number is wrong', text: `Clear this ${board[i]}. It does not clash yet, but the puzzle cannot be finished with it. This cell should be a ${sol[i]}.` };
  const empties = board.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  if (!empties.length) return null;
  const cand = new Map(empties.map((i) => [i, sudokuCandidates(board, i, p)]));
  const naked = empties.find((i) => cand.get(i)!.length === 1);
  if (naked !== undefined) {
    const v = cand.get(naked)![0];
    const row = Math.floor(naked / n);
    const col = naked % n;
    return { kind: 'nudge', cells: [...line(n, 'row', row), ...line(n, 'col', col)], focus: naked, mark: String(v), title: `This cell is a ${v}`, text: `The current grid and its rules leave only ${v} for this cell.` };
  }
  const houses: { cells: number[]; label: string }[] = [];
  for (let b = 0; b < n; b++) houses.push({ cells: board.map((_, j) => (boxId(j) === b ? j : -1)).filter((j) => j >= 0), label: hasRegions(rule) ? 'region' : 'box' });
  for (const cells of p.extraRegions ?? []) houses.push({ cells, label: 'region' });
  for (let k = 0; k < n; k++) houses.push({ cells: line(n, 'row', k), label: 'row' }, { cells: line(n, 'col', k), label: 'column' });
  for (const h of houses) {
    for (let d = 1; d <= n; d++) {
      if (h.cells.some((i) => board[i] === d)) continue;
      const spots = h.cells.filter((i) => !board[i] && cand.get(i)!.includes(d));
      if (spots.length === 1) return { kind: 'nudge', cells: h.cells, focus: spots[0], mark: String(d), title: `The ${d} goes here`, text: `In this ${h.label}, the ${d} can go in only one cell. Put it here.` };
    }
  }
  const fewest = empties.reduce((a, b) => (cand.get(b)!.length < cand.get(a)!.length ? b : a));
  return { kind: 'nudge', cells: [fewest], focus: fewest, mark: sol[fewest], title: `This cell is a ${sol[fewest]}`, text: `No cell is forced by the simple rules. This one has ${cand.get(fewest)!.length} candidates (${cand.get(fewest)!.join(', ')}) and the answer is ${sol[fewest]}.` };
}

function zipReveal(p: zip.ZipPuzzle, path: zip.ZipPath): Hint | null {
  const sol = zipSolution(p);
  if (!sol) return null;
  for (let i = 0; i < path.length; i++)
    if (path[i] !== sol[i]) return { kind: 'mistake', cells: [path[Math.max(0, i - 1)], path[i]], focus: path[i], mark: '✕', title: 'Back up to here', text: 'Drag back to the lit cell before this one, then go a different way: the path cannot be finished through the marked cell.' };
  const next = sol[path.length];
  if (next === undefined) return null;
  const nextNumber = zip.nextNumber(p, path);
  return { kind: 'nudge', cells: [path[path.length - 1]], focus: next, mark: '●', title: 'Go here next', text: `Continue into the marked cell. You are heading for ${nextNumber}, and every cell has to be visited on the way.` };
}

function patchesReveal(p: patches.PatchesPuzzle, rects: patches.Rect[]): Hint | null {
  const sol = patchesSolution(p);
  if (!sol) return null;
  const key = (r: patches.Rect) => r.join(',');
  const right = new Set(sol.map(key));
  const n = p.size;
  const cellsOf = (r: patches.Rect): number[] => {
    const cells: number[] = [];
    for (let rr = r[0]; rr <= r[2]; rr++) for (let cc = r[1]; cc <= r[3]; cc++) cells.push(rr * n + cc);
    return cells;
  };
  const bad = rects.find((r) => !right.has(key(r)));
  if (bad) return { kind: 'mistake', cells: cellsOf(bad), focus: cellsOf(bad)[0], mark: '✕', title: 'Remove this rectangle', text: 'It does not fit the answer. Clear it and give those cells to the numbers around it.' };
  const todo = sol.filter((r) => !rects.some((x) => key(x) === key(r)));
  if (!todo.length) return null;
  const pick = todo.reduce((a, b) => (cellsOf(a).length <= cellsOf(b).length ? a : b));
  const cells = cellsOf(pick);
  const clue = p.clues.find(([cell]) => cells.includes(cell));
  return { kind: 'nudge', cells, focus: clue ? clue[0] : cells[0], mark: clue ? String(clue[1]) : undefined, title: 'Draw this rectangle', text: `These lit cells make one rectangle${clue ? ` of ${clue[1]}` : ''}. Drag across them to draw it.` };
}

/** True when the board has something that cannot be part of the one solution (used by the free Check button). */
export function hasMistake(game: PuzzleGameId, puzzle: unknown, state: unknown): boolean {
  return hintFor(game, puzzle, state).kind === 'mistake';
}

// ------------------------------------------------------------------------------------------------ Queens

function queensHint(puzzle: queens.QueensPuzzle, board: queens.QueensCell[]): Hint {
  const n = puzzle.size;
  const sol = queensSolution(puzzle);
  if (!sol) return none;
  if (queens.isSolved(puzzle, board)) return done;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const cell = board[r * n + c];
      const right = sol[r] === c;
      if (cell === queens.QUEEN && !right && !queens.isGiven(puzzle, r * n + c))
        return { kind: 'mistake', cells: line(n, 'row', r), title: 'Something is off in this row', text: `The queen in row ${r + 1} cannot be part of the solution, even if it looks fine. Check which colour regions and columns it uses up.` };
      if (cell === queens.MARK && right)
        return { kind: 'mistake', cells: line(n, 'row', r), title: 'A ✕ is in the wrong place', text: `Row ${r + 1} has a ✕ on a cell that should not be crossed out. Re-check why you ruled it out.` };
    }
  }

  // What is still possible: no queen in the row, column, colour or neighbourhood of another queen, and not crossed out.
  const queensAt: number[] = [];
  board.forEach((v, i) => v === queens.QUEEN && queensAt.push(i));
  const free = (i: number): boolean => {
    if (board[i] === queens.MARK) return false;
    const r = Math.floor(i / n);
    const c = i % n;
    return !queensAt.some((q) => {
      const qr = Math.floor(q / n);
      const qc = q % n;
      return q !== i && (qr === r || qc === c || puzzle.regions[q] === puzzle.regions[i] || (Math.abs(qr - r) <= 1 && Math.abs(qc - c) <= 1));
    });
  };
  const hasQueen = (cells: number[]) => cells.some((i) => board[i] === queens.QUEEN);
  const lines: { cells: number[]; label: string }[] = [];
  for (let k = 0; k < n; k++) {
    lines.push({ cells: line(n, 'row', k), label: `row ${k + 1}` });
    lines.push({ cells: line(n, 'col', k), label: `column ${k + 1}` });
  }
  for (let region = 0; region < n; region++) {
    const cells = puzzle.regions.map((v, i) => (v === region ? i : -1)).filter((i) => i >= 0);
    lines.push({ cells, label: 'this colour' });
  }
  let best: { cells: number[]; label: string; open: number } | null = null;
  for (const l of lines) {
    if (hasQueen(l.cells)) continue;
    const open = l.cells.filter(free).length;
    if (open === 0) continue;
    if (!best || open < best.open) best = { ...l, open };
  }
  if (!best) return none;
  return best.open === 1
    ? { kind: 'nudge', cells: best.cells, title: 'Only one place left', text: `In ${best.label}, only one cell is not ruled out yet. Which one is it?` }
    : { kind: 'nudge', cells: best.cells, title: 'Look at the fewest options', text: `${best.label[0].toUpperCase()}${best.label.slice(1)} still needs a queen and has only ${best.open} cells left. Cross out the ones touching another queen or sharing its row, column or colour.` };
}

// ------------------------------------------------------------------------------------------------ Tango

function tangoHint(puzzle: tango.TangoPuzzle, board: tango.TangoCell[]): Hint {
  const N = tango.SIZE;
  const sol = tangoSolution(puzzle);
  if (!sol) return none;
  if (!board.includes('.') && tango.isSolved(puzzle, board)) return done;

  for (let i = 0; i < board.length; i++) {
    if (board[i] !== '.' && puzzle.givens[i] === '.' && board[i] !== sol[i]) {
      const r = Math.floor(i / N);
      return { kind: 'mistake', cells: line(N, 'row', r), title: 'Something is off in this row', text: `One of the symbols in row ${r + 1} cannot be part of the solution. Count the suns and moons and check each = and ×.` };
    }
  }

  const empty = (i: number) => board[i] === '.';
  const lines: number[][] = [];
  for (let k = 0; k < N; k++) lines.push(line(N, 'row', k), line(N, 'col', k));

  // A sign beside a symbol that is already there.
  for (const [a, b, kind] of puzzle.edges) {
    if (empty(a) !== empty(b)) return { kind: 'nudge', cells: [a, b], title: 'Follow the sign', text: kind === '=' ? 'An = sign joins a filled cell to an empty one. What must the empty one be?' : 'A × sign joins a filled cell to an empty one. What must the empty one be?' };
  }
  for (const cells of lines) {
    for (let k = 0; k + 1 < N; k++) {
      const [a, b] = [cells[k], cells[k + 1]];
      if (!empty(a) && board[a] === board[b]) {
        const ends = [cells[k - 1], cells[k + 2]].filter((x) => x !== undefined && empty(x));
        if (ends.length) return { kind: 'nudge', cells: [a, b, ...ends], title: 'Two the same side by side', text: 'No three of a kind in a row. What can go at the ends of this pair?' };
      }
    }
    for (let k = 0; k + 2 < N; k++) {
      const [a, m, b] = [cells[k], cells[k + 1], cells[k + 2]];
      if (!empty(a) && board[a] === board[b] && empty(m)) return { kind: 'nudge', cells: [a, m, b], title: 'A gap between two the same', text: 'If the gap held the same symbol, you would have three in a row. What goes in it?' };
    }
  }
  for (const cells of lines) {
    const empties = cells.filter(empty);
    if (empties.length && (cells.filter((i) => board[i] === 's').length === N / 2 || cells.filter((i) => board[i] === 'm').length === N / 2))
      return { kind: 'nudge', cells, title: 'One symbol is used up here', text: `This line already has ${N / 2} of one symbol. What does that mean for its empty cells?` };
  }
  // Nothing simple: the line with the fewest empty cells.
  let best: number[] | null = null;
  for (const cells of lines) {
    const left = cells.filter(empty).length;
    if (left && (!best || left < best.filter(empty).length)) best = cells;
  }
  if (!best) return none;
  return { kind: 'nudge', cells: best, title: 'Try the fullest line', text: 'No simple rule applies. Pick an empty cell here and ask: what breaks if it is a sun? What breaks if it is a moon?' };
}

// ------------------------------------------------------------------------------------------------ Sudoku

function sudokuHint(puzzle: SudokuPuzzle, board: number[]): Hint {
  const n = sizeOf(board.length);
  const rule = puzzle.rule;
  const boxId = (j: number): number => (hasRegions(rule) ? Number(puzzle.regions![j]) : boxOf(j, n));
  const area = hasRegions(rule) ? 'region' : 'box';
  const sol = sudokuSolution(puzzle);
  if (!sol) return none;
  if (!board.includes(0) && board.join('') === sol) return done;

  for (let i = 0; i < board.length; i++) {
    if (board[i] && puzzle.givens[i] === '0' && String(board[i]) !== sol[i]) {
      const box = boxId(i);
      const cells = board.map((_, j) => (boxId(j) === box ? j : -1)).filter((j) => j >= 0);
      return { kind: 'mistake', cells, title: `Something is off in this ${area}`, text: `One of the numbers you placed in this ${area} keeps the grid from being solved.` };
    }
  }

  const empties = board.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  const cand = new Map(empties.map((i) => [i, sudokuCandidates(board, i, puzzle)]));

  // A cell with only one number left.
  const naked = empties.find((i) => cand.get(i)!.length === 1);
  if (naked !== undefined && BOOKLET_RULES.some((bookletRule) => bookletRule === rule)) {
    return { kind: 'nudge', cells: [naked], title: 'Only one number fits here', text: 'Use the digits already placed and this variant’s rules to rule out the other choices.' };
  }
  if (naked !== undefined) return { kind: 'nudge', cells: [naked], title: 'Only one number fits here', text: `Everything else is already taken by this cell’s row, column or box${rule === 'diagonal' ? ', or its diagonal' : rule === 'knight' ? ', or a knight’s move away' : rule === 'windoku' ? ', or its shaded window' : rule === 'disjoint' ? ', or the cells in the same spot of the other boxes' : rule === 'killer' ? ', or its cage' : rule === 'jigsaw' ? ', or its region' : rule === 'thermo' ? ', or the thermometer it sits on' : rule === 'arrow' ? ', or its arrow' : rule === 'even-odd' ? ', or its even/odd shape' : rule === 'consecutive' ? ', or the bars and gaps next to it' : rule === 'sandwich' ? ', or the sandwich clues' : ''}. Which number is left?` };

  // A number that has only one home in a row, column or box.
  const houses: { cells: number[]; label: string }[] = [];
  const [bh, bw] = boxShape(n);
  for (let b = 0; b < n; b++) houses.push({ cells: board.map((_, j) => (boxId(j) === b ? j : -1)).filter((j) => j >= 0), label: area });
  for (const cells of puzzle.extraRegions ?? []) houses.push({ cells, label: 'region' });
  for (let k = 0; k < n; k++) houses.push({ cells: line(n, 'row', k), label: 'row' }, { cells: line(n, 'col', k), label: 'column' });
  void bh;
  void bw;
  if (rule === 'diagonal') {
    houses.push({ cells: board.map((_, j) => (Math.floor(j / n) === j % n ? j : -1)).filter((j) => j >= 0), label: 'diagonal' });
    houses.push({ cells: board.map((_, j) => (Math.floor(j / n) + (j % n) === n - 1 ? j : -1)).filter((j) => j >= 0), label: 'diagonal' });
  }
  for (const h of houses) {
    for (let d = 1; d <= n; d++) {
      if (h.cells.some((i) => board[i] === d)) continue;
      const spots = h.cells.filter((i) => !board[i] && cand.get(i)!.includes(d));
      if (spots.length === 1) return { kind: 'nudge', cells: h.cells, title: `Where does the ${d} go?`, text: `In this ${h.label}, the ${d} has only one place left. Rule out the other cells.` };
    }
  }

  const fewest = empties.reduce((a, b) => (cand.get(b)!.length < cand.get(a)!.length ? b : a));
  return { kind: 'nudge', cells: [fewest], title: 'Start with the fewest options', text: `This cell has ${cand.get(fewest)!.length} possible numbers. Note them down, then see what its neighbours rule out.` };
}

// ------------------------------------------------------------------------------------------------ Zip

function zipHint(puzzle: zip.ZipPuzzle, path: zip.ZipPath): Hint {
  const sol = zipSolution(puzzle);
  if (!sol) return none;
  if (zip.isSolved(puzzle, path)) return done;
  for (let i = 0; i < path.length; i++) {
    if (path[i] !== sol[i]) {
      return { kind: 'mistake', cells: [path[Math.max(0, i - 1)], path[i]], title: 'Your path goes wrong here', text: 'From the highlighted spot on, the path cannot be completed. Back up to it and look for a cell that would get cut off.' };
    }
  }
  const n = puzzle.size;
  if (path.length === 1) {
    const corners = [0, n - 1, n * (n - 1), n * n - 1].filter((c) => !path.includes(c) && puzzle.numbers[c] === 0 && !puzzle.holes?.includes(c));
    if (corners.length) return { kind: 'nudge', cells: corners, title: 'Corners have two neighbours', text: 'The path must enter and leave every corner, so it must use both of its neighbours. Start your route from there.' };
  }
  const next = zip.nextNumber(puzzle, path);
  const target = puzzle.numbers.indexOf(next);
  return { kind: 'nudge', cells: [path[path.length - 1], target], title: `Next stop: ${next}`, text: `Reach ${next} next without cutting off any cell you will still need. Count how many cells that leaves on the way.` };
}

// ------------------------------------------------------------------------------------------------ Patches

function patchesHint(puzzle: patches.PatchesPuzzle, rects: patches.Rect[]): Hint {
  const sol = patchesSolution(puzzle);
  if (!sol) return none;
  const key = (r: patches.Rect) => r.join(',');
  const right = new Set(sol.map(key));
  if (rects.length === sol.length && rects.every((r) => right.has(key(r)))) return done;
  const n = puzzle.size;

  for (const r of rects) {
    if (!right.has(key(r))) {
      const cells: number[] = [];
      for (let rr = r[0]; rr <= r[2]; rr++) for (let cc = r[1]; cc <= r[3]; cc++) cells.push(rr * n + cc);
      return { kind: 'mistake', cells, title: 'This rectangle is not right', text: 'It breaks no rule yet, but the grid cannot be finished with it. Check what it leaves for the numbers around it.' };
    }
  }

  let best: { k: number; options: number } | null = null;
  puzzle.clues.forEach(([cell], k) => {
    if (rects.some((r) => patches.covers(r, n, cell))) return;
    const options = patchOptions(puzzle, k).filter((o) => rects.every((r) => !patches.overlap(r, o))).length;
    // A lone 1 teaches nothing, so numbers that need real thought come first.
    const weight = options + (puzzle.clues[k][1] === 1 ? 100 : 0);
    if (options > 0 && (!best || weight < best.options)) best = { k, options: weight };
  });
  if (!best) return none;
  const clue = puzzle.clues[(best as { k: number }).k];
  const count = patchOptions(puzzle, (best as { k: number }).k).filter((o) => rects.every((r) => !patches.overlap(r, o))).length;
  return count === 1
    ? { kind: 'nudge', cells: [clue[0]], title: 'Only one rectangle fits this number', text: `The ${clue[1]} has just one place to grow. Which cells does it have to take?` }
    : { kind: 'nudge', cells: [clue[0]], title: 'Start with this number', text: `The ${clue[1]} has ${count} possible rectangles left. Which ones would crowd the numbers around it?` };
}

/**
 * "Show me": the board after the hint's own step is made, or null when that step cannot be made in one move (a rectangle to draw).
 * It costs nothing extra: the hint was already paid for when it was shown.
 */
export function applyHint(game: PuzzleGameId, puzzle: unknown, state: unknown, hint: Hint): unknown | null {
  const at = hint.focus;
  if (at === undefined || !hint.mark) return null;
  switch (game) {
    case 'queens': {
      const board = [...(state as queens.QueensCell[])];
      // A wrong queen comes off; otherwise the cell takes a queen (a ✕ in a cell that needs one is replaced).
      board[at] = hint.kind === 'mistake' && hint.mark === '✕' ? queens.EMPTY : queens.QUEEN;
      return board;
    }
    case 'tango': {
      const board = [...(state as tango.TangoCell[])];
      board[at] = hint.mark === '☀️' ? 's' : 'm';
      return board;
    }
    case 'sudoku': {
      const board = [...(state as number[])];
      const digit = Number(hint.mark);
      if (!Number.isInteger(digit)) return null;
      board[at] = digit;
      return board;
    }
    case 'zip': {
      const path = state as zip.ZipPath;
      if (hint.mark === '✕') {
        const i = path.indexOf(at);
        return i > 0 ? path.slice(0, i) : null;
      }
      return zip.step(puzzle as zip.ZipPuzzle, path, at);
    }
    default:
      return null;
  }
}
