import {
  type Binding,
  bindings,
  book,
  dotted,
  finishes,
  foils,
  inks,
  linens,
  multiple,
  papers,
  qualities,
  trims,
} from './catalog.ts'

export type Product = {
  id: string
  sku: string
  width: number
  height: number
  bleed: number
  binding: Binding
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

// What GPT Image draws: a 16px grid, up to 3840px a side and 8,294,400px.
let SIDE = 3840, AREA = 8294400

/** The pixels to draw one page of `spec` at, bleed included, for the image
 * model: its print resolution, or as near as the model draws. */
/// art(products.hardcover) -> { width: 2784, height: 2176 }
/// art(products['hardcover-portrait']) -> { width: 2528, height: 3264 }
export let art = (spec: Product): { width: number; height: number } => {
  let w = (spec.width + 2 * spec.bleed) / 72
  let h = (spec.height + 2 * spec.bleed) / 72
  let dpi = Math.min(spec.dpi, SIDE / Math.max(w, h), Math.sqrt(AREA / (w * h)))
  let round = dpi < spec.dpi ? Math.floor : Math.ceil
  let side = (pt: number) => round((pt + 2 * spec.bleed) / 72 * dpi / 16) * 16
  return { width: side(spec.width), height: side(spec.height) }
}

/** The product a package id the printer prints is: its trim in pt, its
 * binding, the page counts it takes and its paper's bulk. A trim too large
 * for the image model to draw at 300 dpi accepts what it draws. */
let printed = (sku: string): Product | undefined => {
  let b = book(sku)
  if (!b) return
  let trim = trims.find((t) => t.code === b.trim)!
  let p: Product = {
    id: sku,
    sku,
    width: trim.width * 72,
    height: trim.height * 72,
    bleed: 9,
    binding: b.binding,
    minimum: b.minimum,
    multiple: multiple(b.binding),
    maximum: b.maximum,
    ppi: Number(b.paper.slice(-3)),
    dpi: 300,
    coloring: false,
  }
  let drawn = art(p)
  let least = Math.floor(
    72 * Math.min(
      drawn.width / (p.width + 2 * p.bleed),
      drawn.height / (p.height + 2 * p.bleed),
    ),
  )
  return least < p.dpi ? { ...p, floor: least } : p
}

let product = (
  id: string,
  sku: string,
  extra: Partial<Product> = {},
): Product => {
  let { floor, ...base } = printed(sku)!
  // A coloring book is drawn on a canvas of its own, at its own resolution.
  let p = { ...base, ...(!extra.coloring && floor && { floor }), id, ...extra }
  // The most pages it takes, in whole groups of its multiple.
  return { ...p, maximum: p.maximum - p.maximum % p.multiple }
}

/** The products an app names, each a package id with what it needs beyond
 * the printer's: picture books and booklets in fours, and coloring books on
 * a canvas of their own. */
export let products: Record<string, Product> = {
  text: product('text', '0600X0900.BW.STD.PB.060UW444.MXX'),
  picture: product('picture', '0900X0700.FC.PRE.PB.080CW444.GXX', {
    multiple: 4,
  }),
  hardcover: product('hardcover', '0900X0700.FC.PRE.CW.080CW444.GXX', {
    minimum: 32,
    multiple: 4,
  }),
  'hardcover-portrait': product(
    'hardcover-portrait',
    '0850X1100.FC.PRE.CW.080CW444.GXX',
    { minimum: 32, multiple: 4 },
  ),
  'hardcover-square': product(
    'hardcover-square',
    '0850X0850.FC.PRE.CW.080CW444.GXX',
    { minimum: 32, multiple: 4 },
  ),
  coloring: product('coloring', '0850X1100.BW.STD.PB.060UW444.MXX', {
    coloring: true,
    round: true,
  }),
  booklet: product('booklet', '0850X1100.BW.STD.SS.060UW444.MXX', {
    coloring: true,
    round: true,
    minimum: 8,
  }),
}

let named = new Map(Object.values(products).map((p) => [p.sku, p]))

/** The product `id` names: one of `products`, or any package id the
 * printer prints, as its named product when it is one. */
/// catalogued('hardcover')?.sku -> '0900X0700.FC.PRE.CW.080CW444.GXX'
/// catalogued('0900X0700.FC.PRE.CW.080CW444.GXX')?.id -> 'hardcover'
/// catalogued('0600X0900.BW.STD.LW.060UC444.MNG')?.binding -> 'linen'
/// catalogued('0600X0900.BW.STD.LW.060UC444.MXX') -> undefined
/// catalogued('0850X1100BWSTDPB060UW444MXX')?.id -> 'coloring'
export let catalogued = (id: string): Product | undefined =>
  Object.hasOwn(products, id)
    ? products[id]
    : named.get(dotted(id)) ?? printed(dotted(id))

/// bound(products.hardcover) -> 'hardcover'
/// bound(products.booklet) -> 'stapled booklet'
/** A product's binding in a buyer's words. */
export let bound = (p: Product): string =>
  bindings.find((row) => row[1] === p.binding)![2]

// The word for `code` in `rows`: a buyer's words, or with `at` 1 its name.
let part = (rows: [string, string, string][], code: string, at = 2) =>
  rows.find((row) => row[0] === code)?.[at]

/// format(products.hardcover) -> '9×7 premium hardcover, full color, gloss cover'
/// format(products.text) -> '6×9 standard paperback, black and white, matte cover'
/// format(catalogued('0600X0900.BW.STD.LW.060UC444.MNG')!) -> '6×9 standard linen hardcover with a dust jacket, black and white, 60# cream, matte cover, navy linen, gold foil'
/** A product as a buyer reads it: its trim in inches, its print quality,
 * its binding, its ink, any paper but white, and its cover. */
export let format = (p: Product): string => {
  let [, ink, quality, , paper, [finish, linen, foil]] = p.sku.split('.')
  return [
    `${+(p.width / 72).toFixed(3)}×${+(p.height / 72).toFixed(3)} ${
      part(qualities, quality)
    } ${bound(p)}`,
    part(inks, ink),
    /^060UW|^080CW/.test(paper) ? '' : part(papers, paper),
    part(finishes, finish),
    p.binding === 'linen' ? part(linens, linen) : '',
    p.binding === 'linen' ? part(foils, foil) : '',
  ].filter(Boolean).join(', ')
}

/// finish(products.hardcover) -> 'gloss'
/// finish(products.coloring) -> 'matte'
/** The cover's laminate, or a linen book's jacket's. */
export let finish = (p: Product): string =>
  part(finishes, p.sku.split('.')[5][0], 1)!

/// paper(products.picture) -> 'coated'
/// paper(products.booklet) -> 'white'
/// paper(catalogued('0600X0900.BW.STD.LW.060UC444.MNG')!) -> 'cream'
/** The interior's stock, by its name in `papers`. */
export let paper = (p: Product): string => part(papers, p.sku.split('.')[4], 1)!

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

/** A cover's wraparound sheet: its size, spine and panel offsets, in pt.
 * A linen hardcover's is its dust jacket, whose `flap` folds inside each
 * board; every other cover's flap is 0. */
export type Geometry = {
  width: number
  height: number
  spine: number
  edge: number
  flap: number
  back: number
  front: number
  text: boolean
  safe: number
}

/// Math.round(geometry(products.text, 100).width) -> 903
/// geometry(catalogued('0600X0900.BW.STD.LW.060UW444.MNG')!, 100) -> { width: 1458, height: 702, spine: 36, edge: 27, flap: 252, back: 279, front: 747, text: true, safe: 36 }
/// geometry(catalogued('0900X0700.FC.PRE.CO.080CW444.GXX')!, 32).width -> 1314
export let geometry = (spec: Product, pages: number): Geometry => {
  if (count(spec, pages) != pages) {
    throw new Error('Unpadded interior page count')
  }
  // Lulu's cover-dimensions for each binding (2026-12-12): a casewrap
  // board turns in 63 pt, a dust jacket overhangs its board by 27 pt and
  // folds a 252 pt flap inside it, and a coil or stapled book has no spine.
  let boards = spec.binding == 'casewrap' || spec.binding == 'linen'
  let edge = spec.binding == 'casewrap'
    ? 63
    : spec.binding == 'linen'
    ? 27
    : spec.bleed
  let flap = spec.binding == 'linen' ? 252 : 0
  let raw = spec.binding == 'saddle' || spec.binding == 'coil'
    ? 0
    : boards
    ? (bands.find(([last]) => pages <= last)?.[1] ?? NaN) * 72
    : (pages / spec.ppi + .06) * 72
  let width = 2 * (spec.width + edge + flap) + raw
  if (spec.round) width = Math.round(width)
  let spine = width - 2 * (spec.width + edge + flap)
  return {
    width,
    height: spec.height + 2 * edge,
    spine,
    edge,
    flap,
    back: edge + flap,
    front: edge + flap + spec.width + spine,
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

/// shown(products.hardcover, 32) -> { x: 54, y: 54, width: 1332, height: 522 }
/// shown(products.picture, 32).x -> 0
/** The part of the wrap of `spec` around `pages` pages that the finished
 * book shows, in pt: its back, spine and front with their bleed, short of a
 * hardcover's turn-ins and a dust jacket's flaps, which fold out of sight. A
 * wrap is drawn for this alone, and reflected over the folds to the sheet's
 * edges, so nothing drawn can fold out of sight. */
export let shown = (spec: Product, pages: number): Box => {
  let g = geometry(spec, pages), fold = g.edge - spec.bleed
  return {
    x: fold + g.flap,
    y: fold,
    width: g.width - 2 * (fold + g.flap),
    height: g.height - 2 * fold,
  }
}

/** GPT Image draws on a 16px grid, up to 3840px per side and 8,294,400px.
 * Coloring books share a canvas across the studio's page counts. */
export let canvas = (
  spec: Product,
  box: { width: number; height: number },
): { width: number; height: number } => {
  if (spec.coloring) return { width: 3552, height: 2304 }
  let ratio = box.width / box.height
  let grid = (n: number) => Math.floor(n / 16) * 16
  let width = Math.min(3840, grid(Math.sqrt(8294400 * ratio)))
  let height = grid(Math.min(width / ratio + 8, 8294400 / width))
  return { width, height }
}

// The least and the usual width two drawings of one picture share, in pixels.
let SHARED = 512, SHARE = 1024

/** The two drawings that make one picture of `box` (in pt), wider than the
 * model draws at print resolution: `right` is drawn first, and `left` carries
 * it on past its left edge, repeating the `shared` strip where they are joined
 * (`join`, in ./join.ts). A picture too tall for two drawings at `spec.dpi`
 * is drawn as near to it as two reach. */
/// pair(products.hardcover, shown(products.hardcover, 32)) -> { width: 5550, height: 2176, right: 3808, left: 2768, shared: 1026 }
/// pair(products.coloring, shown(products.coloring, 32)).height -> 3104
export let pair = (
  spec: Product,
  box: { width: number; height: number },
): {
  width: number
  height: number
  right: number
  left: number
  shared: number
} => {
  let height = Math.ceil(box.height / 72 * spec.dpi / 16) * 16
  for (;; height -= 16) {
    let dpi = Math.min(spec.dpi, height / box.height * 72)
    let width = Math.ceil(box.width / 72 * dpi)
    let most = Math.min(SIDE, Math.floor(AREA / height / 16) * 16)
    if (2 * most - SHARED < width) continue
    let rest = Math.ceil((width - most + SHARE) / 16) * 16
    let left = Math.min(most, rest)
    return { width, height, right: most, left, shared: most + left - width }
  }
}

/** How far the binding hides a spread on each side of its fold, as a share of
 * the picture's width. */
export let GUTTER = .05

/// spread(products.hardcover) -> { x: 0, y: 0, width: 1314, height: 522 }
/** One picture across two facing pages of `spec`, bleed included, in pt. */
export let spread = (spec: Product): Box => ({
  x: 0,
  y: 0,
  width: 2 * (spec.width + spec.bleed),
  height: spec.height + 2 * spec.bleed,
})

/** A generated wrap prints at the resolution of its canvas over what the
 * book shows. Keep the source pixels intact. Interior and supplied PDF limits
 * stand. */
export let wrapFloor = (spec: Product, pages: number): number => {
  let box = shown(spec, pages), { width, height } = canvas(spec, box)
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
