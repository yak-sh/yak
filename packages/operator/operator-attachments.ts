// A person's own files in their Operator's store, read through its @yaks/api
// `/query` (yaks.app's operator-api.ts), which finishes writing a kept store's
// owners before it answers for files. That door shows a member the space's
// shared files too, so each read here asks for the person's by the owner kept.
import {
  type Attached,
  attachmentOf,
  attachmentsSeen,
} from '@yaks/blob/attachment'
import type { Bundle, Comp } from '@yaks/graph'
import { minted } from '@yaks/graph/identity'
import {
  and,
  type Clause,
  eq,
  list,
  present,
  stringify,
  want,
} from '@yaks/query/core'
import type { Vocab } from '@yaks/vocab'
import { attachedOf, type File } from './operator-files.ts'
import { CONTENT_CHAT } from './operator-panel.ts'
import { askedOf } from './operator-arrival.ts'

/** The store's `/query`, asked as the person: a line of several queries is
 * answered with an array of each one's rows. */
export type Ask = (q: string) => Promise<unknown>

// How many artifacts one query names.
const MANY = 200

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let answers = async (ask: Ask, asked: Clause[]): Promise<Bundle[][]> => {
  if (!asked.length) return []
  let said = await ask(asked.map((c) => stringify(c)).join('; '))
  return asked.length == 1 ? [said as Bundle[]] : said as Bundle[][]
}

let mine = (person: string) => eq('owner.person', person)

/** `q` answered over `person`'s attachments and the artifacts they name, and
 * nothing else in the store (@yaks/blob/attachment `attachmentsSeen`). */
export let attachmentsOf = async (
  ask: Ask,
  person: string,
  vocab: Vocab,
  q: string,
  call?: string,
): Promise<Bundle[]> => {
  let [uses] = await answers(ask, [and(present('attachment'), mine(person))])
  let ids = [
    ...new Set(uses.flatMap((b) => comp(b, 'attachment')?.artifact ?? [])),
  ].map(String)
  let pages = Array.from(
    { length: Math.ceil(ids.length / MANY) },
    (_, i) => ids.slice(i * MANY, (i + 1) * MANY),
  )
  let artifacts = await answers(
    ask,
    pages.map((page) =>
      and(present('artifact'), eq('entity.eid', list(...page)))
    ),
  )
  return attachmentsSeen(vocab, [...uses, ...artifacts.flat()], q, call)
}

/** Whether the bytes at `address` came with something of `person`'s. */
export let holdsAttachment = async (
  ask: Ask,
  person: string,
  address: string,
): Promise<boolean> => {
  let [kept] = await answers(ask, [
    and(
      present('attachment'),
      mine(person),
      eq('attachment.artifact', address),
    ),
  ])
  return kept.length > 0
}

// Whether a message is of the content panel's conversation: a request made
// there, or the input that took one. Its reader sees no request about another
// app (./operator-access.ts `sight`).
let inPanel = async (ask: Ask, message: Bundle) => {
  let request: Bundle | undefined = message
  let item = comp(message, 'intake')?.item
  if (!askedOf(message) && typeof item == 'string') {
    let [rows] = await answers(ask, [
      and(
        eq('entity.eid', item),
        want('operator_request'),
        want('operator_arrival'),
      ),
    ])
    request = rows[0]
  }
  return askedOf(request)?.channel == CONTENT_CHAT
}

/** The file at place `at` beside `message`, where that message is `person`'s,
 * and where they ask from a content `panel`, of its conversation. A
 * message whose files its store has yet to move names them itself. */
export let attachmentAt = async (
  ask: Ask,
  person: string,
  message: string,
  at: number,
  panel = false,
): Promise<Attached | undefined> => {
  if (!minted(message) || !Number.isInteger(at) || at < 0) return
  // A content panel's reader sees only what is theirs, and no person's row to
  // name them by.
  let [[row], [use]] = await answers(ask, [
    and(
      eq('entity.eid', message),
      ...panel ? [] : [mine(person)],
      want('operator_request'),
      want('operator_arrival'),
      want('operator_files'),
      want('intake'),
    ),
    and(eq('entity.eid', attachmentOf(message, at)), present('attachment')),
  ])
  if (!row) return
  if (panel && !await inPanel(ask, row)) return
  let file = comp(use, 'attachment')
  if (file) {
    return {
      name: String(file.name),
      media_type: String(file.media_type),
      address: String(file.artifact),
    }
  }
  let old = (comp(row, 'operator_files') ?? comp(row, 'operator_request'))
    ?.files as File[] | undefined
  return old?.[at] && attachedOf(old[at])
}
