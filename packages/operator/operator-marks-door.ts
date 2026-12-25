// The marks of an Operator's store, for a step run outside it. They are read
// synchronously, so the step fetches them before its Operator is made. Those
// that say which moves are done decide what a reader may see: one not fetched
// throws rather than reading as unset, and none is written from outside. What
// a step keeps for the next (its servers' tool lists) is written back.
import { answered } from '@yaks/effects/work'
import type { Comp, Eid } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { ownerOf } from './operator-access.ts'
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

type Asked = {
  keys?: string[]
  /** a run's entity, whose conversation's and person's kept lists are asked */
  about?: Eid
  set?: [string, string]
}

// The lists a run may use: its conversation's, and its person's servers'.
let listsOf = async (
  store: Pick<OperatorStore, 'g' | 'marks'>,
  about: Eid,
): Promise<[string, string][]> => {
  let { g, marks } = store
  let [row] = await g.get([about], ['entry', 'session'])
  let session = (row?.entry as Comp | undefined)?.session ??
    (row?.session ? row.entity.eid : undefined)
  if (!session || !marks) return []
  let owner = await ownerOf(store, String(session))
  return [
    ...['tools', 'instructions'].flatMap((part): [string, string][] => {
      let key = `${CONTEXT}${part} ${session}`
      let value = marks.get(key)
      return value === undefined ? [] : [[key, value]]
    }),
    ...owner?.person
      ? marks.under?.(`${LISTS}[${JSON.stringify(owner.person)},`) ?? []
      : [],
  ]
}

/** That path, for a host to serve to requests it trusts and to nobody else.
 * A store that keeps no marks answers null. */
export let marksDoor = async (
  store: Pick<OperatorStore, 'g' | 'marks'>,
  request: Request,
): Promise<Response> => {
  let { marks } = store
  let { keys = [], about, set } = await request.json() as Asked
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
    ...about ? await listsOf(store, about) : [],
  ])
}

/** The marks the run of `about` reads, fetched in one trip; undefined where
 * the store keeps none. `keep` holds each write until it has landed, and hears
 * one that failed. */
export let marksOver = async (
  go: (path: string, init?: RequestInit) => Promise<Response>,
  { space, about, keep }: {
    space: string
    about?: Eid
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
  let found = await ask({ keys: MOVES, about }) as [string, string][] | null
  if (!found) return
  let held = new Map([...found, [SPACED, space]])
  let refuse = (key: string): never => {
    throw new Refused(`${key} is the store's own to mark`)
  }
  return {
    get: (key) => {
      // A list that was not kept is only slower to do without.
      if (!held.has(key) && !MOVES.includes(key) && !kept(key)) {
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
