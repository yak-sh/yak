// A spreadsheet as rows of one component. Most of the bulk data a
// person already has is a `.csv` — an export from a spreadsheet, a table off
// the web — and nothing about it says which entity a row is or what its
// columns mean. So the caller says it once: `store_load(app, path, as)` names
// the component each row becomes, and the header row names the properties.
//
// The default mapping is the obvious one and needs no argument: a header lands
// in the same-named property of `as`, coerced to that property's type; `title`
// and `body` land in `doc`, because a row a person reads has words; an `id` (or
// `alias`) column is the row's name — `alias{name}` (@yaks/alias), which lands
// on the entity already holding it, so loading the file again patches the same
// rows instead of minting a second set, and the name stands wherever an eid
// does. `map {header: prop}` renames a header that does not match — it renames,
// it does not re-route, so a mapped name resolves by the same three rules.
//
// A component's own properties win over all of it: if the app declared
// `city.title`, a `title` header is that property and not the doc's.
//
// Everything a spreadsheet gets wrong is refused in the file's own words, with
// the row and the header in the sentence — a cell nobody can find is a cell
// nobody can fix. The parsing itself is @std/csv's (quotes, embedded commas
// and newlines, CRLF); this file is only the mapping.
import { parse } from 'csv-parse/sync'
import type { Bundle } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'

/** A component's properties, as the type each takes: the word that names each
 * property's type (vocab.ts `wordsOf`). */
export type Props = Record<string, string>

/** One row read from a file of rows: where it was written, and what it is. */
export type Sown = { file: string; index: number; bundle: Bundle }

/** What a CSV is read as: the component every row wears, that component's
 * properties, and any header the caller renamed. */
export type Sheet = { as: string; props: Props; map?: Record<string, string> }

let SHAPE = 'a CSV is a header row naming the columns, then one row per ' +
  'entity — name,serves / Lentil soup,4'

/** The headers that name the row itself rather than a property of it. */
let NAMES = ['id', 'alias']
/** The headers that land in `doc`, the words a person reads. */
let DOC = ['title', 'body']

/** The words a `bool` cell may be written with, either way round. */
let YES = ['true', 'yes', '1']
let NO = ['false', 'no', '0']

/** The words a cell's text is kept as. */
let TEXTS = ['text', 'time', 'url']

// The word a JSON value is, as `wordOf` (vocab.ts) names a type.
let wordIn = (v: unknown) =>
  Array.isArray(v)
    ? 'array'
    : v === null
    ? 'null'
    : typeof v == 'boolean'
    ? 'bool'
    : typeof v == 'string'
    ? 'text'
    : typeof v

// A cell of an object, a list or a union, which is JSON — `["a","b"]`,
// `{"x": 1}` — when it parses as one of the words the property takes. A union
// that takes text keeps a cell that does not as the text it is.
let json = (words: string[], cell: string): unknown => {
  let v: unknown
  try {
    v = JSON.parse(cell)
  } catch { /* text, or nothing this property takes */ }
  return v !== undefined && words.includes(wordIn(v))
    ? v
    : words.some((w) => TEXTS.includes(w))
    ? cell
    : undefined
}

// One cell as its property's type. `undefined` means it will not coerce, which
// the caller turns into a refusal naming the row and the header — this has no
// idea which row it is looking at.
let value = (type: string, cell: string): unknown => {
  let said = cell.trim()
  let words = type.split(' or ')
  if (words.length > 1 || type == 'object' || type == 'array') {
    return json(words, cell)
  }
  if (type == 'number') {
    let n = Number(said)
    return Number.isFinite(n) ? n : undefined
  }
  if (type == 'bool') {
    let word = said.toLowerCase()
    return YES.includes(word) ? true : NO.includes(word) ? false : undefined
  }
  // text, time and url are stored as they were written: a store keeps them as
  // text, and a date this cannot parse is a date the person meant.
  return cell
}

/** Where one header's values go: a property of a component, or the row's own
 * name. */
type Lands = { comp: string; prop: string; type: string } | { named: true }

// Which, by the three rules — the component's own properties first, so an app
// that declared `city.id` means that property and not the row's name.
let landing = (file: string, spec: Sheet, header: string): Lands => {
  let name = spec.map?.[header] ?? header
  if (name in spec.props) {
    return { comp: spec.as, prop: name, type: spec.props[name] }
  }
  if (NAMES.includes(name)) return { named: true }
  if (DOC.includes(name)) return { comp: 'doc', prop: name, type: 'text' }
  throw refuse(
    'arguments',
    `${file}: ${JSON.stringify(header)}${
      name == header ? '' : ` maps to ${JSON.stringify(name)}, which`
    } is not a property of ${spec.as} — ${spec.as} takes ${
      Object.keys(spec.props).join(', ') || 'no properties'
    }, and title, body and id land where they always do; map it with map ` +
      `{${JSON.stringify(header)}: "<property>"} or declare it in vocab.json`,
  )
}

/**
 * One CSV file's bundles, in the file's own order, remembering where each row
 * was written so a refused batch names it (its `file` and `index`). Every refusal here
 * is the file's: the header that names nothing, the cell that will not coerce,
 * the row with more values than there are columns.
 */
export let sheet = (file: string, text: string, spec?: Sheet): Sown[] => {
  if (!spec) {
    throw refuse(
      'arguments',
      refusalWords(
        `${file} is a CSV: say which component a row becomes — `,
        commandRef('store_load', { as: 'city' }),
        ', and the headers are its properties',
      ),
    )
  }
  let rows: string[][]
  try {
    // The BOM a spreadsheet writes is not part of the first header's name.
    rows = parse(text.replace(/^\uFEFF/, ''), { relax_column_count: true })
  } catch (e) {
    throw refuse(
      'arguments',
      `${file} is not a CSV: ${(e as Error).message} — ${SHAPE}`,
    )
  }
  let [head, ...body] = rows
  if (!head) throw refuse('arguments', `${file} is empty — ${SHAPE}`)
  let headers = head.map((h) => h.trim())
  headers.forEach((h, i) => {
    if (!h) {
      throw refuse(
        'arguments',
        `${file}: column ${i + 1} has no header — ${SHAPE}`,
      )
    }
  })
  let lands = headers.map((h) => landing(file, spec, h))
  return body.map((cells, index) => {
    let where = `${file}[${index}]`
    if (cells.length > headers.length) {
      throw refuse(
        'arguments',
        `${where} has ${cells.length} values for ${headers.length} ${
          headers.length == 1 ? 'header' : 'headers'
        }`,
      )
    }
    // The component is written even when the row said nothing about it: `as`
    // is what the row IS, and a bare component says that much on its own.
    let parts: Record<string, Record<string, unknown>> = { [spec.as]: {} }
    let name = ''
    cells.forEach((cell, i) => {
      if (cell.trim() == '') return // an empty cell is unsaid, never null
      let to = lands[i]
      if ('named' in to) return void (name = cell.trim())
      let got = value(to.type, cell)
      if (got === undefined) {
        throw refuse(
          'arguments',
          `${where}: ${headers[i]} is ${JSON.stringify(cell)}, not ${
            /^[aeiou]/.test(to.type) ? 'an' : 'a'
          } ${to.type}`,
        )
      }
      parts[to.comp] = { ...parts[to.comp], [to.prop]: got }
    })
    return {
      file,
      index,
      // The row is always minted for the batch (`$…`, @yaks/graph). What makes
      // a second load a PATCH is the id column, said as the row's own name:
      // `alias{name}` lands on the entity already holding it (@yaks/alias). No
      // id column, or an empty one, and every load mints a new entity.
      bundle: {
        entity: { eid: `$${file}:${index}` },
        ...(name ? { alias: { name } } : {}),
        ...parts,
      } as Bundle,
    }
  })
}
