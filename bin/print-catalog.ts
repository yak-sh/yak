// Write packages/print/catalog.json from Lulu's product specification sheet,
// the catalog its Print API documentation publishes: every book it prints,
// its page-count limits and what one copy costs in US dollars.
//
//   deno run -A bin/print-catalog.ts [sheet.xlsx]
//
// Without a path it downloads the sheet. Each book is kept once for its
// trim, ink, quality, binding and paper; the cover finish, linen and foil
// don't change its price or limits beyond the strictest of them, which is
// kept. Calendars (wire-o) aren't books.
import { strFromU8, unzipSync } from 'fflate'

let SHEET = 'https://assets.lulu.com/media/specs/lulu-print-api-spec-sheet.xlsx'
let out = new URL('../packages/print/catalog.json', import.meta.url)

let bytes = Deno.args[0]
  ? await Deno.readFile(Deno.args[0])
  : new Uint8Array(await (await fetch(SHEET)).arrayBuffer())
let zip = unzipSync(bytes)
let xml = (path: string) => strFromU8(zip[path])
let text = (s: string) =>
  s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
let strings = [...xml('xl/sharedStrings.xml').matchAll(/<si>(.*?)<\/si>/gs)]
  .map(([, si]) => text(si))
let rows = [
  ...xml('xl/worksheets/sheet2.xml').matchAll(/<row[^>]*>(.*?)<\/row>/gs),
]
  .map(([, row]) =>
    [...row.matchAll(/<c ([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)].map(
      ([, attrs, body]) => {
        let value = body?.match(/<v>(.*?)<\/v>/s)?.[1] ?? ''
        return /t="s"/.test(attrs) && value ? strings[+value] : text(value)
      },
    )
  )
let [head, ...data] = rows
let column = (name: string) => {
  let i = head.indexOf(name)
  if (i < 0) throw new Error(`The sheet has no column ${name}`)
  return i
}
let [sku, min, max, base, page, width, height] = [
  'New SKU - March 31 2026',
  'Min Page',
  'Max Page',
  'Base Price-USD',
  'Per Page Price-USD',
  'Trim Width (in)',
  'Trim Height (in)',
].map(column)

type Book = [string, number, number, number, number]
let books = new Map<string, Book>()
let trims: Record<string, [number, number]> = {}
for (let row of data) {
  let id = row[sku]?.trim()
  if (!id || /\.WO\./.test(id)) continue
  let core = id.split('.').slice(0, 5).join('.')
  let cents = (dollars: string) => +(Number(dollars) * 100).toFixed(2)
  let book: Book = [
    core,
    Number(row[min]),
    Number(row[max]),
    cents(row[base]),
    cents(row[page]),
  ]
  let seen = books.get(core)
  if (seen && (seen[3] !== book[3] || seen[4] !== book[4])) {
    throw new Error(`${core} has two prices`)
  }
  books.set(
    core,
    seen
      ? [
        core,
        Math.max(seen[1], book[1]),
        Math.min(seen[2], book[2]),
        ...book
          .slice(3) as [number, number],
      ]
      : book,
  )
  trims[core.slice(0, 9)] = [Number(row[width]), Number(row[height])]
}
// The sheet gives the comic trim as 6.663 in; Lulu prints and measures its
// covers at 6.625 (cover-dimensions, 2026-12-12).
trims['0663X1025'] = [6.625, 10.25]

// One book a line, so a change to the sheet reads as a diff of the books.
let line = (value: unknown) => JSON.stringify(value)
await Deno.writeTextFile(
  out,
  [
    '{',
    `  "source": ${line(SHEET)},`,
    `  "read": ${line(new Date().toISOString().slice(0, 10))},`,
    `  "trims": ${line(trims)},`,
    '  "books": [',
    [...books.values()].sort((a, b) => a[0] < b[0] ? -1 : 1)
      .map((book) => `    ${line(book)}`).join(',\n'),
    '  ]',
    '}',
  ].join('\n') + '\n',
)
console.log(`${books.size} books in ${Object.keys(trims).length} trims`)
