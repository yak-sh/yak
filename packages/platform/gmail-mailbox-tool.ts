// space_gmail_mailbox: which of a space's Gmail connections is its mailbox,
// the address its apps and Operator send and receive mail as.
import { call, CONNECTION, type Ctx, holds, need } from '@yaks/connections'
import type { Reach as Connecting } from '@yaks/connections/reach'
import type { Bundle } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { sendable } from '@yaks/mail'
import { GMAIL, gmailAddresses } from '@yaks/mail/gmail'
import { line } from '@yaks/query'
import { refuse } from '@yaks/tools/arguments'
import { saying } from '@yaks/tools/value'
import { comp } from './connection-reads.ts'
import type { App, Space } from './directory-types.ts'
import {
  gmailCursorOf,
  type GmailMailbox,
  gmailMailboxOf,
  gmailSelection,
  mailboxQuery,
  mailboxReady,
} from './gmail-mailbox.ts'
import { owner, type Reach } from './tool-reach.ts'

/** What a host lends the mailbox tool beside the caller's reach. */
export type Mailboxing = {
  mailbox: {
    now: () => number
    /** the app a name, eid or short id means in a space */
    app: (space: Space, name: string) => Promise<App | null>
    /** the app at a space's own address */
    home: (space: Space) => Promise<App | null>
  }
}

type Lent =
  & Pick<Reach, 'space' | 'directory'>
  & Pick<Connecting, 'connections'>
  & Mailboxing

/** A mailbox's connection with its secret and marks, which say whether it
 * holds a grant Google has not refused. */
export let mailboxConnection = async (
  { graph }: Pick<Ctx, 'graph'>,
  eid: string,
): Promise<Bundle> => {
  let [row] = await graph.read(line`.entity.eid=${eid}&.connection&*`)
  return row ?? { entity: { eid } }
}

/** Gmail called as the mailbox's account. */
export let mailboxCalls =
  (ctx: Ctx, box: GmailMailbox) => (req: Request): Promise<Response> =>
    call(ctx, box.connection, req)

let info = async (
  { connections }: Lent,
  space: Space,
  row: Bundle | undefined,
) => {
  let box = gmailMailboxOf(row)
  if (!box) return saying('This space has no Gmail mailbox.')
  let { ctx } = connections
  let held = await mailboxConnection(ctx, box.connection)
  if (!mailboxReady(box, held)) {
    let link = `${connections.page(space)}#${box.connection}`
    return saying(`Connect ${box.address} at ${link}`)
  }
  let aliases = [...await gmailAddresses(mailboxCalls(ctx, box), box.address)]
    .filter((one) => one != box.address)
  let started = gmailCursorOf(row)?.since
  return saying(
    `${box.address} is connected to app ${box.app}. ` +
      (started
        ? `Receiving mail since ${started}.`
        : 'The first poll is pending.') +
      (aliases.length ? ` Send mail as ${aliases.join(', ')} too.` : ''),
  )
}

/** The mailbox tool. */
export let runs = (_host: unknown, { reach }: { reach: Lent }): Runs => ({
  space_gmail_mailbox: async (asked) => {
    let args = argsOf(asked)
    let { space } = owner(await reach.space(args, true))
    let { directory, mailbox, connections: { ctx } } = reach
    let at = () => new Date(mailbox.now()).toISOString()
    let [row] = await directory.query(mailboxQuery(space.eid), {
      trusted: true,
      live: true,
    })
    let old = gmailMailboxOf(row)
    if (args.disconnect) {
      if (old) {
        await directory.apply([
          gmailSelection(space.eid, old, undefined, at()),
        ])
      }
      return saying('The space’s Gmail mailbox is disconnected.')
    }
    if (args.address == null) return await info(reach, space, row)
    let address = String(args.address).trim().toLowerCase()
    if (!sendable(address)) throw refuse('arguments', 'Give a Gmail address.')
    let app = args.app
      ? await mailbox.app(space, String(args.app))
      : await mailbox.home(space)
    if (!app || app.trashed) throw refuse('missing', 'Choose a receiving app.')
    // The space's Gmail connection already connected as the address, or one
    // waiting to be.
    let held = (await ctx.graph.read(
      line`.${CONNECTION}.owner=${space.eid}&.${CONNECTION}.integration=${GMAIL}&*`,
    )).filter((b) => comp(b, CONNECTION).account == address)
      .toSorted((a, b) => +holds(b) - +holds(a))
    let rows = held.length
      ? []
      : await need(ctx.graph.read, { owner: space.eid, integration: GMAIL })
    let eid = held[0]?.entity.eid ?? rows[0].entity.eid
    if (
      old?.address == address && old.app == app.eid && old.connection == eid
    ) return await info(reach, space, row)
    let box = { address, connection: eid, app: app.eid, space: space.eid }
    await directory.apply([
      ...rows,
      gmailSelection(space.eid, old, box, at()),
    ])
    return await info(reach, space, { gmail_mailbox: box, entity: { eid } })
  },
})
