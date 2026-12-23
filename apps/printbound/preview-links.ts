export let previewPath = (key: string) =>
  'preview?book=' + encodeURIComponent(key)

/// seen({ role: 'interior', number: 8, spread: true }) -> 'Pages 8 and 9'
export let seen = (
  { role, number, spread }: { role: string; number: number; spread?: true },
) =>
  role === 'cover'
    ? 'Cover'
    : spread
    ? `Pages ${number} and ${number + 1}`
    : `Page ${number}`

type Region = { x: number; y: number; width: number; height: number }

/** Where page `index` of the book at `at` is drawn `width` pixels wide,
 * only its `region` (in fractions of the page) when one is given. */
export let pageImage = (
  at: string,
  index: number,
  width: number,
  region?: Region,
) =>
  `${at}&page=${index}&width=${width}` +
  (region ? `&crop=${[region.x, region.y, region.width, region.height]}` : '')
