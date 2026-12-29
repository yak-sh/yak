// How a restore opens each staged store file: with the words, search triggers
// and history the Worker itself would open it with (graph.ts, operator-store.ts).
import type { StoreAddress } from '@yaks/directory/restore'
import { versions } from '@yaks/platform/config'
import type { Driver } from '@yaks/sql'
import { type Opts, requirements } from '@yaks/sqlite'
import { numbered } from '@yaks/store/manifest-words'
import type { Vocab } from '@yaks/vocab'
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { operatorReading, operatorVocab } from './operator-store.ts'
import { shapeOf } from './store-schema.ts'
import { slotsOf } from '@yaks/store/store-schema'

/** The object a staged store is imported into. */
export let objectName = ({ kind, handle }: StoreAddress): string =>
  kind == 'directory' ? PLATFORM_OBJECT : handle

/** The words and storage options of a staged store. */
export let stagedWords = (
  { kind }: StoreAddress,
  sql: Driver,
): { vocab: Vocab; options: Opts } => {
  if (kind == 'operator') {
    return { vocab: operatorVocab, options: operatorReading }
  }
  let shape = shapeOf(
    kind == 'directory' || kind == 'git' ? kind : 'app',
    slotsOf(() => sql).read('vocab'),
    requirements(sql).includes(versions.use),
  )
  return {
    vocab: shape.vocab,
    options: {
      derived: shape.derived,
      number: numbered(shape.vocab),
      over: (layout) => shape.overFor(layout),
      ...shape.history ? { history: shape.history } : {},
    },
  }
}
