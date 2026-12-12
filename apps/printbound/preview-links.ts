export let previewPath = (key: string) =>
  'preview?book=' + encodeURIComponent(key)

export let seen = (page: { role: string; number: number }) =>
  page.role === 'cover' ? 'Cover' : `Page ${page.number}`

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
