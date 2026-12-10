import type { KindData } from './kinds';

export type BookletRule =
  | 'toroidal' | 'anti-diagonal' | 'multi-diagonal' | 'alternating-stripes' | 'clone' | 'anti-clone'
  | 'friends' | 'enemies' | 'anti-outside' | 'maximin' | 'minimax' | 'distances' | 'unordered-distances'
  | 'next-to-9' | 'next-to-x' | 'queen' | 'disguised-queen' | 'extra-region' | 'fractal'
  | 'divisor-sum-pairs' | 'transparent-kropki' | 'creasing' | 'pinocchio' | 'number-5-still-alive';

export const BOOKLET_RULES: readonly BookletRule[];
export const hasRegions: (rule: string | undefined) => boolean;
export function addBookletChecks(
  puzzle: KindData,
  domains: number[],
  peers: Set<number>[],
  checks: ((cells: ArrayLike<number>) => boolean)[][],
): void;
