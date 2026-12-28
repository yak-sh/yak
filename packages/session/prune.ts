// A session chooses when it prunes. `drop` and `summarize` say what may leave
// its context and the runner picks the moment (./dropping.ts); `prune` is for a
// session that knows better: to have it leave now, though the cache is warm,
// or to stay over its model's long-context line while the work needs what it
// holds. The call is the record of the choice: its `args`, on the transcript,
// beside the ask whose meter it was made from.
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { type Tool, ToolError } from './react.ts'
import { newestAsk, ordered, seqOf } from './state.ts'

/** What a session last chose: prune at the next request, or stay long. */
export type Choice = 'now' | 'stay'

/** The choice in force. `now` is for the one request after it; `stay` holds
 * until the session chooses again. A fork makes its own. */
/// let call = (seq: number, when: string) => ({ entity: { eid: `c${seq}` }, entry: { session: 's', seq }, call: { name: 'prune', args: { when } } })
/// let ask = (seq: number) => ({ entity: { eid: `a${seq}` }, entry: { session: 's', seq }, ask: {} })
/// chosen([ask(1), call(2, 'now')], 's') -> 'now'
/// chosen([ask(1), call(2, 'now'), ask(3)], 's') -> undefined
/// chosen([ask(1), call(2, 'stay'), ask(3)], 's') -> 'stay'
/// chosen([ask(1), call(2, 'stay')], 'fork') -> undefined
export let chosen = (entries: Bundle[], session: Eid): Choice | undefined => {
  let call = ordered(entries).findLast((b) =>
    (b.call as Comp | undefined)?.name == 'prune' &&
    (b.entry as Comp | undefined)?.session == session
  )
  if (!call) return
  let when = ((call.call as Comp).args as Comp | undefined)?.when
  if (when == 'stay') return 'stay'
  let ask = newestAsk(entries)
  return when == 'now' && (!ask || seqOf(call) > seqOf(ask)) ? 'now' : undefined
}

/** The model-facing `prune`, for a runner that reads {@link chosen}. */
export let pruneTool = (): Tool => ({
  name: 'prune',
  description:
    "Choose when what you marked with drop and summarize leaves your context. `now`: at your next request, which writes what you keep to the cache again. `stay`: keep the long context while the work needs it, though each request over your model's long-context line is billed at its higher rates; it holds until you choose again. Your meter says how many more requests make pruning pay. Without a choice, it leaves once the cache expires, or once enough long requests have been made that pruning would have paid.",
  parameters: {
    type: 'object',
    properties: { when: { type: 'string', enum: ['now', 'stay'] } },
    required: ['when'],
  },
  run: ({ when }) => {
    if (when != 'now' && when != 'stay') {
      throw new ToolError('when', '`when` is now or stay')
    }
    return when == 'now'
      ? 'What you marked leaves at your next request.'
      : 'Your context stays as it is while the cache is warm, until you choose again.'
  },
})
