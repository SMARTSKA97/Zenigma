import { generateSudoku } from './sudoku.mjs';
import { generateKind, isKindRule } from './sudoku-kinds.mjs';
import { dailySeed, rngFrom } from './rng.mjs';

const dayMs = 86_400_000;
const dayIndex = (date) => Math.floor(date.getTime() / dayMs);
const weeks = (date) => Math.floor((dayIndex(date) + 3) / 7);
const months = (date) => date.getUTCFullYear() * 12 + date.getUTCMonth();
const formatDate = (date) => date.toISOString().slice(0, 10);
const mondayOf = (date) => new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * dayMs);
const monthStart = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));

const schedules = [
  ['daily', (date) => date, dayIndex, 0.3, [
    'classic', 'diagonal', 'odd-even', 'outside', 'inequality', 'kropki-pairs', 'thermo', 'friends',
    'enemies', 'transparent-kropki', 'divisor-sum-pairs', 'pinocchio', 'anti-outside', 'next-to-9', 'multi-diagonal',
  ]],
  ['weekly', mondayOf, weeks, 0.55, [
    'arrow', 'jigsaw', 'outside', 'kropki-pairs', 'windoku', 'knight', 'nonconsec', 'clone', 'anti-clone',
    'creasing', 'alternating-stripes', 'maximin', 'minimax', 'distances', 'extra-region', 'queen',
  ]],
  ['monthly', monthStart, months, 0.75, [
    'killer', 'inequality', 'jigsaw', 'thermo', 'outside', 'arrow', 'kropki-pairs', 'toroidal',
    'anti-diagonal', 'fractal', 'disguised-queen', 'unordered-distances', 'next-to-x', 'number-5-still-alive',
  ]],
];

export function worldPuzzles(secret, dates) {
  const rows = [];
  for (const [period, startOf, indexOf, hardness, rules] of schedules) {
    const game = `sudoku-world-${period}`;
    const starts = new Set(dates.map((date) => formatDate(startOf(new Date(`${date}T00:00:00Z`)))));
    for (const start of starts) {
      const rule = rules[indexOf(new Date(`${start}T00:00:00Z`)) % rules.length];
      const rng = rngFrom(dailySeed(secret, game, start));
      const puzzle = isKindRule(rule)
        ? generateKind(rng, rule, hardness)
        : generateSudoku(rng, Math.round(41 - 16 * hardness), 9, rule === 'classic' ? null : rule);
      rows.push({ game, start, puzzle });
    }
  }
  return rows;
}
