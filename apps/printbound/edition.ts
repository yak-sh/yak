// What a studio book prints as: the usual book for what was sent (a
// finished PDF is a hardcover picture book, words a 6×9 paperback), or the
// parts its author chose, the rest kept as near the usual as the printer
// allows.
import { type Choice, choose } from '@yaks/print/catalog'
import { catalogued, count, format } from '@yaks/print/products'
import { estimate } from './options.ts'

/** The parts of a book its author may choose in the studio. */
export let PARTS = ['binding', 'trim', 'color', 'paper', 'finish'] as const
export type Format = Partial<Pick<Choice, typeof PARTS[number]>>

/** The parts chosen in `value`, each checked against what the printer
 * prints together; none when every part is left to the usual. */
/// chosen({ binding: 'coil', trim: '', title: 'A' }) -> { binding: 'coil' }
/// chosen({}) -> undefined
/// chosen({ binding: 'casewrap', trim: 'comic' }, true) throws 'together'
export let chosen = (
  value: Record<string, unknown>,
  pdf = false,
): Format | undefined => {
  let parts = Object.fromEntries(
    PARTS.flatMap((part) =>
      typeof value[part] === 'string' && value[part]
        ? [[part, value[part]]]
        : []
    ),
  ) as Format
  if (!Object.keys(parts).length) return
  choose({ kind: pdf ? 'picture' : 'novel', ...parts })
  return parts
}

/** The product a book of `source` is prepared as. */
/// edition({}) -> 'text'
/// edition({ pdf: 'b' }) -> 'hardcover'
/// edition({ format: { binding: 'linen' } }) -> '0600X0900.BW.STD.LW.060UC444.MNG'
export let edition = (
  source: { pdf?: string; format?: Format | null },
): string => {
  let pdf = !!source.pdf
  if (!source.format) return pdf ? 'hardcover' : 'text'
  return catalogued(
    choose({ kind: pdf ? 'picture' : 'novel', ...source.format }),
  )!.id
}

/** A book of `source` as its author reads it before the quote: what it
 * prints as and about what its first and each further copy cost, for
 * `pages` pages once it is prepared and at the least it can be until then. */
export let priced = (
  source: { pdf?: string; format?: Format | null },
  pages?: number,
) => {
  let product = edition(source), spec = catalogued(product)!
  let n = count(spec, Math.min(pages ?? spec.minimum, spec.maximum))
  return {
    product,
    format: format(spec),
    ...estimate(product, n),
    from: pages === undefined,
  }
}
