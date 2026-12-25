/**
 * The platform's answer in a support thread, taken in by the Operator of the
 * person who asked: a turn in their conversation, or a line it reads on its
 * next one.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Space } from '@yaks/platform/directory-types'
import { topOf } from '@yaks/session'
import type { Request } from './operator-receive.ts'
import { rootAt } from './operator-root.ts'
import type { OperatorStore } from './operator-store.ts'
import { SUPPORT_CHANNEL } from './operator-trust.ts'
import { workingAt } from './operator-working.ts'

type Store = OperatorStore

/** What a space's Builder is handed to keep for a person: an answer to
 * feedback for their Operator, and `turn` where it may need them now.
 * `session` is the one the feedback was filed in. */
export type Carried = {
  person: string
  session: string | null
  answer: {
    eid: string
    body: string
    turn: boolean
    /** whether the words are someone else's than yaks.app's: an app's
     * owner answering a visitor */
    hearsay: boolean
    by: string | null
    via: string | null
  }
}

/** What the host lends: the space, and a turn begun on words given. */
export type SupportHost = {
  at: (space: string) => Promise<Space | null>
  /** what a waiting line opens with, before the answer */
  answered: string
  hear: (
    space: Space,
    request: Request,
    words: string,
    item: Bundle,
  ) => Promise<unknown>
}

// The conversation a session of the person's works for, or null where it is
// no Operator session here, or somebody else's.
let conversation = async (store: Store, session: string, person: string) => {
  if ((await workingAt(store.g, session))?.person != person) return null
  return await topOf(store.g, session)
}

/** The Builder's half: an answer starts a turn in the person's conversation,
 * or waits there as a line that starts none. */
export let heard = async (
  host: SupportHost,
  store: Store,
  c: Carried,
  space: string,
): Promise<{ session: string | null }> => {
  let filed = c.session ? await conversation(store, c.session, c.person) : null
  let a = c.answer
  if (a.turn) {
    let at = await host.at(space)
    if (!at || at.trashed) return { session: filed }
    await host.hear(
      at,
      { space, person: c.person, channel: SUPPORT_CHANNEL },
      a.body,
      {
        entity: { eid: derivedEid(`support-answer|${a.eid}`) },
        ...a.hearsay ? { heard: {} } : {},
      },
    )
    return { session: filed }
  }
  let root = filed ?? await rootAt(store, space, c.person)
  let [there] = await store.g.get([root], ['session'])
  if (!there?.session) return { session: filed }
  await store.g.apply([{
    entity: { eid: derivedEid(`support-note|${a.eid}`) },
    entry: { session: root, from: 'yaks.app' },
    content: { body: host.answered + a.body },
    notice: {},
    system: {},
    channel: { name: SUPPORT_CHANNEL },
    ...a.by ? { $actor: { by: a.by, ...a.via ? { via: a.via } : {} } } : {},
  }], { trusted: true })
  return { session: filed }
}
