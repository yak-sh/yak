// A graph of alias rows for a reader with no page graph: the Worker, which
// asks the store for them on each request, and tests.
import { aliasDoc } from '@yaks/alias'
import { keyDoc, keyKeywords } from '@yaks/key'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import type { Names } from './names.ts'
import type { Bundle } from './net.ts'

let vocab = loadVocab([keyDoc, aliasDoc], [keyKeywords])

/** The names these rows hold, to look up with names.ts `useNames`. */
export let namesOf = (rows: Bundle[]): Names => {
  let store = ram(vocab, { adopt: true })
  store.tx((tx) =>
    tx.patch(rows.map(({ entity: { eid }, alias, key }) => ({
      entity: { eid },
      ...alias != null && { alias },
      ...key != null && { key },
    })))
  )
  return store
}
