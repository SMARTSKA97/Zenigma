import { GAMES, MIND_LIVE, mapLink, playLink, PRACTICE_TRACKS, practiceEntry, soonKindsOf, trackOf, variantsOf } from './catalog';

const expansion = [
  'toroidal', 'extra-region', 'anti-diagonal', 'multi-diagonal',
  'fractal', 'creasing', 'alternating-stripes', 'number-5-still-alive',
  'anti-outside', 'maximin', 'minimax', 'distances',
  'unordered-distances', 'next-to-9', 'next-to-x', 'clone',
  'anti-clone', 'friends', 'enemies', 'divisor-sum-pairs',
  'transparent-kropki', 'pinocchio', 'queen', 'disguised-queen',
];

describe('practice tracks', () => {
  it('names a track after its game and variant', () => {
    expect(trackOf('sudoku', 'mini-easy')).toBe('sudoku-mini-easy');
    expect(trackOf('queens')).toBe('queens');
    expect(trackOf('queens', null)).toBe('queens');
  });

  it('gives Sudoku its kinds, the logic games one tiered Classic kind, and Word Guess none', () => {
    expect(variantsOf('sudoku').filter((v) => !v.soon).map((v) => v.id)).toEqual([
      'classic', 'mini', 'diagonal', 'windoku', 'disjoint', 'knight', 'king', 'nonconsec', 'killer', 'thermo', 'jigsaw',
      'arrow', 'sandwich', 'renban', 'kropki', 'little', 'consecutive', 'even-odd', 'odd-even', 'outside', 'inequality', 'kropki-pairs',
      ...expansion,
    ]);
    for (const g of ['queens', 'tango']) expect(variantsOf(g).map((v) => v.id)).toEqual(['classic']);
    expect(variantsOf('patches').map((v) => v.id)).toEqual(['classic', 'numbers', 'shapes']);
    expect(variantsOf('zip').map((v) => v.id)).toEqual(['classic', 'walls', 'holes']);
    expect(variantsOf('word-guess')).toEqual([]);
  });

  it('lists one track per variant', () => {
    const tiers = ['easy', 'medium', 'hard', 'challenging', 'insane'];
    expect(PRACTICE_TRACKS.map((t) => t.track)).toEqual([
      ...['queens', 'tango'].flatMap((g) => tiers.map((t) => `${g}-classic-${t}`)),
      ...['classic', 'mini'].flatMap((k) => tiers.map((t) => `sudoku-${k}-${t}`)),
      'sudoku-diagonal',
      'sudoku-windoku',
      'sudoku-disjoint',
      'sudoku-knight',
      'sudoku-king',
      'sudoku-nonconsec',
      ...['killer', 'thermo', 'jigsaw', 'arrow', 'sandwich', 'renban', 'kropki', 'little', 'consecutive', 'even-odd', 'odd-even', 'outside', 'inequality', 'kropki-pairs'].map((k) => `sudoku-${k}`),
      ...expansion.map((k) => `sudoku-${k}`),
      ...tiers.map((t) => `zip-classic-${t}`),
      'zip-walls',
      'zip-holes',
      ...tiers.map((t) => `patches-classic-${t}`),
      'patches-numbers',
      'patches-shapes',
    ]);
  });

  it('links to the map and the game', () => {
    expect(mapLink('sudoku', 'mini-hard')).toEqual(['/games', 'sudoku', 'mini-hard', 'levels']);
    expect(mapLink('zip')).toEqual(['/games', 'zip', 'levels']);
    expect(playLink('sudoku', 'classic-insane')).toEqual(['/games', 'sudoku', 'classic-insane']);
  });

  it('sends Sudoku to the chooser and other games straight to their map', () => {
    expect(practiceEntry('sudoku')).toEqual(['/games', 'sudoku']);
    expect(practiceEntry('queens')).toEqual(['/games', 'queens', 'classic']);
    expect(practiceEntry('zip')).toEqual(['/games', 'zip']);
    expect(practiceEntry('word-guess')).toEqual(['/games', 'word-guess']);
  });

  it('sorts every game into a category and marks only the finished mind games as live', () => {
    expect(GAMES.every((g) => g.category)).toBe(true);
    const mind = GAMES.filter((g) => g.category === 'mind');
    expect(mind.length).toBeGreaterThanOrEqual(12);
    expect(mind.every((g) => !g.daily && g.skill)).toBe(true);
    // Word games that are played on the mind-training screen carry a skill too, and are listed with them.
    expect(GAMES.filter((g) => g.live && g.skill).map((g) => g.id).sort()).toEqual([...MIND_LIVE].sort());
    expect(new Set(GAMES.map((g) => g.id)).size).toBe(GAMES.length);
  });

  it('lists what is coming soon for a live game, including Sudoku kinds that are still planned', () => {
    expect(soonKindsOf('sudoku')).toEqual([]);
    expect(soonKindsOf('word-guess').length).toBeGreaterThan(0);
    expect(soonKindsOf('pinpoint')).toEqual([]);
  });
});
