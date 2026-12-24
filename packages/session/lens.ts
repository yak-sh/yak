// The sessions stored before `sending` was split from `using`, read as they are
// written now. A page kept from before speaks the old shape; a stored row still
// in it is expanded by @yaks/lens's graph facet, where a stack names
// `sessionLens` pending, until a mover rewrites it.
import type { Bundle } from '@yaks/graph'
import { compile, type Lens, lensesIn, packageEid } from '@yaks/lens'
import type { VocabDoc } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'

/** The step `sending` was split from `using` at. */
export let sessionStep = 20261018010000
/** What a caller's `$speaks` names this package by. */
export let sessionPackage: string = packageEid('@yaks/session')
/** The step, as the document that declares it. */
export let sessionLens: VocabDoc = {
  label: '@yaks/session',
  $defs: {
    session_sending: {
      lens: true,
      live: false,
      step: sessionStep,
      ops: ['input', 'instructions', 'window', 'tools'].map((p) => ({
        rename: { from: `using.${p}`, to: `sending.${p}` },
      })),
    },
  },
}
// The old shape: `sending`'s properties under `using`, each its own word, so
// without the identities `sending`'s carry.
export let sessionSource: VocabDoc = {
  $defs: {
    using: {
      component: true,
      type: 'object',
      extends: true,
      properties: Object.fromEntries(
        Object.entries(sessionDoc.$defs!.sending.properties!).map((
          [name, { $id: _, ...schema }],
        ) => [name, schema]),
      ),
    },
  },
}
/** The step as its `_lens` row. */
export let sessionRows = (): Bundle[] => lensesIn([sessionLens])
/** The translation of rows written before the step. */
export let sessionBridge = (): Lens =>
  compile(sessionRows(), { [sessionPackage]: 0 })
