// Where a person's talk with a space's Operator is: what a chat page reads
// first, apart from the channels that take in what they send
// (operator-channels.ts).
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
export let rootOf = (space: string, person: string) =>
  derivedEid(`operator-root|${space}|${person}`)

/** The line saying what became of a request no session has taken yet: its
 * answer, that it waits, or that it failed. */
export let outcomeOf = (request: string) =>
  derivedEid('operator-outcome|' + request)

/** What work `session` leaves behind (a wake, a note, a handoff) keeps: the
 * outputs whoever asked for it withholds (@yaks/model `Withholds`), as the
 * component its row carries, or nothing. */
export let withholdsIn = async (
  g: Pick<Graph, 'get'>,
  session?: string,
): Promise<{ withholds?: Withholds }> => {
  let [row] = session ? await g.get([session], ['operator_session']) : []
  let withholds = (row?.operator_session as
    | { withholds?: Withholds }
    | undefined)?.withholds
  return withholds ? { withholds } : {}
}

/** Whose a tool call is: the person the session it was made in works
 * for. */
export let whoseOf = async (
  store: Pick<Store, 'g'>,
  context?: ToolContext,
) => {
  let [row] = context ? await store.g.get([context.session]) : []
  let o = row?.operator_session as
    | { person: string; administrative?: boolean }
    | undefined
  if (!o) throw new Error('Operator session names no person')
  return o
}

/** Where the file keeps the space it is the Operator's store for, as the
 * object's requests name it (build.ts `#answer`). */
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
) => {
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
 * (`operator_session.conversation`), as a conversation handed to them is
 * (operator-channels.ts `handOver`), else the one `rootOf` begins for them. */
export let rootAt = async (store: Store, space: string, person: string) => {
  let mine = rootOf(space, person)
  if (!person) return mine
  let [own] = await store.g.get([mine], ['operator_session', 'spawned'])
  let session = own?.operator_session as
    | { person?: string; conversation?: boolean }
    | undefined
  if (session?.person == person && session.conversation && !own.spawned) {
    return mine
  }
  let [held] = await store.g.read(
    line`.operator_session.person=${person}&.operator_session.conversation=true&!spawned&.fields=entity.eid`,
  )
  return held?.entity.eid ?? mine
}

/** What the helper `session` was asked, in a line: the first sentence it
 * was started with, from its first lines (`briefly`). */
export let askedAt = async (store: Store, session: string) => {
  let opening = await store.g.read(
    line`.entry.session=${session}&.order=entry.seq&.limit=3&*`,
  )
  let first = opening.find((b) => !b.prompt && b.content)?.content as
    | { body?: unknown }
    | undefined
  return briefly(String(first?.body ?? '')) || 'A piece of work'
}

/** What a helper is called: the title it was started with (`doc{title}`),
 * else what it was asked (`askedAt`). */
export let titleAt = async (
  store: Store,
  row: { entity: { eid: string }; doc?: unknown },
) =>
  String((row.doc as { title?: unknown } | undefined)?.title ?? '') ||
  await askedAt(store, row.entity.eid)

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
export let briefly = (text: string, most = 60) => {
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
) => {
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

/** The session an ask is charged for, and its space: its own, or for an
 * exchange a session has on its own behalf (a compaction's summary, whose
 * session is sourced by a call from an entry of the one it compacts), that
 * session. `asking` is the session the ask is an entry of. */
export let payerOf = async (
  { g }: Pick<Store, 'g'>,
  ask?: string,
): Promise<
  { asking?: string; paying?: { space: string; session: string } }
> => {
  let asking: string | undefined
  for (let eid = ask, hops = 0; eid && hops < 4; hops++) {
    let [row] = await g.get([eid], ['entry'])
    let session = part(row, 'entry')?.session
    if (typeof session != 'string') break
    asking ??= session
    let [held] = await g.read(
      line`.entity.eid=${session}&.fields=operator_session.space,session.source`,
    )
    let o = part(held, 'operator_session') as { space: string } | undefined
    if (o) return { asking, paying: { space: o.space, session } }
    let source = part(held, 'session')?.source
    let [call] = source ? await g.get([String(source)], ['call']) : []
    eid = part(call, 'call')?.source as string | undefined
  }
  return { asking }
}
