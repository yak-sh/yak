// A space's Gmail mailbox at work: chosen, sent from and polled. It is one of
// the space's Gmail connections, chosen by address: only the connection
// connected as that address sends and receives as the mailbox.
import { CONNECTION, type Ctx, holds, settle } from './mod.ts'
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { AwaitingSender, type Incoming, type Sender } from '@yaks/host/senders'
import { Undeliverable } from '@yaks/mail'
import {
  GMAIL,
  gmailAddresses,
  gmailPoll,
  gmailSender,
  gmailStart,
} from '@yaks/mail/gmail'
import type { App, Space } from '@yaks/platform/directory-types'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { refuse } from '@yaks/tools/arguments'
import { comp } from './connection-reads.ts'
import {
  mailboxCalls as asking,
  mailboxConnection as connection,
} from './gmail-mailbox-tool.ts'
import {
  gmailCheckpoint,
  gmailCursorOf,
  type GmailMailbox,
  gmailMailboxOf,
  gmailSelection,
  mailboxBelongs,
  mailboxQuery,
  mailboxReady,
} from './gmail-mailbox.ts'

type Target = { app: App; space: Space }

/** What a host lends its spaces' Gmail mailboxes. */
export type MailboxHost<E> = {
  /** the connections, as the host reaches them */
  ctx: (env: E) => Ctx | Promise<Ctx>
  /** the directory's store */
  meta: (env: E) => Meta
  now: (env: E) => number
  /** where the deployment sends letters instead of to people */
  diverted: (sender: Sender, env: E) => Sender
  /** file an arrival in the app that receives for the space */
  deposited: (
    env: E,
    at: Target,
    mail: Incoming,
    options: { eid: string; connection: string; count: () => Promise<unknown> },
  ) => Promise<unknown>
  /** bring a filed letter to the Operator, where it answers one of its own */
  replied: (env: E, space: Space, mail: Incoming) => Promise<unknown>
  /** the row that counts one letter against a space */
  spend: (space: Space) => Bundle
}

/** The mailboxes of a host's spaces. */
export type Mailboxes<E> = {
  mailboxFor: (env: E, space: string) => Promise<GmailMailbox | undefined>
  /** The mailbox once Gmail has established the inbound starting point, when
   * new letters are sent from it. */
  activeMailboxFor: (
    env: E,
    space: string,
  ) => Promise<GmailMailbox | undefined>
  /** The active mailbox's primary address, or a verified Send mail as one. */
  operatorFrom: (
    env: E,
    space: string,
    from?: string,
  ) => Promise<{ from: string; connection: string } | undefined>
  /** The marked letter stays with its selected connection across retries. */
  mailboxSender: (env: E, box: GmailMailbox) => Sender
  /** File what arrived since the mailbox's checkpoint. */
  pollMailbox: (
    env: E,
    dir: { appAt: (app: string) => Promise<Target | null> },
    ctx: Ctx,
    row: Bundle | undefined,
    write: (rows: Bundle[]) => unknown,
  ) => Promise<void>
  /** Choose the space's Gmail connection `connection`, connected as an
   * account, as its mailbox, receiving where the mailbox did, else in its home
   * app or its first; or, with no connection, stop using any. What the page
   * says of it, or why not. */
  chooseMailbox: (
    env: E,
    dir: {
      home: (space: Space) => Promise<App | null>
      apps: (space: Space) => Promise<App[]>
    },
    space: Space,
    connection?: string,
  ) => Promise<{ say: string; no: boolean }>
}

let live = { trusted: true, live: true } as const

class Moved extends Error {}

let named = (space: Space) => space.title || space.slug
let chosen = (space: Space, box?: GmailMailbox) =>
  box
    ? `${named(space)}’s mail now comes and goes as ${box.address}.`
    : `${named(space)} no longer uses a Gmail account as its mailbox.`

/** The mailboxes over what a host lends. */
export let mailboxes = <E>(host: MailboxHost<E>): Mailboxes<E> => {
  let at = (env: E) => new Date(host.now(env)).toISOString()
  let choice = async (env: E, space: string): Promise<Bundle | undefined> =>
    (await host.meta(env).query(mailboxQuery(space), live))[0]
  let mailboxFor = async (env: E, space: string) =>
    gmailMailboxOf(await choice(env, space))
  let activeMailboxFor = async (env: E, space: string) => {
    let row = await choice(env, space)
    return gmailCursorOf(row) ? gmailMailboxOf(row) : undefined
  }
  return {
    mailboxFor,
    activeMailboxFor,
    operatorFrom: async (env, space, from) => {
      let box = await activeMailboxFor(env, space)
      if (!box) return undefined
      if (!from || from == box.address) {
        return { from: box.address, connection: box.connection }
      }
      let addresses = await gmailAddresses(
        asking(await host.ctx(env), box),
        box.address,
      )
      if (!addresses.has(from)) {
        throw refuse(
          'arguments',
          `${from} is not an address of the space’s Gmail mailbox. Send as one of ${
            [...addresses].join(', ')
          }.`,
        )
      }
      return { from, connection: box.connection }
    },
    mailboxSender: (env, box) =>
      host.diverted({
        send: async (mail) => {
          if (mail.connection != box.connection) {
            throw new Undeliverable('The space changed its Gmail mailbox.')
          }
          let ctx = await host.ctx(env)
          if (!mailboxReady(box, await connection(ctx, box.connection))) {
            throw new AwaitingSender(
              'Connect the space’s Gmail mailbox to send this letter.',
            )
          }
          return gmailSender(asking(ctx, box), box.address).send(mail)
        },
      }, env),
    pollMailbox: async (env, dir, ctx, row, write) => {
      let box = gmailMailboxOf(row)
      if (!box) return
      let target = await dir.appAt(box.app)
      if (
        !target || target.app.trashed || target.space.trashed ||
        target.space.eid != box.space
      ) return
      let held = await connection(ctx, box.connection)
      if (!mailboxBelongs(box, comp(held, CONNECTION))) return
      if (!holds(held)) {
        await settle(ctx, box.connection)
        held = await connection(ctx, box.connection)
      }
      if (!mailboxReady(box, held)) return
      let previous = gmailCursorOf(row)
      let started = at(env)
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
              current?.connection != box.connection ||
              current?.app != box.app || current?.address != box.address
            ) {
              throw new Moved()
            }
            await host.deposited(env, target, mail, {
              eid: derivedEid(`gmail|${box.app}|${box.address}|${id}`),
              connection: box.connection,
              count: async () =>
                await ctx.graph.apply([host.spend(target.space)]),
            })
            await host.replied(env, target.space, mail)
          },
        ).catch((error) => {
          if (!(error instanceof Moved)) throw error
        })
        : await gmailStart(gmail, box.address, started)
      if (!cursor) return
      try {
        await write([gmailCheckpoint(box, previous, cursor)])
      } catch (error) {
        if (!(error instanceof Stale)) throw error
      }
    },
    chooseMailbox: async (env, dir, space, connection) => {
      let old = await mailboxFor(env, space.eid)
      let row = connection
        ? (await (await host.ctx(env)).graph.read(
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
        await host.meta(env).apply(
          [gmailSelection(space.eid, old, box, at(env))],
          KERNEL,
        )
      }
      return { say: chosen(space, box), no: false }
    },
  }
}
