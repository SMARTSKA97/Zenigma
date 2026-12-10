export const BOOKLET_RULES = [
  'toroidal', 'anti-diagonal', 'multi-diagonal', 'alternating-stripes', 'clone', 'anti-clone',
  'friends', 'enemies', 'anti-outside', 'maximin', 'minimax', 'distances', 'unordered-distances',
  'next-to-9', 'next-to-x', 'queen', 'disguised-queen',
  'extra-region', 'fractal', 'divisor-sum-pairs', 'transparent-kropki', 'creasing', 'pinocchio', 'number-5-still-alive',
];

const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const indices = Array.from({ length: 81 }, (_, i) => i);
export const row = (i) => Math.floor(i / 9);
export const col = (i) => i % 9;
export const hasRegions = (rule) => rule === 'jigsaw' || rule === 'toroidal';
export const mainDiagonals = [digits.map((d) => (d - 1) * 10), digits.map((d) => d * 8)];
export const diagonals = [];
for (const step of [-1, 1]) {
  for (const start of indices) {
    const r = row(start);
    const c = col(start);
    if (r && c - step >= 0 && c - step < 9) continue;
    const line = [];
    for (let y = r, x = c; y < 9 && x >= 0 && x < 9; y++, x += step) line.push(y * 9 + x);
    if (line.length > 1) diagonals.push(line);
  }
}

export function edgeLine(side, index) {
  return digits.map((d) => {
    const offset = d - 1;
    if (side === 0) return offset * 9 + index;
    if (side === 1) return index * 9 + 8 - offset;
    if (side === 2) return (8 - offset) * 9 + index;
    return index * 9 + offset;
  });
}

const bit = (digit) => 1 << digit;
const all = 0x3fe;
const single = (mask) => mask !== 0 && (mask & (mask - 1)) === 0;

function queenChoices(cells, possible) {
  for (const line of diagonals) {
    let seen = 0;
    for (const i of line) {
      if (!cells[i]) continue;
      const current = bit(cells[i]);
      if (seen & current) possible &= ~current;
      seen |= current;
    }
    if (!possible) return 0;
  }
  return possible;
}

function nextChoices(cells, line, [first, second]) {
  let possible = 0;
  for (let p = 1; p < 8; p++) {
    const a = cells[line[p - 1]];
    const b = cells[line[p + 1]];
    if ((!a || a === first) && (!b || b === second) || (!a || a === second) && (!b || b === first)) {
      const center = cells[line[p]];
      possible |= center ? bit(center) : all & ~bit(first) & ~bit(second);
    }
  }
  return possible;
}

function distancePossible(cells, line, [a, b, distance], unordered) {
  const knownA = line.findIndex((i) => cells[i] === a);
  const knownB = line.findIndex((i) => cells[i] === b);
  for (let p = 0; p + distance < 9; p++) {
    const q = p + distance;
    if (fits(a, knownA, p) && fits(b, knownB, q)) return true;
    if (unordered && fits(b, knownB, p) && fits(a, knownA, q)) return true;
  }
  return false;

  function fits(digit, known, position) {
    return known >= 0 ? known === position : !cells[line[position]] || cells[line[position]] === digit;
  }
}

export function addBookletChecks(puzzle, domains, peers, checks) {
  const rule = puzzle.rule;
  const check = (group, predicate) => {
    for (const i of group) checks[i].push(predicate);
  };
  const distinct = (group) => {
    for (const i of group) for (const j of group) if (i !== j) peers[i].add(j);
  };

  if (rule === 'anti-diagonal') {
    for (const line of mainDiagonals) check(line, (cells) => {
      const values = line.map((i) => cells[i]);
      const used = new Set(values.filter(Boolean)).size;
      return used <= 3 && (values.includes(0) || used === 3);
    });
  } else if (rule === 'multi-diagonal' || rule === 'extra-region') {
    for (const line of rule === 'extra-region' ? puzzle.extraRegions : puzzle.lines) distinct(line);
  } else if (rule === 'creasing') {
    for (const line of puzzle.lines) {
      distinct(line);
      check(line, (cells) => {
        const values = line.map((i) => cells[i]).filter(Boolean);
        return values.every((value, p) => !p || value > values[p - 1])
          || values.every((value, p) => !p || value < values[p - 1]);
      });
    }
  } else if (rule === 'alternating-stripes') {
    for (const line of puzzle.lines) {
      distinct(line);
      check(line, (cells) => {
        let direction = 0;
        for (let p = 1; p < line.length; p++) {
          const a = cells[line[p - 1]];
          const b = cells[line[p]];
          if (!a || !b) continue;
          const sign = Math.sign(b - a) * (p % 2 ? 1 : -1);
          if (!sign || (direction && sign !== direction)) return false;
          direction = sign;
        }
        return true;
      });
    }
  } else if (rule === 'clone' || rule === 'anti-clone') {
    for (const [first, second] of puzzle.clones) first.forEach((a, p) => {
      const b = second[p];
      check([a, b], (cells) => !cells[a] || !cells[b] || (rule === 'clone' ? cells[a] === cells[b] : cells[a] + cells[b] === 10));
    });
  } else if (rule === 'friends') {
    check(puzzle.marked, (cells) => new Set(puzzle.marked.map((i) => cells[i]).filter(Boolean)).size <= 1);
  } else if (rule === 'enemies') {
    distinct(puzzle.marked);
  } else if (rule === 'fractal') {
    for (let r = 0; r < 9; r += 3) for (let c = 0; c < 9; c += 3) {
      for (let k = 0; k < 3; k++) for (const group of [
        [0, 1, 2].map((p) => (r + k) * 9 + c + p),
        [0, 1, 2].map((p) => (r + p) * 9 + c + k),
      ]) check(group, (cells) => {
        const categories = group.map((i) => cells[i]).filter(Boolean).map((digit) => Math.floor((digit - 1) / 3));
        return new Set(categories).size === categories.length;
      });
    }
  } else if (rule === 'divisor-sum-pairs' || rule === 'transparent-kropki') {
    const links = rule === 'divisor-sum-pairs' ? puzzle.divisors : puzzle.dots;
    for (const [a, b, divisor] of links) check([a, b], (cells) => {
      const x = cells[a];
      const y = cells[b];
      if (!x || !y) return true;
      return rule === 'divisor-sum-pairs' ? (x + y) % divisor === 0
        : Math.abs(x - y) === 1 || x === 2 * y || y === 2 * x;
    });
  } else if (rule === 'pinocchio') {
    check(puzzle.claimed.map(([i]) => i), (cells) => {
      let wrong = 0;
      let open = 0;
      for (const [i, digit] of puzzle.claimed) {
        if (!cells[i]) open++;
        else if (cells[i] !== digit) wrong++;
      }
      return wrong <= 1 && wrong + open >= 1;
    });
  } else if (rule === 'number-5-still-alive') {
    for (const group of puzzle.hiddenCages) {
      distinct(group);
      check(group, (cells) => {
        const values = group.map((i) => cells[i]).filter(Boolean);
        const sum = values.reduce((a, b) => a + b, 0);
        const open = group.length - values.length;
        const unused = digits.filter((d) => !values.includes(d));
        const low = sum + unused.slice(0, open).reduce((a, b) => a + b, 0);
        const high = sum + unused.slice(unused.length - open).reduce((a, b) => a + b, 0);
        return [5, 15, 25, 35, 45].some((total) => total >= low && total <= high);
      });
    }
  } else if (rule === 'anti-outside') {
    puzzle.outside.forEach((edge, side) => edge.forEach((clue, index) => {
      for (const i of edgeLine(side, index).slice(0, 3)) for (const digit of clue) domains[i] &= ~bit(Number(digit));
    }));
  } else if (rule === 'minimax' || rule === 'maximin' || rule === 'distances' || rule === 'unordered-distances' || rule === 'next-to-9' || rule === 'next-to-x') {
    const next = [];
    puzzle.edgeClues.forEach((edge, side) => edge.forEach((clue, index) => {
      if (!clue.length) return;
      const line = edgeLine(side, index);
      if (rule === 'next-to-x' || rule === 'next-to-9') {
        next.push([line, clue]);
      } else if (rule === 'distances' || rule === 'unordered-distances') {
        check(line, (cells) => distancePossible(cells, line, clue, rule === 'unordered-distances'));
      } else {
        const first = line.slice(0, 3);
        check(first, (cells) => {
          const values = first.map((i) => cells[i]).filter(Boolean);
          if (values.length < 2) return true;
          const low = Math.min(...values);
          const high = Math.max(...values);
          if (rule === 'maximin') return values.length === 3 ? high - low === clue[0] : high - low <= clue[0];
          return values.length === 3 ? high + low === clue[0] : low + high === clue[0] || (clue[0] >= 1 + high && clue[0] <= low + 9);
        });
      }
    }));
    if (rule === 'next-to-9') {
      for (const [line, clue] of next) check(line, (cells) => !!(nextChoices(cells, line, clue) & bit(9)));
    } else if (rule === 'next-to-x') {
      const involved = [...new Set(next.flatMap(([line]) => line))];
      check(involved, (cells) => {
        let possible = all;
        for (const [line, clue] of next) {
          possible &= nextChoices(cells, line, clue);
          if (!possible) return false;
        }
        return involved.some((i) => !cells[i]) || single(possible);
      });
    }
  } else if (rule === 'queen') {
    for (const line of diagonals) check(line, (cells) => line.filter((i) => cells[i] === 9).length <= 1);
  } else if (rule === 'disguised-queen') {
    check(indices, (cells) => {
      const possible = queenChoices(cells, all);
      return !!possible && (indices.some((i) => !cells[i]) || single(possible));
    });
  }
}
