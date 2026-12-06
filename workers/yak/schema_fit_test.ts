// What graph_schema answers in each store yaks.app composes, held to the
// output schema the tool is listed with: the index, every component whole and
// every kind. A package's words are not checked when a store loads them, so a
// declaration the meta-schema refuses (a reference without its death word)
// shows first here, not in a client's answer.
import { equal, test } from '@yaks/testing'
import { schemaOf } from '@yaks/graph'
import { tier } from '@yaks/graph/tools'
import type { Vocab } from '@yaks/vocab'
import { errorsText, toolCheck } from '@yaks/vocab/tools'
import { saying } from '@yaks/tools/schema'
import { worker } from './config.ts'
import { operatorVocab } from './operator-store.ts'
import { type StoreKind, storeWords } from './vocab.ts'

let unfit = (v: Vocab): string[] => {
  let listed = tier({ keywords: v.keywords })
    .find((t) => t.name == 'graph_schema')!.outputSchema!
  let schema = saying(listed as Record<string, unknown>)
  let check = toolCheck(schema)
  return [
    {},
    ...v.all.map((c) => ({ comps: [c] })),
    ...v.kinds.map((kind) => ({ kind })),
  ].flatMap((about) => {
    let out = schemaOf(v, about)
    let errors = check(out)
    return errors.length
      ? [`${JSON.stringify(about)}: ${errorsText(errors, schema, out)}`]
      : []
  })
}

let stores: [string, Vocab][] = [
  ...(Object.keys(worker.stores) as StoreKind[])
    .map((kind): [string, Vocab] => [kind, storeWords(kind).vocab]),
  ['operator', operatorVocab],
]
for (let [store, vocab] of stores) {
  test(`graph_schema's answers in the ${store} store fit its output schema`, () =>
    equal(unfit(vocab), []))
}
