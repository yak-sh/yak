import {
  mailboxCalls as asking,
  mailboxConnection as connection,
} from '@yaks/connections/gmail-mailbox-tool'
// Host bindings for the directory's Gmail mailbox and the mail transports. A
// space's mailbox is one of its Gmail connections, chosen by address: only the
// connection connected as that address sends and receives as the mailbox.
import { CONNECTION, type Ctx, holds, settle } from '@yaks/connections'
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { AwaitingSender } from '@yaks/host/senders'
import { Undeliverable } from '@yaks/mail'
import {
  GMAIL,
  gmailAddresses,
  gmailPoll,
  gmailSender,
  gmailStart,
} from '@yaks/mail/gmail'
import {
  gmailCheckpoint,
  gmailCursorOf,
  type GmailMailbox,
  gmailMailboxOf,
  gmailSelection,
  mailboxBelongs,
  mailboxQuery,
  mailboxReady,
} from '@yaks/connections/gmail-mailbox'
import { line } from '@yaks/query'
import { ctxOf } from './connections.ts'
import { comp } from '@yaks/connections/connection-reads'
import type { Directory } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { deposited, mailboxReply } from './inbox.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { mailSpend } from './meter.ts'
import { diverted } from './post.ts'
import { refuse } from '@yaks/tools/arguments'

type Host = Pick<Env, 'STORE'> & Partial<Env>

let live = { trusted: true, live: true } as const
let clock = (env: Host) =>
  new Date(env.CLOCK?.now() ?? Date.now()).toISOString()

let choice = async (env: Host, space: string) =>
  (await meta(env).query(mailboxQuery(space), live))[0]

export let mailboxFor = async (env: Host, space: string) =>
  gmailMailboxOf(await choice(env, space))

/** Switch new sends once Gmail has established the inbound starting point. */
export let activeMailboxFor = async (env: Host, space: string) => {
  let row = await choice(env, space)
  return gmailCursorOf(row) ? gmailMailboxOf(row) : undefined
}

/** The active mailbox's primary address or a verified Send mail as address. */
export let operatorFrom = async (
  env: Host,
  space: string,
  from?: string,
): Promise<{ from: string; connection: string } | undefined> => {
  let box = await activeMailboxFor(env, space)
  if (!box) return undefined
  if (!from || from == box.address) {
    return { from: box.address, connection: box.connection }
  }
  let addresses = await gmailAddresses(asking(ctxOf(env), box), box.address)
  if (!addresses.has(from)) {
    throw refuse(
      'arguments',
      `${from} is not an address of the space’s Gmail mailbox. Send as one of ${
        [...addresses].join(', ')
      }.`,
    )
  }
  return { from, connection: box.connection }
}

let belongs = mailboxBelongs

let ready = mailboxReady

/** The marked letter stays with its selected connection across retries. */
export let mailboxSender = (env: Host, box: GmailMailbox) =>
  diverted({
    send: async (mail) => {
      if (mail.connection != box.connection) {
        throw new Undeliverable('The space changed its Gmail mailbox.')
      }
      let ctx = ctxOf(env)
      if (!ready(box, await connection(ctx, box.connection))) {
        throw new AwaitingSender(
          'Connect the space’s Gmail mailbox to send this letter.',
        )
      }
      return gmailSender(asking(ctx, box), box.address).send(mail)
    },
  }, env)

export let pollMailbox = async (
  env: Env,
  dir: Pick<Directory, 'appAt'>,
  ctx: Ctx,
  row: Bundle | undefined,
  write: (rows: Bundle[]) => unknown,
): Promise<void> => {
  let box = gmailMailboxOf(row)
  if (!box) return
  let target = await dir.appAt(box.app)
  if (
    !target || target.app.trashed || target.space.trashed ||
    target.space.eid != box.space
  ) return
  let held = await connection(ctx, box.connection)
  if (!belongs(box, comp(held, CONNECTION))) return
  if (!holds(held)) {
    await settle(ctx, box.connection)
    held = await connection(ctx, box.connection)
  }
  if (!ready(box, held)) return
  let previous = gmailCursorOf(row)
  let started = clock(env)
  let gmail = asking(ctx, box)
  let cursor = previous
    ? await gmailPoll(
      gmail,
      box.address,
      previous,
      started,
      async (id, mail) => {
        let [selected] = await ctx.graph.read(mailboxQuery(box.space))
        let current = gmailMailboxOf(selected)
        if (
          current?.connection != box.connection || current?.app != box.app ||
          current?.address != box.address
        ) {
          throw new MailboxMoved()
        }
        await deposited(env, target, mail, {
          eid: derivedEid(`gmail|${box.app}|${box.address}|${id}`),
          connection: box.connection,
          count: async () => await ctx.graph.apply([mailSpend(target.space)]),
        })
        await mailboxReply(env, target.space, mail)
      },
    ).catch((error) => {
      if (!(error instanceof MailboxMoved)) throw error
    })
    : await gmailStart(gmail, box.address, started)
  if (!cursor) return
  try {
    await write([gmailCheckpoint(box, previous, cursor)])
  } catch (error) {
    if (!(error instanceof Stale)) throw error
  }
}

class MailboxMoved extends Error {}

/** Choose the space's Gmail connection `connection`, connected as an account,
 * as its mailbox, receiving where the mailbox did, else in its home app or
 * its first; or,
 * with no connection, stop using any as its mailbox. What the page says of it,
 * or why not. */
export let chooseMailbox = async (
  env: Host,
  dir: Pick<Directory, 'home' | 'apps'>,
  space: Space,
  connection?: string,
): Promise<{ say: string; no: boolean }> => {
  let old = await mailboxFor(env, space.eid)
  let row = connection
    ? (await ctxOf(env).graph.read(
      line`.entity.eid=${connection}&.${CONNECTION}&*`,
    ))[0]
    : undefined
  let held = row ? comp(row, CONNECTION) : undefined
  let address = String(held?.account ?? '')
  if (
    held && (held.owner != space.eid || held.integration != GMAIL ||
      !holds(row) || row!.refused || !address)
  ) {
    return {
      say: 'Choose a connected Gmail account of this space’s.',
      no: true,
    }
  }
  let app = old?.app ?? (await dir.home(space))?.eid ??
    (await dir.apps(space)).find((one) => !one.trashed)?.eid
  if (held && !app) {
    return {
      say: `Make an app in ${named(space)} to receive its mail.`,
      no: true,
    }
  }
  let box = held
    ? { address, connection: connection!, app: app!, space: space.eid }
    : undefined
  let same = box
    ? old?.connection == box.connection && old.address == address
    : !old
  if (!same) {
    await meta(env).apply(
      [gmailSelection(space.eid, old, box, clock(env))],
      KERNEL,
    )
  }
  return { say: mailboxSaid(space, box), no: false }
}

let named = (space: Space) => space.title || space.slug
let mailboxSaid = (space: Space, box?: GmailMailbox) =>
  box
    ? `${named(space)}’s mail now comes and goes as ${box.address}.`
    : `${named(space)} no longer uses a Gmail account as its mailbox.`
