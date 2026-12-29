// The component declarations alone, exported as `@yaks/tools/vocab`. Nothing
// here imports the runner, so a browser tab that only needs to read and write
// these components loads nothing else.
import type { VocabDoc } from '@yaks/vocab/runtime'
import manifest from './package.json' with { type: 'json' }
import { callDoc, toolDoc, toolsDoc } from './doc.ts'

export { callDoc, toolDoc, toolsDoc }

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export const description: string = manifest.description

/** Every document this plugin declares. */
export const docs: VocabDoc[] = [toolsDoc]

export { executionDerived as derived } from './state.ts'

/** A host that runs scheduled calls itself can leave out the runner's
 * `call_woken` declaration without changing its other call handling. */
export let revise = (
  docs: VocabDoc[],
  options: { callWoken?: boolean },
): VocabDoc[] =>
  options.callWoken === false
    ? docs.map((doc) => {
      if (doc.label != '@yaks/tools' || !doc.$defs?.call_woken) return doc
      let { call_woken: _, ...$defs } = doc.$defs
      return { ...doc, $defs }
    })
    : docs
