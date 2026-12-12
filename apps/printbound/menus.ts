// The parts of a book its author may choose in the studio, and each one's
// values in a buyer's words, for the page to draw (./sheets.ts).
import { bindings, finishes, inks, papers, trims } from '@yaks/print/catalog'

let words = (rows: [string, string, string][]): [string, string][] =>
  rows.map(([, value, said]) => [value, said])

/** Each part an author may choose, and its values with their words. */
export let menus: { part: string; name: string; values: [string, string][] }[] =
  [
    { part: 'binding', name: 'Binding', values: words(bindings) },
    {
      part: 'trim',
      name: 'Size',
      values: trims.map((
        t,
      ) => [t.id, `${t.width} × ${t.height} in (${t.name})`]),
    },
    { part: 'color', name: 'Ink', values: words(inks) },
    { part: 'paper', name: 'Paper', values: words(papers) },
    { part: 'finish', name: 'Cover', values: words(finishes) },
  ]
