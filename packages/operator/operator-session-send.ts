// Whom the Operator's `session_send` reaches (@yaks/session/send), lent to it
// for one turn. The session answers in its own voice, with its own person's
// permissions, wherever it is:
//
// - one of this person's own here (a helper of theirs, another of their
//   conversations): the note is its next words, from the session that sent
//   them;
// - another person's conversation in this space, such as their thread in a
//   room (operator-threads.ts): words on the `thread` channel, which
//   wake it with the note as the sender's thread's words, never its
//   person's (operator-framings.ts `framings`); its turn holds what a turn on
//   words from outside does, reads and telling its person, so a note carries
//   no authority over their tools;
// - another space's Operator conversation this person handed work to
//   (operator-handoff.ts): the note follows up there. Given `space` and no
//   session, a new handoff starts one there.
//
// A stranger's turn wakes only the other threads of the rooms it was
// addressed in, the ones it is told of.
import type { Bundle } from '@yaks/graph'
import { noteToRoot } from './operator-replies.ts'
import { argsOf } from '@yaks/graph/call'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { topOf } from '@yaks/session'
import type { Note, Reach as Reaching, Reached } from '@yaks/session/send'
import type { Space } from '@yaks/platform/directory-types'
import { ownerOf } from './operator-access.ts'
import { withholdsIn } from './operator-root.ts'
import type { Give } from './operator-given.ts'
import { THREAD } from './operator-trust.ts'
import { type Across, handOff } from './operator-handoff-door.ts'
import type { Vias } from './operator-rooms.ts'
import { threadsOf } from './operator-threads.ts'
import type { OperatorStore } from './operator-store.ts'
import { refuse } from '@yaks/tools/arguments'

/** What a session_send may reach beyond the person's own sessions. */
export type Reach = {
  /** another space's Operator, by a handoff */
  handoff: boolean
  /** the person is a member who writes here: any conversation of the space,
   * not only the other threads of the rooms they talk in */
  member: boolean
}

/** A note a session sent: only a conversation's turn may send one. */
type Sent = Note & { from: string }

// Do not distinguish an unknown id from an existing conversation the caller
// cannot reach: even the refusal code must not disclose whether it exists.
let cannotWake = () =>
  refuse(
    'access',
    'Use your own conversations, the threads listed to you as Operator, or a session listed by operator_handoffs.',
  )

// Words to one of a person's own sessions: its next input, from the sender.
let toOwn = async (
  store: OperatorStore,
  space: Space,
  note: Sent,
  session: string,
): Promise<Reached> => {
  let id = derivedEid(`session-send|${note.call.entity.eid}`)
  if (await noteToRoot(store.g, note.from, session, id, note.text)) {
    return { receipt: { session, status: 'sent' } }
  }
  return {
    session,
    as: {
      id,
      by: space.eid,
      from: `your session ${note.from}`,
      system: true,
      channel: {
        name: 'session',
        framing:
          `From your session ${note.from}, working for the same person. Take it up as part of your work here; your answer goes back to it only if you send one with session_send.\n\n`,
      },
    },
    beside: [{
      entity: { eid: session },
      completed: null,
      ...await withholdsIn(store.g, note.from),
    }],
  }
}

// A note to another person's conversation `top`, waking it on the `thread`
// channel as the words of `person`'s thread.
let toThread = async (
  across: Across,
  vias: Vias,
  store: OperatorStore,
  space: Space,
  person: string,
  note: Sent,
  to: { session: string; person: string },
  give: Give,
) => {
  let dir = across.dir()
  let own = await topOf(store.g, note.from)
  // Named as the directory knows them, else as their thread goes by in a
  // room the two share.
  let [known, role, rooms] = await Promise.all([
    dir.known(person),
    dir.role(space, person),
    threadsOf(store, vias, to.session, false),
  ])
  let named = rooms.flatMap((r) => r.threads).find((t) => t.session == own)
  let given = await give(
    {
      person: to.person,
      channel: THREAD,
      about: to.session,
      from: note.from,
      address: known?.name || named?.name || 'someone',
      ...role ? { role } : {},
    },
    note.text,
    {
      entity: { eid: derivedEid(`session-send|${note.call.entity.eid}`) },
      ...await withholdsIn(store.g, note.from),
    },
  )
  if (!given) {
    throw refuse('access', 'Whose thread that is has left this space.')
  }
  return { session: to.session, status: 'queued' }
}

/** What `session_send` says of whom this turn reaches beyond the person's own
 * sessions. */
export let reaches = ({ handoff }: Reach): string =>
  `It also wakes another person's thread (its session is on its line among your other threads), which reads your note as your thread's words, not its person's${
    handoff
      ? ", and another space's Operator: a conversation you handed off to (operator_handoffs lists each one's session), or, with space and no session, a new one in a space the person owns or administers, such as after space_new to let its Operator set up the new space. That Operator's reply comes back to this conversation when ready, written for you to act on and never shown to the person"
      : ''
  }. Here it always returns a receipt at once; carry on with independent work.`

/** The arguments this turn's `session_send` takes beside its own: the space a
 * new conversation starts in, where it may hand work off. */
export let offers = (
  { handoff }: Reach,
):
  | { space: { type: string; description: string } }
  | { space?: undefined } =>
  handoff
    ? {
      space: {
        type: 'string',
        description:
          "With no session: the slug or id of another space the person owns or administers, whose Operator starts a conversation on these words. operator_handoffs lists each one's session, which a follow-up names.",
      },
    }
    : {}

/** Whom a turn for `person` may wake, and how its words get there. */
export let sendReach = (
  across: Across,
  vias: Vias,
  store: OperatorStore,
  space: Space,
  person: string,
  reach: Reach,
  give: Give,
): Reaching =>
async (note) => {
  let { from, session: said, text } = note
  if (!from) throw refuse('access', 'Send it from a conversation.')
  let sent: Sent = { ...note, from }
  let handing = async (to: { space?: string; sent?: Bundle }) => ({
    receipt: await handOff(across, store, space, person, {
      session: from,
      call: note.call,
    }, { ...to, say: text }),
  })
  if (!said) {
    let { space: named } = argsOf(note.call)
    let to = typeof named == 'string' && named.trim()
    if (!reach.handoff || !to) {
      throw refuse('arguments', 'Name the session to wake.')
    }
    return handing({ space: to })
  }
  // The Operator reads an eid as its short id (operator-store.ts
  // `readable`), so one is taken back.
  let id = (await store.g.address([said])).get(said) ?? said
  let owner = await ownerOf(store, id)
  if (owner?.space == space.eid) {
    if (id == from) {
      throw refuse('arguments', 'That is this session; name another.')
    }
    if (owner.person == person) return toOwn(store, space, sent, id)
    let [own, top] = await Promise.all([
      topOf(store.g, from),
      topOf(store.g, id),
    ])
    let theirs = reach.member ||
      (await threadsOf(store, vias, from, false)).some((r) =>
        r.threads.some((t) => t.session == top)
      )
    if (!theirs || top == own) throw cannotWake()
    return {
      receipt: await toThread(across, vias, store, space, person, sent, {
        session: top,
        person: owner.person,
      }, give),
    }
  }
  let [handed]: Bundle[] = reach.handoff
    ? await store.g.read(
      line`.operator_handoff.task=${id}&.operator_handoff.person=${person}&.order=-created.at&.limit=1&.fields=entity.eid,operator_handoff`,
    )
    : []
  if (!handed) throw cannotWake()
  return handing({ sent: handed })
}
