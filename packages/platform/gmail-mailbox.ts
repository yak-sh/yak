import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { GMAIL, type GmailCursor } from '@yaks/mail/gmail'
import { line } from '@yaks/query'
import { idOf } from './listing.ts'

export let GMAIL_POLL = 'gmail_poll'

export type GmailMailbox = {
  space: string
  app: string
  connection: string
  address: string
}

export let mailboxId = (space: string) => derivedEid(`gmail mailbox|${space}`)
export let mailboxQuery = (space: string) =>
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
  status?: unknown
  account?: unknown
}

/** Whether a connection (its `connection` component) is a Gmail connection of
 * the mailbox's space. */
export let mailboxBelongs = (box: GmailMailbox, c: Held): boolean =>
  c.owner == box.space && c.integration == GMAIL

/** Whether a connection is connected as the address the mailbox chose: only
 * then does it send and receive as the space's mailbox. */
export let mailboxReady = (box: GmailMailbox, c: Held): boolean =>
  mailboxBelongs(box, c) && c.status == 'connected' && c.account == box.address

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
