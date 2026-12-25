// Subscription links are app-bound seals. Subscription rows, confirmations
// and fan-out letters use the app's graph and its existing metered mail effect.
import { type Bundle, type Graph, mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { Stale } from '@yaks/graph/errors'
import { parts } from './mod.ts'
import { noticeEnabled } from './notices-vocab.ts'
import { privateLetter, type Subscription } from './notice-post.ts'

/** A subscription link's ticket. */
export type Ticket = {
  app: string
  subscription: string
  ticket: string
  action: string
}

/** What seals an app's subscription links, and reads one back. */
export type Sealer = {
  seal: (ticket: Ticket) => Promise<string>
  opened: (raw: string) => Promise<Ticket | null>
}

/** What a host lends the store that sends an app's notices. */
export type Noticing = {
  graph: Graph
  app: string | null
  /** the address a letter leaves the store under, asked at send time */
  mail: () => string | null
  /** what subscription links are sealed with */
  seals?: Sealer
}

let HOUR = 60 * 60 * 1000
let LIFE = 48 * HOUR
export let reply = (message: string, status = 200): Response =>
  new Response(message, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
let ticket = (at: Sealing, row: Subscription, action: string) =>
  at.seals!.seal({
    app: at.app!,
    subscription: row.entity.eid,
    ticket: row.notice_subscription.ticket,
    action,
  })
/** What a subscription link is sealed with, and for which app. */
export type Sealing = Pick<Noticing, 'app' | 'seals'>

/** The link that confirms or ends a subscription. */
export let link = async (
  at: Sealing,
  row: Subscription,
  action: string,
): Promise<string> =>
  `${row.notice_subscription.root}api/notices/${action}?t=${
    encodeURIComponent(await ticket(at, row, action))
  }`

let save = async (
  at: Noticing,
  before: Subscription | undefined,
  bundles: Bundle[],
) => {
  let [row, ...rest] = bundles
  try {
    await at.graph.apply([{
      ...row,
      $was: {
        notice_subscription: {
          ticket: token(before?.notice_subscription?.ticket),
        },
      },
    }, ...rest])
    return true
  } catch (e) {
    if (e instanceof Stale) return false
    throw e
  }
}

let subscribe = async (at: Noticing, email: unknown, root: string) => {
  let address = typeof email == 'string' ? email.trim() : ''
  let split = parts(address)
  if (
    !split || address.length > 254 || /[\s<>\r\n]/.test(address) ||
    !split[1].includes('.')
  ) {
    return reply('Enter an email address.', 400)
  }
  address = `${split[0]}@${split[1].toLowerCase()}`
  let eid = derivedEid(
    JSON.stringify(['notice_subscription', at.app, address]),
  )
  let [held] = await at.graph.get([eid]) as Subscription[]
  let now = Date.now()
  // A repeat cannot cancel consent, rotate a working link or flood an inbox.
  if (
    (held?.notice_subscription && held.notice_confirmed) ||
    (held?.notice_subscription &&
      now - Date.parse(held.notice_subscription.requested_at) < HOUR)
  ) {
    return reply(
      'Check your email for the confirmation link. If you already confirmed, you are subscribed.',
    )
  }
  let row: Subscription = {
    entity: { eid },
    email: { address },
    notice_subscription: {
      owner: at.app!,
      root,
      ticket: mint(),
      requested_at: new Date(now).toISOString(),
    },
  }
  let confirm = await link(at, row, 'confirm')
  let unsubscribe = await link(at, row, 'unsubscribe')
  await save(at, held, [
    { ...row, notice_confirmed: null },
    privateLetter(
      at.app,
      derivedEid(
        JSON.stringify([eid, row.notice_subscription.ticket, 'confirm']),
      ),
      eid,
      'Confirm your notice subscription',
      `Someone asked to receive notices from ${at.mail()}.\n\n` +
        `[Confirm subscription](${confirm})\n\n` +
        `This link expires in 48 hours. If you did not ask, ignore this letter.\n\n` +
        `[Unsubscribe](${unsubscribe})`,
    ),
  ])
  return reply(
    'Check your email for the confirmation link. If you already confirmed, you are subscribed.',
  )
}

let accept = async (at: Noticing, action: string, raw: string) => {
  let t = await at.seals!.opened(raw)
  if (
    !t || t.app != at.app || t.action != action ||
    typeof t.subscription != 'string'
  ) {
    return reply('This subscription link is invalid.', 400)
  }
  let [row] = await at.graph.get([t.subscription]) as Subscription[]
  if (
    !row?.notice_subscription ||
    (action != 'unsubscribe' && row.notice_subscription.ticket != t.ticket)
  ) {
    return reply('This subscription link is no longer active.', 400)
  }
  if (action == 'unsubscribe') {
    if (row.notice_confirmed || row.notice_subscription.ticket == t.ticket) {
      await save(at, row, [{
        entity: row.entity,
        notice_confirmed: null,
        notice_subscription: { ticket: mint() },
      }])
    }
    return reply('You are unsubscribed. You will receive no more notices.')
  }
  if (Date.now() - Date.parse(row.notice_subscription.requested_at) > LIFE) {
    return reply(
      'This confirmation link expired. Subscribe again to receive another.',
      400,
    )
  }
  if (!row.notice_confirmed) {
    let saved = await save(at, row, [{
      entity: row.entity,
      notice_confirmed: { at: new Date().toISOString() },
    }])
    if (!saved) {
      return reply('This subscription link is no longer active.', 400)
    }
  }
  return reply(
    'Your email address is confirmed. You will receive this app’s notices. Every letter has an unsubscribe link.',
  )
}

/** The store's kernel-only subscription door. */
export let subscription = async (
  req: Request,
  at: Noticing,
): Promise<Response> => {
  if (!at.app || !at.seals || !at.mail()) {
    return reply('Notices are unavailable.', 503)
  }
  let u = new URL(req.url), action = u.searchParams.get('action')
  if (action == 'confirm' || action == 'unsubscribe') {
    return accept(at, action, u.searchParams.get('t') ?? '')
  }
  if (req.method != 'POST') return reply('Use POST to subscribe.', 405)
  if (!noticeEnabled(at.graph.vocab)) {
    return reply('This app has no notices.', 404)
  }
  let body = await req.json() as { email?: unknown; root: string }
  return subscribe(at, body.email, body.root)
}
