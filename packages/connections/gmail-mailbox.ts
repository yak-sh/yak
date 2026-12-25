import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { GMAIL, type GmailCursor } from '@yaks/mail/gmail'
import { type Built, line } from '@yaks/query'
import { holds } from './answers.ts'
import { idOf } from '@yaks/platform/listing'

export let GMAIL_POLL = 'gmail_poll'

export type GmailMailbox = {
  space: string
  app: string
  connection: string
  address: string
}

export let mailboxId = (space: string): string =>
  derivedEid(`gmail mailbox|${space}`)
export let mailboxQuery = (space: string): Built =>
  line`.entity.eid=${mailboxId(space)} .gmail_mailbox ?gmail_cursor`

type Ref = string | { eid: string }

/** The directory's mailbox choice. */
export let gmailMailboxOf = (b?: Bundle): GmailMailbox | undefined => {
  let box = b?.gmail_mailbox as
    | Record<'space' | 'app' | 'connection', Ref> & { address: string }
    | undefined
  return box && {
    space: idOf(box.space),
    app: idOf(box.app),
    connection: idOf(box.connection),
    address: box.address,
  }
}

type Held = {
  owner?: unknown
  integration?: unknown
  account?: unknown
}

/** Whether a connection (its `connection` component) is a Gmail connection of
 * the mailbox's space. */
export let mailboxBelongs = (box: GmailMailbox, c: Held): boolean =>
  c.owner == box.space && c.integration == GMAIL

/** Whether a connection, read with its secret and marks, is connected as the
 * address the mailbox chose, holding a grant Google has not refused: only then
 * does it send and receive as the space's mailbox. */
export let mailboxReady = (box: GmailMailbox, b: Bundle): boolean => {
  let c = (b.connection ?? {}) as Held
  return mailboxBelongs(box, c) && holds(b) && !b.refused &&
    c.account == box.address
}

export let gmailCursorOf = (b?: Bundle) =>
  b?.gmail_cursor as GmailCursor | undefined

let guard = (box: GmailMailbox) => ({
  gmail_mailbox: {
    app: token(box.app),
    connection: token(box.connection),
    address: token(box.address),
  },
})

export let gmailSelection = (
  space: string,
  old: GmailMailbox | undefined,
  box: GmailMailbox | undefined,
  at: string,
): Bundle => ({
  entity: { eid: mailboxId(space) },
  gmail_mailbox: box ?? null,
  gmail_cursor: null,
  wake: box ? { every: '5m', at } : null,
  ...(old ? { $was: guard(old) } : {}),
})

export let gmailCheckpoint = (
  box: GmailMailbox,
  previous: GmailCursor | undefined,
  cursor: GmailCursor,
): Bundle => ({
  entity: { eid: mailboxId(box.space) },
  gmail_cursor: cursor,
  $was: {
    ...guard(box),
    gmail_cursor: {
      history: token(previous?.history),
      through: token(previous?.through),
    },
  },
})
