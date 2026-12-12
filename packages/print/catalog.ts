// Every book the printer prints, as data: its trims, inks, qualities,
// bindings and papers, the page counts each takes and what one copy costs,
// read from the printer's product specification sheet by
// bin/print-catalog.ts. A book is named by its package id (the printer's
// SKU), `trim.ink.quality.binding.paper.finish`, whose finish holds the
// cover's coating and, for a linen hardcover, its cloth and foil.
import data from './catalog.json' with { type: 'json' }

export type Binding = 'perfect' | 'casewrap' | 'linen' | 'coil' | 'saddle'

/** One printable book, before its cover finish. Costs are US cents. */
export type Book = {
  /** `trim.ink.quality.binding.paper`. */
  core: string
  trim: string
  ink: string
  quality: string
  binding: Binding
  paper: string
  minimum: number
  maximum: number
  base: number
  page: number
}

/** Each part of a package id: its code, the word a buyer or their AI
 * chooses it by, and how a buyer reads it. */
export type Words<K extends string = string> = [string, K, string][]
let words = <K extends string>(rows: Words<K>): Words<K> => rows

export let inks: Words = words([
  ['BW', 'bw', 'black and white'],
  ['FC', 'color', 'full color'],
])
export let qualities: Words = words([
  ['STD', 'standard', 'standard'],
  ['PRE', 'premium', 'premium'],
])
export let bindings: Words<Binding> = words<Binding>([
  ['PB', 'perfect', 'paperback'],
  ['CW', 'casewrap', 'hardcover'],
  ['LW', 'linen', 'linen hardcover with a dust jacket'],
  ['CO', 'coil', 'coil-bound (lies flat)'],
  ['SS', 'saddle', 'stapled booklet'],
])
export let papers: Words = words([
  ['060UW444', 'white', '60# white'],
  ['060UC444', 'cream', '60# cream'],
  ['080CW444', 'coated', '80# coated white'],
  ['070CW460', 'coated70', '70# coated white'],
])
export let finishes: Words = words([
  ['G', 'gloss', 'gloss cover'],
  ['M', 'matte', 'matte cover'],
])
export let linens: Words = words([
  ['N', 'navy', 'navy linen'],
  ['G', 'gray', 'gray linen'],
  ['R', 'red', 'red linen'],
  ['B', 'black', 'black linen'],
  ['T', 'tan', 'tan linen'],
  ['F', 'forest', 'forest linen'],
])
export let foils: Words = words([
  ['G', 'gold', 'gold foil'],
  ['B', 'black', 'black foil'],
  ['W', 'white', 'white foil'],
])

/** The printer's names for its trims. */
let names: Record<string, string> = {
  '0425X0687': 'Pocketbook',
  '0500X0800': 'Novella',
  '0550X0850': 'Digest',
  '0583X0827': 'A5',
  '0600X0900': 'US Trade',
  '0614X0921': 'Royal',
  '0663X1025': 'Comic',
  '0700X1000': 'Executive',
  '0744X0968': 'Crown Quarto',
  '0750X0750': 'Small Square',
  '0827X1169': 'A4',
  '0850X0850': 'Square',
  '0850X1100': 'US Letter',
  '0900X0700': 'Landscape',
  '1100X0850': 'US Letter Landscape',
  '1169X0827': 'A4 Landscape',
}

export type Trim = {
  code: string
  id: string
  name: string
  width: number
  height: number
}
/** Each trim, its size in inches and its id, `6x9`. */
export let trims: Trim[] = Object.entries(
  data.trims as unknown as Record<string, [number, number]>,
).map(([code, [width, height]]) => ({
  code,
  id: `${width}x${height}`,
  name: names[code] ?? code,
  width,
  height,
}))

let code = <K extends string>(rows: [string, K, string][], word: string) =>
  rows.find((row) => row[1] === word)?.[0]
let word = <K extends string>(rows: [string, K, string][], code: string) =>
  rows.find((row) => row[0] === code)?.[1]
let said = <K extends string>(rows: [string, K, string][], value: string) =>
  rows.find((row) => row[0] === value || row[1] === value)?.[2] ?? value

export let books: Book[] =
  (data.books as [string, number, number, number, number][])
    .map(([core, minimum, maximum, base, page]) => {
      let [trim, ink, quality, binding, paper] = core.split('.')
      return {
        core,
        trim,
        ink,
        quality,
        binding: word(bindings, binding)!,
        paper,
        minimum,
        maximum,
        base,
        page,
      }
    })
let byCore = new Map(books.map((book) => [book.core, book]))

/** The comic and magazine papers print the inside of the cover too. */
export let inside = (book: Pick<Book, 'paper'>) => book.paper === '070CW460'

/** A package id in the printer's dotted form; the legacy undotted one,
 * which it takes until 2027-02-01, is the same book. */
/// dotted('0850X1100BWSTDPB060UW444MXX') -> '0850X1100.BW.STD.PB.060UW444.MXX'
export let dotted = (sku: string): string =>
  /^\d{4}X\d{4}[A-Z]{7}\d{3}[A-Z]{2}\d{3}[A-Z]{3}$/.test(sku)
    ? [
      sku.slice(0, 9),
      sku.slice(9, 11),
      sku.slice(11, 14),
      sku.slice(14, 16),
      sku.slice(16, 24),
      sku.slice(24),
    ].join('.')
    : sku

/** The book a package id names, and its finish, or nothing when the printer
 * doesn't print it. */
/// book('0600X0900.BW.STD.PB.060UW444.MXX')?.binding -> 'perfect'
/// book('0600X0900.BW.STD.PB.060UW444.MNG') -> undefined
/// book('0600X0900.BW.STD.LW.060UW444.MNG')?.binding -> 'linen'
/// book('0850X1100BWSTDPB060UW444MXX')?.core -> '0850X1100.BW.STD.PB.060UW444'
export let book = (
  sku: string,
): (Book & { finish: string; linen?: string; foil?: string }) | undefined => {
  let parts = dotted(sku).split('.')
  let found = parts.length === 6 && byCore.get(parts.slice(0, 5).join('.'))
  if (!found) return
  let [finish, linen, foil] = parts[5]
  if (!code(finishes, word(finishes, finish) ?? '')) return
  if (found.binding === 'linen') {
    return word(linens, linen) && word(foils, foil)
      ? { ...found, finish, linen, foil }
      : undefined
  }
  return linen === (inside(found) ? 'I' : 'X') && foil === 'X'
    ? { ...found, finish }
    : undefined
}

/** What the printer charges to print one copy of `pages` pages, in cents,
 * before its fee on each order. */
/// cost('0900X0700.FC.PRE.CW.080CW444.GXX', 32) -> 1785
/// cost('0600X0900.BW.STD.PB.060UW444.MXX', 300) -> 949
export let cost = (sku: string, pages: number): number => {
  let found = book(sku)
  if (!found) throw new Error(`The printer prints no ${sku}`)
  return Math.round(found.base + found.page * pages)
}

/** A book as a buyer chooses it: each part by its word. A part left out
 * comes from the kind of book. */
export type Choice = {
  kind?: Kind
  trim?: string
  binding?: Binding
  color?: 'bw' | 'color'
  quality?: 'standard' | 'premium'
  paper?: 'white' | 'cream' | 'coated' | 'coated70'
  finish?: 'gloss' | 'matte'
  linen?: 'navy' | 'gray' | 'red' | 'black' | 'tan' | 'forest'
  foil?: 'gold' | 'black' | 'white'
}
export type Part = Exclude<keyof Choice, 'kind'>

/** The usual book of each kind. */
export let kinds = {
  picture: {
    trim: '9x7',
    binding: 'casewrap',
    color: 'color',
    quality: 'premium',
    paper: 'coated',
    finish: 'gloss',
  },
  novel: {
    trim: '6x9',
    binding: 'perfect',
    color: 'bw',
    quality: 'standard',
    paper: 'cream',
    finish: 'matte',
  },
  cookbook: {
    trim: '8.5x11',
    binding: 'coil',
    color: 'color',
    quality: 'standard',
    paper: 'coated',
    finish: 'gloss',
  },
  comic: {
    trim: '6.625x10.25',
    binding: 'perfect',
    color: 'color',
    quality: 'premium',
    paper: 'coated70',
    finish: 'gloss',
  },
  journal: {
    trim: '5.83x8.27',
    binding: 'coil',
    color: 'bw',
    quality: 'standard',
    paper: 'white',
    finish: 'matte',
  },
  photo: {
    trim: '11x8.5',
    binding: 'casewrap',
    color: 'color',
    quality: 'premium',
    paper: 'coated',
    finish: 'gloss',
  },
} satisfies Record<string, Required<Omit<Choice, 'kind' | 'linen' | 'foil'>>>
export type Kind = keyof typeof kinds

/** A trim by its id (`6x9`), its printer's name (`US Trade`) or its code. */
/// trim('6x9')?.code -> '0600X0900'
/// trim('us letter landscape')?.id -> '11x8.5'
/// trim('6.63x10.25')?.name -> 'Comic'
export let trim = (value: string): Trim | undefined => {
  let v = value.trim().toLowerCase().replace(/\s*[x×]\s*/, 'x').replace(
    /["”]|\s*in(ches)?\b/g,
    '',
  )
  let near = (a: number, b: number) => Math.abs(a - b) < 0.01
  let [w, h] = v.split('x').map(Number)
  return trims.find((t) =>
    t.code.toLowerCase() === v || t.name.toLowerCase() === v ||
    (near(t.width, w) || near(Math.round(t.width * 100) / 100, w)) &&
      near(t.height, h)
  )
}

/** A book's parts in a buyer's words. */
let parts = (
  b: Book,
): Record<Exclude<Part, 'finish' | 'linen' | 'foil'>, string> => ({
  trim: trims.find((t) => t.code === b.trim)!.id,
  binding: b.binding,
  color: word(inks, b.ink)!,
  quality: word(qualities, b.quality)!,
  paper: word(papers, b.paper)!,
})

// Which parts a choice gives up first to find a book the printer prints.
let order: Part[] = ['binding', 'color', 'trim', 'quality', 'paper']

/** The pages a book of `binding` is printed with: a stapled booklet's in
 * fours, any other's in twos. */
export let multiple = (binding: Binding) => binding === 'saddle' ? 4 : 2

/** The printer's book nearest `wanted`: one that is everything `fixed`
 * names and holds `pages`, and of those the one that keeps most of the
 * rest, the earlier parts first. */
let nearest = (
  wanted: Choice,
  fixed: Choice,
  pages?: number,
): Book | undefined => {
  let kept = (b: Book, part: Part) =>
    wanted[part] === parts(b)[part as keyof ReturnType<typeof parts>]
  // A trim given up for another goes to the nearest in shape, then size.
  let size = wanted.trim ? trim(wanted.trim) : undefined
  let far = (b: Book) => {
    let t = trims.find((t) => t.code === b.trim)!
    return size
      ? Math.abs(Math.log(t.width / t.height / (size.width / size.height))) +
        Math.abs(Math.log(t.width * t.height / (size.width * size.height))) /
          10
      : 0
  }
  let score = (b: Book) =>
    order.reduce(
      (sum, part, i) => sum + (kept(b, part) ? 2 ** (9 - i) : 0),
      0,
    ) - Math.min(far(b), 1)
  let fits = books.filter((b) =>
    order.every((part) =>
      fixed[part] === undefined ||
      fixed[part] === parts(b)[part as keyof ReturnType<typeof parts>]
    ) &&
    (pages === undefined ||
      Math.ceil(pages / multiple(b.binding)) * multiple(b.binding) <=
        b.maximum)
  )
  return fits.reduce<Book | undefined>(
    (best, b) => !best || score(b) > score(best) ? b : best,
    undefined,
  )
}

/** `choice` with its trim by its id and every other part checked. */
let normal = (choice: Choice): Choice => {
  let out: Choice = { ...choice }
  if (choice.trim !== undefined) {
    let t = trim(choice.trim)
    if (!t) {
      throw new RangeError(
        `There is no ${choice.trim} trim. Choose one of ${
          trims.map((t) => t.id).join(', ')
        }.`,
      )
    }
    out.trim = t.id
  }
  let rows: [keyof Choice, [string, string, string][]][] = [
    ['binding', bindings],
    ['color', inks],
    ['quality', qualities],
    ['paper', papers],
    ['finish', finishes],
    ['linen', linens],
    ['foil', foils],
    ['kind', Object.keys(kinds).map((kind) => ['', kind, kind])],
  ]
  for (let [part, values] of rows) {
    let value = choice[part]
    if (value !== undefined && !values.some((row) => row[1] === value)) {
      throw new RangeError(
        `There is no ${value} ${part}. Choose one of ${
          values.map((row) => row[1]).join(', ')
        }.`,
      )
    }
  }
  return out
}

let described = (choice: Choice) =>
  order.flatMap((part) => choice[part] ? [`${part} ${choice[part]}`] : [])
    .join(', ')

/** The package id of the book nearest `wanted` that is all `fixed` names
 * and holds `pages`, or a refusal that says why there is none. */
let pick = (wanted: Choice, fixed: Choice, pages?: number): string => {
  let found = nearest(wanted, fixed, pages)
  if (!found) {
    let most = nearest(wanted, fixed)
    throw new RangeError(
      most
        ? `A ${
          said(bindings, most.binding)
        } like that holds at most ${most.maximum} pages; this book has ${pages}.`
        : `The printer doesn't print ${
          described(fixed)
        } together. Leave one out to see what it does.`,
    )
  }
  let finish = code(
    finishes,
    wanted.finish ?? (found.ink === 'BW' ? 'matte' : 'gloss'),
  )!
  return `${found.core}.${
    found.binding === 'linen'
      ? finish + code(linens, wanted.linen ?? 'navy') +
        code(foils, wanted.foil ?? 'gold')
      : finish + (inside(found) ? 'I' : 'X') + 'X'
  }`
}

/** The package id of the book `choice` names, for a book of `pages` pages:
 * every part it names, the rest its kind's usual (a picture book's when it
 * names no kind) wherever the printer prints them together. */
/// choose({ kind: 'novel' }) -> '0600X0900.BW.STD.PB.060UC444.MXX'
/// choose({ kind: 'novel', binding: 'linen' }) -> '0600X0900.BW.STD.LW.060UC444.MNG'
/// choose({ trim: 'comic' }) -> '0663X1025.FC.PRE.PB.070CW460.GIX'
/// choose({ kind: 'picture' }, 60) -> '0900X0700.FC.PRE.CW.080CW444.GXX'
/// choose({ binding: 'saddle' }, 60) throws 'holds at most 48 pages'
export let choose = (choice: Choice = {}, pages?: number): string => {
  let fixed = normal(choice)
  return pick({ ...kinds[fixed.kind ?? 'picture'], ...fixed }, fixed, pages)
}

/** A book's parts in a buyer's words, from its package id. */
/// choice('0600X0900.BW.STD.LW.060UC444.MNG') -> { trim: '6x9', binding: 'linen', color: 'bw', quality: 'standard', paper: 'cream', finish: 'matte', linen: 'navy', foil: 'gold' }
export let choice = (sku: string): Choice => {
  let b = book(sku)
  if (!b) throw new RangeError(`The printer prints no ${sku}`)
  return {
    ...parts(b),
    finish: word(finishes, b.finish),
    ...(b.linen &&
      { linen: word(linens, b.linen), foil: word(foils, b.foil!) }),
  } as Choice
}

/** Every value of every part `sku`'s book could have instead at `pages`
 * pages, each with the package id of the book that changes that part and
 * as little else as the printer allows. */
export let alternatives = (
  sku: string,
  pages?: number,
): Record<Part, { value: string; words: string; sku: string }[]> => {
  let now = choice(sku)
  let linen = now.binding === 'linen'
  let rows: Record<Part, [string, string, string][]> = {
    trim: trims.map((
      t,
    ) => [t.code, t.id, `${t.name}, ${t.width}×${t.height} in`]),
    binding: bindings,
    color: inks,
    quality: qualities,
    paper: papers,
    finish: finishes,
    linen: linen ? linens : [],
    foil: linen ? foils : [],
  }
  return Object.fromEntries(
    (Object.keys(rows) as Part[]).map((part) => [
      part,
      rows[part].flatMap(([, value, words]) => {
        try {
          let fixed = { [part]: value } as Choice
          return [{
            value,
            words,
            sku: pick({ ...now, ...fixed }, fixed, pages),
          }]
        } catch {
          return []
        }
      }),
    ]),
  ) as ReturnType<typeof alternatives>
}
