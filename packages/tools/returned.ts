// A call that ended wears a mark saying so: `returned` once it answered,
// `interrupted` once it was cut off (./result.ts `ending`). Calls answered
// before the runner marked them wear neither, so every query for the calls
// still open (`OPEN`, `HELD`) had to visit each one and look for its answer:
// a store whose schedule fires every minute read 100,000 of them each time it
// woke (bug 8c264d7a). This move marks them, when they answered, and a store
// then finds its open calls among the unmarked few.
import { type Built, type Line, line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'

/** One answered call's patch: `returned` at its answer's time. A call still
 * running, or never claimed, is left as it is. */
export let returnedMove = (
  row: Bundle,
  read?: (line: Line) => Bundle[],
): Bundle[] => {
  let state = (row.execution as Comp | undefined)?.state
  if (state != 'done' && state != 'failed') return []
  let [answer] = read?.(
    line`.result.call=${row.entity.eid}&.created.at&.fields=created.at`,
  ) ?? []
  let at = (answer?.created as Comp | undefined)?.at
  return [{
    entity: { eid: row.entity.eid },
    returned: typeof at == 'string' ? { at } : {},
  }]
}

/** The store mover's rule (workers/yak mover.ts): every store's answered calls
 * that wear no ending mark. */
export let returnedRule: {
  mark: `yak/store/${string}`
  core: string[]
  live: 'all'
  find: Built
  move: typeof returnedMove
} = {
  mark: 'yak/store/call-returned/1',
  core: ['call', 'execution'],
  live: 'all',
  find:
    line`.call&.execution&!returned&!interrupted&.execution.state=done,failed&*`,
  move: returnedMove,
}
