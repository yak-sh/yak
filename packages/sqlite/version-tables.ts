// Making tables of versions (./history.ts) in a file whose live tables stand.
import type { Driver } from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { standing } from './ddl.ts'
import { add } from './follow.ts'
import { historySchema } from './history.ts'

/** Make what a store with history needs beside its schema, with the tables of
 * versions of `comps`, each where it is missing and typed as its live table
 * stands now. Answers what it had to leave undone. */
export let versionTables = (
  driver: Driver,
  vocab: Vocab,
  comps: string[],
): Error[] => {
  let stood = standing(driver, vocab)
  let columns = (comp: string) =>
    stood[comp]?.cols.map((r) => ({
      name: String(r.name),
      type: String(r.type ?? ''),
    })) ?? []
  return add(
    driver,
    historySchema(
      vocab,
      (comp, c) => columns(comp).find((r) => r.name == c)?.type,
      columns,
      comps,
    ),
  )
}
