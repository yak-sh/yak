// How a connection stands is computed from the credential it holds and the
// marks its calls leave (@yaks/connections `standing`, T-7673); each kept a
// `connection.status` (needed, connected or broken) beside them, which nothing
// reads now. This sheds it: a connection the service had refused that wears no
// `refused` mark yet is given one, and the property goes. Only the directory
// holds connections.
import { line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import type { VocabDoc } from '@yaks/vocab'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Rule } from './mover.ts'

/** The retired property, as @yaks/connections last declared it. */
export let connectionStatusSource: VocabDoc = {
  $defs: {
    connection: {
      component: true,
      extends: true,
      properties: {
        status: {
          type: 'string',
          enum: ['needed', 'connected', 'broken'],
          description:
            'needed: no credential yet; connected: one is kept; broken: the service refused it',
        },
      },
    },
  },
}

/** What a refusal recorded before refusals kept the service's words says. */
export let UNSAID = 'The service refused its credential.'

/** A connection's patch: the property gone, guarded on it as it was read, and
 * a refusal it stood for marked. */
export let connectionStatusMove = (row: Bundle): Bundle[] => {
  let was = (row.connection as Comp | undefined)?.status
  if (was == null) return []
  return [{
    entity: { eid: row.entity.eid },
    ...was == 'broken' && !row.refused ? { refused: { reason: UNSAID } } : {},
    connection: { status: null },
    $was: { connection: { status: token(was) } },
  }]
}

export let connectionStatusRule: Rule = {
  mark: 'yak/store/connection-status/1',
  stores: [PLATFORM_STORE],
  live: 'all',
  find: line`.connection.status&*`,
  source: connectionStatusSource,
  move: connectionStatusMove,
  drop: ['connection.status'],
}
