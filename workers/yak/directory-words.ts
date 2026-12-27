// The words and storage options the directory's file is opened with, for a copy
// of it and for the held object alike.
import { versions } from '@yaks/platform/config'
import type { Driver } from '@yaks/sql'
import { type Opts, requirements } from '@yaks/sqlite'
import { numbered } from '@yaks/store/manifest-words'
import type { Vocab } from '@yaks/vocab'
import { shapeOf } from './store-schema.ts'

export let directoryWords = (sql: Driver): { vocab: Vocab; options: Opts } => {
  let shape = shapeOf(
    'directory',
    null,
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
