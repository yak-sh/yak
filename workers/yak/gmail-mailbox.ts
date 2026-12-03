// Host bindings for the directory's Gmail mailbox and the mail transports.
import { call, CONNECTION, type Ctx, need, settle } from '@yaks/connections'
import type { Bundle } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { sendable, Undeliverable, Unsent } from '@yaks/mail'
import {
  GMAIL_MAILBOX,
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
  mailboxQuery,
} from '@yaks/platform/gmail-mailbox'
import { line } from '@yaks/query'
import { comp, ctxOf, pageOf } from './connections.ts'
import type { Directory, Space } from './directory.ts'
import type { Env } from './env.ts'
import { deposited, mailboxReply } from './inbox.ts'
import { KERNEL, meta } from './meta.ts'
import { mailSpend } from './meter.ts'
import { diverted } from './post.ts'
import { APP, owns, refuse, SPACE, str, type Tool } from './tool.ts'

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

/**
 * Where a letter an Operator writes for `person` leaves from: the space's
 * Gmail mailbox, its primary address or the verified Send mail as address
 * `from` names, only when `person` is an owner of the space now. The mailbox
 * is the space's own voice. Anyone else's letter carries nothing here and
 * leaves from the Operator's own address. Naming `from` is an owner's alone,
 * and it is checked against the mailbox's addresses as the letter is written.
 */
export let operatorFrom = async (
  env: Host,
  dir: Pick<Directory, 'role'>,
  space: Pick<Space, 'eid'>,
  person: string,
  from = '',
): Promise<{ from: string; connection: string } | undefined> => {
  let box = await activeMailboxFor(env, space.eid)
  let owner = !!box && await dir.role(space, person) == 'owner'
  if (from && !owner) {
    throw refuse(
      'arguments',
      box
        ? 'Only an owner of the space sends as its Gmail mailbox. Leave from out to send from your own address.'
        : 'The space has no Gmail mailbox to send from. Leave from out.',
    )
  }
  if (!box || !owner) return undefined
  if (!from) return { from: box.address, connection: box.connection }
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

let connection = async ({ graph }: Ctx, eid: string) => {
  let [row] = await graph.read(line`.entity.eid=${eid}&.connection&*`)
  return comp(row, CONNECTION)
}

let belongs = (box: GmailMailbox, c: ReturnType<typeof comp>) =>
  c.owner == box.space && c.integration == GMAIL_MAILBOX

let asking = (ctx: Ctx, box: GmailMailbox) => (req: Request) =>
  call(ctx, box.connection, req)

let ready = (box: GmailMailbox, c: ReturnType<typeof comp>) =>
  belongs(box, c) && c.status == 'connected' && c.account == box.address

/** The marked letter stays with its selected connection across retries. */
export let mailboxSender = (env: Host, box: GmailMailbox) =>
  diverted({
    send: async (mail) => {
      if (mail.connection != box.connection) {
        throw new Undeliverable('The space changed its Gmail mailbox.')
      }
      let ctx = ctxOf(env)
      if (!ready(box, await connection(ctx, box.connection))) {
        throw new Unsent(
          'Connect the space’s Gmail mailbox to send this letter.',
          60_000,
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
  if (!belongs(box, held)) return
  if (held.status == 'needed') {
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
        if (await mailboxReply(env, target.space, mail)) return
        await deposited(env, target, mail, {
          eid: derivedEid(`gmail|${box.app}|${box.address}|${id}`),
          connection: box.connection,
          count: async () => await ctx.graph.apply([mailSpend(target.space)]),
        })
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

let info = async (env: Env, space: Space, row: Bundle | undefined) => {
  let box = gmailMailboxOf(row)
  if (!box) return { space, text: 'This space has no Gmail mailbox.' }
  let link = `${pageOf(env, space.slug)}#${GMAIL_MAILBOX}`
  let ctx = ctxOf(env)
  let held = await connection(ctx, box.connection)
  if (!ready(box, held)) {
    return { space, text: `Connect ${box.address} at ${link}` }
  }
  let aliases = [...await gmailAddresses(asking(ctx, box), box.address)]
    .filter((one) => one != box.address)
  let started = gmailCursorOf(row)?.since
  return {
    space,
    text: `${box.address} is connected to app ${box.app}. ` +
      (started
        ? `Receiving mail since ${started}.`
        : 'The first poll is pending.') +
      (aliases.length ? ` Send mail as ${aliases.join(', ')} too.` : ''),
  }
}

export let gmailMailboxTool: Omit<Tool, 'title' | 'description'> = {
  name: 'space_gmail_mailbox',
  destructive: false,
  idempotent: true,
  openWorld: true,
  role: 'owner',
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      app: APP,
      address: str('the Gmail account’s primary email address'),
      disconnect: {
        type: 'boolean',
        description: 'stop using the connection as the space’s mailbox',
      },
    },
  },
  run: async (ctx, args) => {
    let { space } = await owns(ctx, args)
    let row = await choice(ctx.env, space.eid)
    let old = gmailMailboxOf(row)
    if (args.disconnect) {
      if (old) {
        await meta(ctx.env).apply(
          [gmailSelection(space.eid, old, undefined, clock(ctx.env))],
          KERNEL,
        )
      }
      return { space, text: 'The space’s Gmail mailbox is disconnected.' }
    }
    if (args.address == null) return await info(ctx.env, space, row)
    let address = String(args.address).trim().toLowerCase()
    if (!sendable(address)) throw refuse('arguments', 'Give a Gmail address.')
    let app = args.app
      ? await ctx.dir.findApp(space, String(args.app))
      : await ctx.dir.home(space)
    if (!app || app.trashed) throw refuse('missing', 'Choose a receiving app.')
    let c = ctxOf(ctx.env)
    let rows = await need(c.graph.read, {
      owner: space.eid,
      integration: GMAIL_MAILBOX,
    })
    let [asked] = rows
    let eid = asked.entity.eid
    let held = comp(asked, CONNECTION)
    if (held.account && held.account != address) {
      throw refuse(
        'arguments',
        'Disconnect the previous Gmail account in Connections first.',
      )
    }
    if (
      old?.address == address && old.app == app.eid && old.connection == eid
    ) {
      return await info(ctx.env, space, row)
    }
    let box = { address, connection: eid, app: app.eid, space: space.eid }
    await meta(ctx.env).apply(
      [...rows, gmailSelection(space.eid, old, box, clock(ctx.env))],
      KERNEL,
    )
    return await info(ctx.env, space, { gmail_mailbox: box, entity: { eid } })
  },
}
