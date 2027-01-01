/** Rows in hand narrowed by a list's conditions. Apart from ./refine-page.ts,
 * which draws into a browser's document, so a server drawing the style guide
 * loads no React DOM. @module */
import type { Bundle } from '@yaks/graph'
import { filter } from '@yaks/match'
import { asked, wordsOf } from './refining.ts'

/** Which of `rows` meet every condition of `q`; its words are not read. */
export let meeting = (q: string, rows: Bundle[]): Bundle[] => {
  let { conditions } = asked(q)
  if (!conditions.length || !rows.length) return rows
  let words = wordsOf(rows)
  let tests = conditions.map((c) => filter(c, words))
  return rows.filter((r) => tests.every((t) => t(r)))
}
