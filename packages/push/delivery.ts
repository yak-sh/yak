// One person's push delivered and what comes of it kept: a subscription the
// service retired becomes its `push_loss`, written with whatever tells its
// person, and a phone's message its `push_ticket`, whose receipt is read
// later (`receipted`). Where the rows are kept and how a person is told are
// the host's (`Delivery`).
import { type Bundle, mint } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import {
  isDevice,
  type LostSubscription,
  pushAll,
  receipts,
  type Send,
  type Target,
  targetEid,
  type Ticket,
  Unpushed,
  type Vapid,
  type Watch,
} from './mod.ts'

/** A person's browser or phone (`target`, its row's eid) that stopped taking
 * notifications from `sender`, found at `at`. */
export type Loss = {
  person: string
  sender: string
  target: string
  at: string
  device: boolean
}

/** What a host lends a delivery. `vapid` signs what goes to browsers; reading
 * a receipt needs none. */
export type Delivery<V extends Vapid | null = Vapid | null> = {
  vapid: V
  /** write to the store the subscriptions are kept in, all or nothing */
  apply: (rows: Bundle[]) => Promise<unknown>
  /** the rows that tell a person of a loss, committed with it */
  notice: (loss: Loss) => Promise<Bundle[]>
  /** hear a failure that stops nothing, and what was being done */
  report: (error: unknown, doing: string) => void
  watch?: Watch
  send?: Send
}

/** A phone message Expo took, kept until its receipt is read. */
export type PushTicket = {
  person: string
  sender: string
  token: string
  id: string
  at: string
}

// Commit the loss with its notice. The subscription's keys, or the phone's
// token, and person identify what we sent to. A concurrent loss or a
// replacement subscription makes this write stale before it can queue
// another notice.
let lost = async (
  host: Delivery,
  person: string,
  sender: string,
  { subscription, status }: LostSubscription,
) => {
  let target = targetEid(subscription)
  let device = isDevice(subscription)
  let at = new Date().toISOString()
  let notice = await host.notice({ person, sender, target, at, device })
  try {
    await host.apply([{
      entity: { eid: target },
      ...isDevice(subscription)
        ? {
          push_device: null,
          $was: {
            push_device: {
              token: token(subscription.token),
              person: token(person),
            },
          },
        }
        : {
          push_subscription: null,
          $was: {
            push_subscription: {
              p256dh: token(subscription.keys.p256dh),
              auth: token(subscription.keys.auth),
              person: token(person),
            },
          },
        },
      push_loss: { person, at, status },
    }, ...notice])
  } catch (error) {
    if (!(error instanceof Stale) || error.eid != target) throw error
  }
}

let ticketed = (person: string, sender: string) => (t: Ticket): Bundle => ({
  entity: { eid: mint() },
  push_ticket: { person, sender, ...t, at: new Date().toISOString() },
})

/** Whether `payload` reached any of `person`'s `targets`, phone apps among
 * them. Records a subscription's permanent loss and keeps one the service
 * refused for now. A refusal is thrown when none took it, or, with `every`,
 * when any refused. */
export let pushed = async (
  host: Delivery<Vapid>,
  targets: Target[],
  payload: string | ((target: Target) => string),
  { person, sender, every = false }: {
    person: string
    sender: string
    every?: boolean
  },
): Promise<boolean> => {
  let { sent, losses = [], refused, tickets = [] } = await pushAll(
    targets,
    payload,
    host.vapid,
    host.send,
    host.watch,
  )
  await Promise.all([
    ...losses.map((loss) =>
      lost(host, person, sender, loss).catch((error) =>
        host.report(error, 'recording a push subscription loss')
      )
    ),
    tickets.length &&
    host.apply(tickets.map(ticketed(person, sender)))
      .catch((error) => host.report(error, 'keeping push tickets')),
  ])
  if (refused && (every || !sent.length)) throw refused
  return sent.length > 0
}

/** How long after Expo took a message its receipt is read, and read again
 * while Expo has none yet; Expo keeps a receipt for a day. */
export let RECEIPT: number = 15 * 60_000
let KEPT = 24 * 60 * 60_000

/**
 * The `push_receipts` effect's work: what Apple or Google said of a message
 * Expo took. A phone without the app's token is lost, as a browser is; any
 * other refusal is reported. Answers how long to wait before reading it again
 * while it is too soon or Expo has no receipt yet, and nothing once read.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { type Delivery, RECEIPT, receipted } from '@yaks/push/delivery'
 * let kept: unknown[] = []
 * let host: Delivery = {
 *   vapid: null,
 *   apply: (rows) => Promise.resolve(kept.push(...rows)),
 *   notice: () => Promise.resolve([]),
 *   report: () => {},
 *   send: () =>
 *     Promise.resolve(Response.json({
 *       data: {
 *         r1: { status: 'error', details: { error: 'DeviceNotRegistered' } },
 *       },
 *     })),
 * }
 * let at = '2026-01-01T00:00:00.000Z', taken = Date.parse(at)
 * let phone = { token: 'ExponentPushToken[abc]' }
 * let ticket = { person: 'ana', sender: 'club', ...phone, id: 'r1', at }
 * equal(await receipted(host, ticket, taken), RECEIPT)
 * equal(await receipted(host, ticket, taken + RECEIPT), undefined)
 * equal(kept.length, 1)
 * ```
 */
export let receipted = async (
  host: Delivery,
  ticket: PushTicket,
  now: number = Date.now(),
): Promise<number | undefined> => {
  let age = now - Date.parse(ticket.at)
  if (age < RECEIPT) return RECEIPT - age
  let receipt = (await receipts([ticket.id], host.send, host.watch))
    .get(ticket.id)
  if (receipt == 'ok') return
  if (receipt == undefined) {
    if (age < KEPT) return RECEIPT
    host.report(
      new Error(`Expo kept no receipt for push ticket ${ticket.id}`),
      'push receipt',
    )
    return
  }
  if (receipt instanceof Unpushed) {
    host.report(receipt, 'push receipt')
    return
  }
  await lost(host, ticket.person, ticket.sender, {
    subscription: { token: ticket.token },
    status: receipt,
  })
}
