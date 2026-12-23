// How far something shared has spread, in words: how many other spaces
// installed it and how they rate it. The gallery's cards and pages and the
// tools that credit a maker all say it this way.

/** The mean of each counting space's latest stars, and how many spaces. */
export type Stars = { stars: number; count: number }

/** How many other spaces installed a copy of something shared, said as a
 * line: what its maker is credited with (T-131912). */
/// installedBy(1) -> 'Installed by 1 other space'
/// installedBy(2) -> 'Installed by 2 other spaces'
export let installedBy = (n: number): string =>
  `Installed by ${n} other ${n == 1 ? 'space' : 'spaces'}`

/** How the spaces that installed something rate it, as a line (T-160643). */
/// ratedAs({ stars: 4.5, count: 2 }) -> 'Rated 4.5 of 5 by 2 spaces'
/// ratedAs({ stars: 4, count: 1 }) -> 'Rated 4 of 5 by 1 space'
export let ratedAs = ({ stars, count }: Stars): string =>
  `Rated ${Number(stars.toFixed(1))} of 5 by ${count} ${
    count == 1 ? 'space' : 'spaces'
  }`
