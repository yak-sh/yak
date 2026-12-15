// Word membership for a snapshot without its own index. Read its searchable
// component relations: the live index sees neither the fork nor its edits.
import {
  among,
  and,
  as,
  cast,
  col,
  type Derived,
  each,
  eq,
  type Expr,
  type Extension,
  FALSE,
  field,
  fn,
  gt,
  join,
  lit,
  member,
  or,
  render,
  select,
  type Statements,
  table,
  val,
} from '@yaks/sql'
import { type Field, indexes, trim, worded } from './fields.ts'
import { permitted, screens, unworn } from './search.ts'
import { term } from './term.ts'

// Like the lexicon, fold case and accents before splitting into tokens.
// JS Unicode folding can differ from SQLite's unicode61 tables.
let WORD = '\\p{L}\\p{N}\\p{Co}'
let TOKEN = new RegExp(`[${WORD}]+`, 'gu')
let fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()

/** Compile words over the snapshot read by `statements`, without writing a
 * search index. This scans the searchable text and does not rank by BM25. */
export let snapshotSearch = (
  fields: Field[],
  statements: () => Pick<Statements, 'query'>,
  derived: Derived = {},
): Extension => {
  let searchable = worded(fields)
  return {
    name: 'snapshot-fts',
    compile: {
      text: (clause, site) => {
        if (clause.kind != 'text') return null
        let typed = term(clause.value)
        let words = fold(typed).match(TOKEN)
        if (!words) return FALSE
        let gap = `[^${WORD}]`
        let end = typed.endsWith('*') ? '' : `($|${gap})`
        let phrase = new RegExp(`(^|${gap})${words.join(`${gap}+`)}${end}`, 'u')
        let gone = new Set(site.absent)
        let live = searchable.filter((f) =>
          !gone.has(f.comp) && !(f.on && gone.has(f.on))
        ).map((f) => trim(f, (comp) => !gone.has(comp)))
        let visible = screens(live, site.vocab, {
          now: site.now,
          visibility: site.visibility,
          absent: site.absent,
        })
        let within = site.screen?.maximum != null && site.screen()
        let found = new Set<number>()
        let db = statements()
        for (let { name, comp, props, on, not } of indexes(live, site.vocab)) {
          let owner = col('entity', '__text')
          let values = props.map((p) => {
            let value = col(field(p), '__text')
            return derived[`${comp}.${p}`]?.text?.(value) ?? value
          })
          // Skip ASCII text without the first word before returning it to JS.
          // Non-ASCII text could fold to the word and still needs testing.
          let might = (value: Expr) =>
            or(
              gt(fn('length', cast(value, 'blob')), fn('length', value)),
              gt(fn('instr', fn('lower', value), val(words[0])), lit(0)),
            )
          let rows = db.query(render(
            select({
              cols: [as(owner, 'id'), ...values.map((v, i) => as(v, `t${i}`))],
              from: table(comp, '__text'),
              joins: on
                ? [join(table(on, '__on'), eq(col('entity', '__on'), owner))]
                : [],
              where: and(
                permitted(name, owner, visible),
                ...unworn(not, owner),
                ...within ? [member(within, owner)] : [],
                or(...values.map(might)),
              ),
            }),
            undefined,
            undefined,
            site.vocab,
          ))
          for (let row of rows) {
            if (
              values.some((_, i) => {
                let value = row[`t${i}`]
                return typeof value == 'string' && phrase.test(fold(value))
              })
            ) found.add(Number(row.id))
          }
        }
        return found.size ? among(site.owner, each([...found])) : FALSE
      },
    },
  }
}
