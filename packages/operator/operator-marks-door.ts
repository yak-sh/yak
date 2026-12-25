// The marks of an Operator's store, for a step run outside it. They are read
// synchronously, so the step fetches them before its Operator is made. Those
// that say which moves are done decide what a reader may see: one not fetched
// throws rather than reading as unset, and none is written from outside. What
// a step keeps for the next (its servers' tool lists) is written back.
import { answered } from '@yaks/effects/work'
import { Refused } from '@yaks/graph/errors'
import { HEARD_WAKES } from './operator-heard-wakes.ts'
import { MEMORY_OWNERS } from './operator-memory.ts'
import { OWNERS } from './operator-owner.ts'
import { SPACED } from './operator-root.ts'
import type { OperatorStore } from './operator-store.ts'
import { SUMMARIES } from './operator-summary-move.ts'
import { ORACLES } from './oracle-move.ts'

/** Where a store answers its marks. */
export let MARKS = '/marks'

let MOVES = [OWNERS, SUMMARIES, ORACLES, MEMORY_OWNERS, HEARD_WAKES]
let LISTS = 'mcp listing '
let CONTEXT = 'operator context '
let kept = (key: string) => key.startsWith(LISTS) || key.startsWith(CONTEXT)

type Asked = { keys?: string[]; under?: string[]; set?: [string, string] }

/** That path, for a host to serve to requests it trusts and to nobody else.
 * A store that keeps no marks answers null. */
export let marksDoor = async (
  marks: OperatorStore['marks'],
  request: Request,
): Promise<Response> => {
  let { keys = [], under = [], set } = await request.json() as Asked
  if (set) {
    if (!kept(set[0])) throw new Refused(`${set[0]} is the store's own to mark`)
    marks?.set(...set)
    return Response.json(null)
  }
  if (!marks) return Response.json(null)
  return Response.json([
    ...keys.flatMap((key) => {
      let value = marks.get(key)
      return value === undefined ? [] : [[key, value]]
    }),
    ...under.flatMap((prefix) => marks.under?.(prefix) ?? []),
  ])
}

/** The marks a step of `session` for `person` reads, fetched in one trip;
 * undefined where the store keeps none. `keep` holds each write until it has
 * landed, and hears one that failed. */
export let marksOver = async (
  go: (path: string, init?: RequestInit) => Promise<Response>,
  { space, person, session, keep }: {
    space: string
    person?: string
    session?: string
    keep: (work: Promise<unknown>) => void
  },
): Promise<
  {
    get: (key: string) => string | undefined
    set: (key: string, value: string) => void
    del: (key: string) => void
  } | undefined
> => {
  let ask = async (asked: Asked) =>
    await answered(
      await go(MARKS, { method: 'POST', body: JSON.stringify(asked) }),
    )
  let keys = [
    ...MOVES,
    ...session
      ? ['tools', 'instructions'].map((part) => `${CONTEXT}${part} ${session}`)
      : [],
  ]
  let under = person ? [`${LISTS}[${JSON.stringify(person)},`] : []
  let found = await ask({ keys, under }) as [string, string][] | null
  if (!found) return
  let held = new Map([...found, [SPACED, space]])
  let refuse = (key: string): never => {
    throw new Refused(`${key} is the store's own to mark`)
  }
  return {
    get: (key) => {
      if (
        !held.has(key) && !keys.includes(key) &&
        !under.some((prefix) => key.startsWith(prefix))
      ) {
        // A list kept for someone else is only slower to do without.
        if (kept(key)) return
        throw new Error(`the mark ${key} was not fetched`)
      }
      return held.get(key)
    },
    set: (key, value) => {
      if (!kept(key)) refuse(key)
      held.set(key, value)
      keep(ask({ set: [key, value] }))
    },
    del: refuse,
  }
}
