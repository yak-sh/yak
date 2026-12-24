/**
 * What an Operator session works with, kept in the words any session is
 * described by: whose work it does (`works_for`), whether it is their one
 * conversation (`main_conversation`), what its newest words may do
 * (`session_authority`), what it is confined to (`conversation_scope`), what
 * it may start no model for (@yaks/model `withholds`) and whose share an
 * investigation spends (`investigation_share`). The space is its store's.
 *
 * A row its store has yet to move (./operator-session-move.ts) says all of it
 * in `operator_session`, and is read from there.
 *
 * @module
 */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Withholds } from '@yaks/model'

/** What a session works with, but for its space. */
export type Working = {
  person?: string
  conversation?: boolean
  administrative?: boolean
  channel?: string
  confirm?: string
  signup?: string
  record_app?: string
  content_app?: string
  proposal_review?: string
  withholds?: Withholds
  visitor?: string
}

/** Whom a turn acts for, and what the agent asking for them withholds. */
export type Asker = {
  person: string
  administrative?: boolean
  /** the outside agent whose words they are, where not the person's own */
  actor?: string
  withholds?: Withholds
  /** the session on their own yak.sh whose yak CLI call says it (`yak_run`) */
  run?: string
}

/** Whom work with no words of its own is for, such as a scheduled run: the
 * space, and the person it runs as. */
export type Ask = Asker & { space: string }

const AUTHORITY = ['channel', 'confirm', 'administrative'] as const
const SCOPE = [
  'signup',
  'record_app',
  'content_app',
  'proposal_review',
] as const

/** The components {@link workingFrom} reads. */
export let WORKS = [
  'operator_session',
  'works_for',
  'main_conversation',
  'session_authority',
  'conversation_scope',
  'investigation_share',
  'withholds',
]

let held = (o: Comp) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v != null))

/** What a session's row says it works with, in either form, or undefined
 * where it works for no one here. */
export let workingFrom = (row?: Bundle | null): Working | undefined => {
  let old = row?.operator_session as Comp | undefined
  if (old) {
    let { space: _, files: __, ...rest } = old
    return held({ ...rest, withholds: row!.withholds ?? rest.withholds })
  }
  if (!row?.works_for) return
  return held({
    ...row.works_for as Comp,
    ...row.session_authority as Comp | undefined,
    ...row.conversation_scope as Comp | undefined,
    ...row.investigation_share as Comp | undefined,
    withholds: row.withholds,
    conversation: row.main_conversation ? true : undefined,
  })
}

/** The channel a session's newest words came by, in either form. */
export let cameThrough = (row?: Bundle | null): string | undefined => {
  let said = (row?.session_authority ?? row?.operator_session) as
    | Comp
    | undefined
  return said?.channel == null ? undefined : String(said.channel)
}

/** What `session` works with. */
export let workingAt = async (
  g: Pick<Graph, 'get'>,
  session: string,
): Promise<Working | undefined> =>
  workingFrom((await g.get([session], WORKS))[0])

let some = (o: Working, names: readonly (keyof Working)[]) =>
  names.some((n) => o[n] != null)
let part = (o: Working, names: readonly (keyof Working)[]) =>
  Object.fromEntries(names.map((n) => [n, o[n] ?? null]))

/** The components that say `o` on a new session, or carry one on: its
 * authority and what it withholds are the newest words' whole, while what it
 * is confined to and that it is the person's conversation stay once said. */
export let workingRow = (o: Working): Record<string, Comp | null> => ({
  works_for: { person: o.person ?? null },
  session_authority: some(o, AUTHORITY) ? part(o, AUTHORITY) : null,
  withholds: o.withholds
    ? { outputs: o.withholds.outputs, why: o.withholds.why }
    : null,
  ...some(o, SCOPE)
    ? {
      conversation_scope: Object.fromEntries(
        SCOPE.flatMap((n) => o[n] != null ? [[n, o[n]]] : []),
      ),
    }
    : {},
  ...o.visitor ? { investigation_share: { visitor: o.visitor } } : {},
  ...o.conversation ? { main_conversation: {} } : {},
  operator_session: null,
})
