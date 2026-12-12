export type Product = {
  id: string
  sku: string
  width: number
  height: number
  bleed: number
  binding: 'perfect' | 'saddle' | 'casewrap'
  minimum: number
  multiple: number
  maximum: number
  ppi: number
  /** The resolution artwork is made for. */
  dpi: number
  /** The least resolution accepted at print size; `dpi` when unset. */
  floor?: number
  /** Whether artwork may carry live, unflattened transparency. */
  transparency?: boolean
  coloring: boolean
  round?: boolean
}

let product = (
  id: string,
  sku: string,
  width: number,
  height: number,
  extra: Partial<Product> = {},
): Product => ({
  id,
  sku,
  width: width * 72,
  height: height * 72,
  bleed: 9,
  binding: 'perfect',
  minimum: 32,
  multiple: 2,
  maximum: 800,
  ppi: 444,
  dpi: 300,
  coloring: false,
  ...extra,
})

export let products: Record<string, Product> = {
  text: product('text', '0600X0900.BW.STD.PB.060UC444.MXX', 6, 9),
  picture: product('picture', '0900X0700.FC.PRE.PB.080CW444.GXX', 9, 7, {
    multiple: 4,
  }),
  hardcover: product('hardcover', '0900X0700.FC.PRE.CW.080CW444.GXX', 9, 7, {
    multiple: 4,
    binding: 'casewrap',
  }),
  'hardcover-portrait': product(
    'hardcover-portrait',
    '0850X1100.FC.PRE.CW.080CW444.GXX',
    8.5,
    11,
    { multiple: 4, binding: 'casewrap' },
  ),
  'hardcover-square': product(
    'hardcover-square',
    '0850X0850.FC.PRE.CW.080CW444.GXX',
    8.5,
    8.5,
    { multiple: 4, binding: 'casewrap' },
  ),
  coloring: product('coloring', '0850X1100BWSTDPB060UW444MXX', 8.5, 11, {
    coloring: true,
    round: true,
  }),
  booklet: product('booklet', '0850X1100BWSTDSS060UW444MXX', 8.5, 11, {
    coloring: true,
    round: true,
    binding: 'saddle',
    minimum: 8,
    multiple: 4,
    maximum: 48,
  }),
}

/// format(products.hardcover) -> '9×7 premium hardcover'
/// format(products.text) -> '6×9 standard paperback'
/** A product's binding in a buyer's words. */
export let bound = (p: Product): string =>
  ({ casewrap: 'hardcover', perfect: 'paperback', saddle: 'booklet' })[
    p.binding
  ]

/** A product as a buyer reads it: its trim in inches, its print quality and
 * its binding. */
export let format = (p: Product): string =>
  [
    `${p.width / 72}×${p.height / 72}`,
    /PRE/.test(p.sku) ? 'premium' : 'standard',
    bound(p),
  ].join(' ')

/** Lulu's shipping levels in a buyer's words, slowest first. */
export let shipping: Record<string, string> = {
  MAIL: 'Standard',
  PRIORITY_MAIL: 'Priority mail',
  GROUND: 'Ground',
  EXPEDITED: 'Expedited',
  EXPRESS: 'Express (fastest)',
}

export let count = (spec: Product, pages: number): number => {
  let n = Math.ceil(Math.max(pages, spec.minimum) / spec.multiple) *
    spec.multiple
  if (!Number.isInteger(pages) || pages < 1 || n > spec.maximum) {
    throw new Error('Document page count is outside the product binding')
  }
  return n
}

// Bindery's measured casewrap board bands; a hinge is a fold inside a panel,
// so it does not add width. Units here and throughout the PDF modules are pt.
let bands = [
  [84, .25],
  [140, .5],
  [168, .625],
  [194, .6875],
  [222, .75],
  [250, .8125],
  [278, .875],
  [306, .9375],
  [334, 1],
  [360, 1.0625],
  [388, 1.125],
  [416, 1.1875],
  [444, 1.25],
  [472, 1.3125],
  [500, 1.375],
  [528, 1.4375],
  [556, 1.5],
  [582, 1.5625],
  [610, 1.625],
  [638, 1.6875],
  [666, 1.75],
  [694, 1.8125],
  [722, 1.875],
  [750, 1.9375],
  [778, 2],
  [798, 2.0625],
  [800, 2.125],
]

/** A cover's wraparound sheet: its size, spine and panel offsets, in pt. */
export type Geometry = {
  width: number
  height: number
  spine: number
  edge: number
  back: number
  front: number
  text: boolean
  safe: number
}

export let geometry = (spec: Product, pages: number): Geometry => {
  if (count(spec, pages) != pages) {
    throw new Error('Unpadded interior page count')
  }
  let edge = spec.binding == 'casewrap' ? 63 : spec.bleed
  let raw = spec.binding == 'saddle'
    ? 0
    : spec.binding == 'casewrap'
    ? (bands.find(([last]) => pages <= last)?.[1] ?? NaN) * 72
    : (pages / spec.ppi + .06) * 72
  let width = 2 * (spec.width + edge) + raw
  if (spec.round) width = Math.round(width)
  let spine = width - 2 * (spec.width + edge)
  return {
    width,
    height: spec.height + 2 * edge,
    spine,
    edge,
    back: edge,
    front: edge + spec.width + spine,
    text: spine >= 18,
    safe: spec.binding == 'casewrap' ? 54 : 36,
  }
}

/// front(products.text, 120) -> { x: 0.5131, y: 0.0135, width: 0.4769, height: 0.973 }
/** Where the front cover sits, to its trim, on the wrap of `spec` around
 * `pages` interior pages, as fractions of the wrap's width and height. */
export let front = (spec: Product, pages: number): Box => {
  let wrap = geometry(spec, pages)
  let share = (part: number, whole: number) =>
    Math.round(part / whole * 1e4) / 1e4
  return {
    x: share(wrap.front, wrap.width),
    y: share(wrap.edge, wrap.height),
    width: share(spec.width, wrap.width),
    height: share(spec.height, wrap.height),
  }
}

export let fit = (
  width: number,
  height: number,
  box: Box,
  cover = false,
): Box => {
  let scale = (cover ? Math.max : Math.min)(
    box.width / width,
    box.height / height,
  )
  return {
    x: box.x + (box.width - width * scale) / 2,
    y: box.y + (box.height - height * scale) / 2,
    width: width * scale,
    height: height * scale,
  }
}

/** GPT Image draws on a 16px grid, up to 3840px per side and 8,294,400px.
 * Coloring books share a canvas across the studio's page counts. */
export let canvas = (
  spec: Product,
  box: Geometry,
): { width: number; height: number } => {
  if (spec.coloring) return { width: 3552, height: 2304 }
  let ratio = box.width / box.height
  let grid = (n: number) => Math.floor(n / 16) * 16
  let width = Math.min(3840, grid(Math.sqrt(8294400 * ratio)))
  let height = grid(Math.min(width / ratio + 8, 8294400 / width))
  return { width, height }
}

/** A single generated sheet prints at the resolution of the full canvas.
 * Keep the source pixels intact. Interior and supplied PDF limits stand. */
export let wrapFloor = (spec: Product, box: Geometry): number => {
  let { width, height } = canvas(spec, box)
  return Math.min(
    floor(spec),
    Math.floor(72 * Math.min(width / box.width, height / box.height)),
  )
}

/** The least resolution a page's artwork may have at print size. */
export let floor = (spec: Product) => spec.floor ?? spec.dpi

// Products bound and printed alike in different shapes.
let shapes = [['hardcover', 'hardcover-portrait', 'hardcover-square']]
let aspect = (width: number, height: number) => Math.log(width / height)

/** The product of `spec`'s kind whose trim is nearest a page's shape. */
export let shaped = (
  spec: Product,
  width: number,
  height: number,
): Product => {
  let kind = shapes.find((ids) => ids.includes(spec.id))
  let near = (p: Product) =>
    Math.abs(aspect(p.width, p.height) - aspect(width, height))
  return (kind?.map((id) => products[id]) ?? [spec])
    .reduce((a, b) => near(b) < near(a) ? b : a)
}

export type Box = { x: number; y: number; width: number; height: number }

/** How far a page's shape may differ from its trim's and still be enlarged
 * to fill it; beyond this the page is set whole inside the trim. */
let SHAPE = 1.04

/** Where a finished page's `region` (its bleed box) is drawn so that its
 * `trim` lands centred on `target`. The page fills `target` and, when it has
 * too little bleed of its own, is enlarged until it reaches `outer`'s edges.
 * A page whose shape differs from the target's more than `SHAPE` allows is
 * set whole inside `target`, trimmed to its own trim, unless `fill`. */
export let placed = (
  trim: Box,
  region: Box,
  target: Box,
  outer = target,
  fill = false,
): Box & { scale: number; region: Box } => {
  let cover = Math.max(target.width / trim.width, target.height / trim.height)
  let whole = Math.min(target.width / trim.width, target.height / trim.height)
  if (!fill && cover / whole > SHAPE) {
    return {
      ...fit(trim.width, trim.height, target),
      scale: whole,
      region: trim,
    }
  }
  let cx = target.x + target.width / 2, cy = target.y + target.height / 2
  let side = (inner: number, near: number, far: number, reach: number) =>
    reach / (inner / 2 + Math.max(0, Math.min(near, far)))
  let scale = Math.max(
    cover,
    side(
      trim.width,
      trim.x - region.x,
      region.x + region.width - trim.x - trim.width,
      Math.max(cx - outer.x, outer.x + outer.width - cx),
    ),
    side(
      trim.height,
      trim.y - region.y,
      region.y + region.height - trim.y - trim.height,
      Math.max(cy - outer.y, outer.y + outer.height - cy),
    ),
  )
  return {
    x: cx - (trim.x + trim.width / 2 - region.x) * scale,
    y: cy - (trim.y + trim.height / 2 - region.y) * scale,
    width: region.width * scale,
    height: region.height * scale,
    scale,
    region,
  }
}
