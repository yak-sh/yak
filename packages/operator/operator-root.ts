// Where a person's talk with a space's Operator is: what a chat page reads
// first, apart from the channels that take in what they send
// (operator-hearing.ts).
import { sessionTitle } from '@yaks/session'
import { workingAt, workingFrom, WORKS } from './operator-working.ts'
import type { Withholds } from '@yaks/model'
import { line } from '@yaks/query'
import { derivedEid } from '@yaks/graph/identity'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import type { ToolContext } from '@yaks/session'
import { askedOf } from './operator-arrival.ts'

/** What these read of an Operator's store: its graph and the marks its file
 * keeps. */
export type Store = { g: Graph; marks?: Pick<Meta, 'get' | 'set'> }

/** The one conversation a person has with a space's Operator: every message
 * they send it, by chat, email or text, is the next input of this session,
 * which forks for the work (D-137704). */
export let rootOf = (space: string, person: string): string =>
  derivedEid(`operator-root|${space}|${person}`)

/** The session of one call from someone who holds nothing in the space, whose
 * number the carriers did not vouch for. Anyone can show a number, so its
 * turns are kept apart from the conversation of the person wearing it, and
 * read only what was said on the call. */
export let callAt = (space: string, person: string, call: string): string =>
  derivedEid(`operator-call|${space}|${person}|${call}`)

/** The line saying what became of a request no session has taken yet: its
 * answer, that it waits, or that it failed. */
export let outcomeOf = (request: string): string =>
  derivedEid('operator-outcome|' + request)

/** What work `session` leaves behind (a wake, a note, a handoff) keeps: the
 * outputs whoever asked for it withholds (@yaks/model `Withholds`), as the
 * component its row carries, or nothing. */
export let withholdsIn = async (
  g: Pick<Graph, 'get'>,
  session?: string,
): Promise<{ withholds?: Withholds }> => {
  let withholds = session && (await workingAt(g, session))?.withholds
  return withholds ? { withholds } : {}
}

/** Whose a tool call is: the person the session it was made in works
 * for. */
export let whoseOf = async (
  store: Pick<Store, 'g'>,
  context?: ToolContext,
): Promise<
  {
    person: string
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
> => {
  let o = context && await workingAt(store.g, context.session)
  if (!o?.person) throw new Error('Operator session names no person')
  return { ...o, person: o.person }
}

/** Where the file keeps the space it is the Operator's store for, as the
 * object's requests name it (./operator-object-door.ts `spaced`). */
export let SPACED = 'operator:space'

// The space each store's sessions name, once read, or a store kept nowhere was
// told: a value, never the read's promise (@yaks/fp `Scope`).
let spaces = new WeakMap<object, string>()

/** Keep the space `store` is for, as a request to its object names it: a
 * store that owes texts before anyone has talked with its Operator (a
 * memory kept, an update told) pays for their vectors from it
 * (operator-vectors.ts). */
export let spacedAt = (
  store: Pick<Store, 'g' | 'marks'>,
  space: string,
): void => {
  if (!store.marks) spaces.set(store.g, space)
  else if (store.marks.get(SPACED) != space) store.marks.set(SPACED, space)
}

/** The space an Operator store is: the one its file keeps (`spacedAt`), else
 * the one its sessions name. */
export let spaceOf = (
  store: Pick<Store, 'g'> & {
    marks?: Pick<NonNullable<Store['marks']>, 'get'>
  },
): string | Promise<string | undefined> => {
  let kept = store.marks?.get(SPACED)
  if (kept) return kept
  // One read is answered as a promise, as a read is: an embedder lent from it
  // is announced (operator-vectors.ts `ready`).
  let read = spaces.get(store.g)
  if (read) return Promise.resolve(read)
  return Promise.resolve(store.g.read('.operator_session.space&.limit=1'))
    .then(([row]) => {
      let space = (row?.operator_session as { space?: string } | undefined)
        ?.space
      if (space) spaces.set(store.g, space)
      return space
    })
}

/** The person's one conversation in `store`: the one said to be theirs
 * (`main_conversation`), as a conversation handed to them is
 * (operator-handover.ts `handOver`), else the one `rootOf` begins for them. */
export let rootAt = async (
  store: Store,
  space: string,
  person: string,
): Promise<string> => {
  let mine = rootOf(space, person)
  if (!person) return mine
  let [own] = await store.g.get([mine], [...WORKS, 'spawned'])
  let session = workingFrom(own)
  if (session?.person == person && session.conversation && !own.spawned) {
    return mine
  }
  // Asked in each form apart: one line taking either reads every session.
  let [[held], [old]] = await Promise.all([
    store.g.read(
      line`.works_for.person=${person}&.main_conversation&!spawned&.fields=entity.eid`,
    ),
    store.g.read(
      line`.operator_session.person=${person}&.operator_session.conversation=true&!spawned&.fields=entity.eid`,
    ),
  ])
  return (held ?? old)?.entity.eid ?? mine
}

/** What a session is called: as every host names one (@yaks/session
 * `sessionTitle`), its opening words cut to their first sentence. */
export let titleAt = async (
  store: Store,
  row: Bundle,
): Promise<string> => {
  let title = await sessionTitle(store.g, row)
  return (title == part(row, 'doc')?.title ? title : briefly(title)) ||
    'A piece of work'
}

/**
 * The first sentence of `text`, cut at a word once it runs past `most`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { briefly } from './operator-root.ts'
 * equal(briefly('Check the calendar. Then tell me.'), 'Check the calendar.')
 * equal(
 *   briefly("Check for recent app errors across Jeffrey's apps in space jeff, using app_list with each."),
 *   "Check for recent app errors across Jeffrey's apps in space…",
 * )
 * equal(briefly('  \n'), '')
 * ```
 */
export let briefly = (text: string, most = 60): string => {
  let line = text.trim().split(/\n|(?<=[.!?])\s/)[0] ?? ''
  if (line.length <= most) return line
  let cut = line.slice(0, most + 1)
  let at = cut.lastIndexOf(' ')
  return (at > most / 2 ? cut.slice(0, at) : line.slice(0, most))
    .replace(/[\s,;:.\u2013\u2014-]+$/, '') + '…'
}

let part = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** What a conversation calls the person it is with, who is no member here:
 * their name in the directory, else the name or address their newest words
 * came with (a chat account, a letter or a text), else "someone". */
export let writerOf = async (
  store: Pick<Store, 'g'>,
  dir: { known: (person: string) => Promise<{ name?: string | null } | null> },
  person: string,
  session: string,
): Promise<string> => {
  let name = (await dir.known(person))?.name
  if (name) return name
  let [entry] = await store.g.read(
    line`.entry.session=${session}&.intake.item&.order=-entry.seq&.limit=1&.fields=intake.item`,
  )
  let item = part(entry, 'intake')?.item
  let [row] = item ? await store.g.get([String(item)]) : []
  let author = part(row, 'chat_message')?.author
  let [account] = author ? await store.g.get([String(author)]) : []
  return String(
    part(account, 'chat_account')?.name ??
      askedOf(row)?.address ??
      part(row, 'mail')?.from ?? 'someone',
  )
}

/** The session an ask is charged for: its own, or for an exchange a session
 * has on its own behalf (a compaction's summary, whose session is sourced by a
 * call from an entry of the one it compacts), that session. `asking` is the
 * session the ask is an entry of. */
export let payingOf = async (
  g: Pick<Graph, 'get' | 'read'>,
  ask?: string,
): Promise<{ asking?: string; session?: string }> => {
  let asking: string | undefined
  for (let eid = ask, hops = 0; eid && hops < 4; hops++) {
    let [row] = await g.get([eid], ['entry'])
    let session = part(row, 'entry')?.session
    if (typeof session != 'string') break
    asking ??= session
    let [held] = await g.read(
      line`.entity.eid=${session}&.fields=works_for.person,operator_session.person,session.source`,
    )
    // A summary names its person as its conversation does, so its source is
    // followed before it is taken for a conversation.
    // One started on a comment is sourced by no call, and pays for itself.
    let source = part(held, 'session')?.source
    let [call] = source ? await g.get([String(source)], ['call']) : []
    if (!call?.call && workingFrom(held)) return { asking, session }
    eid = part(call, 'call')?.source as string | undefined
  }
  return { asking }
}

/** The session an ask is charged for ({@link payingOf}), and its space. */
export let payerOf = async (
  store: Pick<Store, 'g' | 'marks'>,
  ask?: string,
): Promise<
  { asking?: string; paying?: { space: string; session: string } }
> => {
  let { asking, session } = await payingOf(store.g, ask)
  let space = session && await spaceOf(store)
  return session && space ? { asking, paying: { space, session } } : { asking }
}
