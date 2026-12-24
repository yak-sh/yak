// `wake_set`, the name yaks.app's Operator first held `wake_new` under, with
// its older words for two arguments: `say` is the note and `helper` the brief.
// It answers as `wake_new` does, for conversations and guides that name it.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { type Lending, type Options, runs as current } from './tools.ts'

/** The implementation of the tool ./listed.vocab.json declares. */
export let runs = (host: Lending = {}, o: Options = {}): Runs => ({
  wake_set: (call: Bundle, graph, ...rest) => {
    let { say: note, helper: brief, ...args } = argsOf(call)
    return current(host, o).wake_new!(
      {
        ...call,
        call: { ...call.call as Comp, args: { ...args, note, brief } },
      },
      graph,
      ...rest,
    )
  },
})
