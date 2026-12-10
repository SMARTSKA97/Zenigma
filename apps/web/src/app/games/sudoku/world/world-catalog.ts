import { variantsOf } from '../../catalog';

export const WORLD_PERIODS = [
  { id: 'daily', label: 'Daily', schedule: 'New puzzle each day' },
  { id: 'weekly', label: 'Weekly', schedule: 'New puzzle every Monday' },
  { id: 'monthly', label: 'Monthly', schedule: 'New puzzle on the first of each month' },
] as const;

export type WorldPeriod = (typeof WORLD_PERIODS)[number]['id'];
export const worldGame = (period: WorldPeriod) => `sudoku-world-${period}`;
export const worldLabel = (period: WorldPeriod) => WORLD_PERIODS.find((item) => item.id === period)!.label;

const bookletNames: Record<string, string> = { jigsaw: 'Irregular' };
const variants = variantsOf('sudoku');
export const WORLD_VARIANT_GROUPS = [
  { name: 'Regions and diagonals', ids: ['classic', 'jigsaw', 'toroidal', 'windoku', 'extra-region', 'diagonal', 'anti-diagonal', 'multi-diagonal', 'fractal'] },
  { name: 'Lines and cages', ids: ['killer', 'number-5-still-alive', 'arrow', 'thermo', 'creasing', 'alternating-stripes'] },
  { name: 'Edge clues', ids: ['outside', 'anti-outside', 'maximin', 'minimax', 'distances', 'unordered-distances', 'next-to-9', 'next-to-x'] },
  { name: 'Pairs and marked cells', ids: ['odd-even', 'nonconsec', 'inequality', 'kropki-pairs', 'transparent-kropki', 'divisor-sum-pairs', 'clone', 'anti-clone', 'friends', 'enemies', 'pinocchio'] },
  { name: 'Chess constraints', ids: ['knight', 'queen', 'disguised-queen'] },
].map(({ name, ids }) => ({
  name,
  variants: ids.map((id) => {
    const variant = variants.find((item) => item.id === id)!;
    return { ...variant, name: bookletNames[id] ?? variant.name };
  }),
}));
export const WORLD_VARIANTS = WORLD_VARIANT_GROUPS.flatMap(({ variants }) => variants);

export const sudokuVariant = (id: string) =>
  WORLD_VARIANTS.find((item) => item.id === id) ?? variants.find((item) => item.id === id);
