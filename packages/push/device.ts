// A phone app that allowed notifications: its token on Expo's push service,
// which carries a message to Apple's or Google's for it. The app asks for
// the token on every launch and whenever the platform changes it, so a row
// here is the newest the phone said. The same payloads a browser is pushed
// (./notice.ts `said`, `declared`, `refreshed`, `closing`) are read here as
// the one notification a phone shows (`nativeOf`).
import { identityEid } from '@yaks/graph/identity'
import type { Operation } from '@yaks/outside'
import { posted, type Send, type Watch } from './post.ts'
import { Unpushed } from './unpushed.ts'

/** A phone app's push token, as the app's `getExpoPushTokenAsync` gave it. */
export type Device = { token: string }

/** Expo's door a message to a device is posted at. */
export const EXPO = 'https://exp.host/--/api/v2/push/send'

/** Whether `value` is a device a message can go to: a token Expo issued.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { isDevice } from '@yaks/push'
 * equal(isDevice({ token: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]' }), true)
 * equal(isDevice({ token: 'nope' }), false)
 * equal(isDevice({ endpoint: 'https://push.example/1' }), false)
 * ```
 */
export let isDevice = (value: unknown): value is Device =>
  /^Expo(nent)?PushToken\[[^\]]+\]$/.test(
    String((value as Device | null)?.token ?? ''),
  )

/** The eid of a device's `push_device` row, derived from its token, so a
 * phone registering again on its next launch is the same row. */
export let deviceEid = (token: string): string =>
  identityEid('push_device', [token])

/** One notification as a phone shows it: its words, where pressing it opens
 * (`data.url`), the icon's count, and the tag a newer one about the same
 * thing replaces it by. Only `badge` where it shows nothing. */
export type NativeMessage = {
  title?: string
  body?: string
  badge?: number
  data?: { url?: string; tag?: string }
}

type Pushed = {
  title?: string
  body?: string
  tag?: string
  url?: string
  count?: number | null
  close?: string[]
  app_badge?: string
  notification?: {
    title?: string
    body?: string
    tag?: string
    silent?: boolean
    data?: { url?: string; count?: number | null }
  }
}

let badgeOf = (count: unknown) =>
  typeof count == 'number' ? { badge: count } : {}

/**
 * A browser's payload as the phone shows it: a notification's words and
 * where it opens, or only the icon's count for a push that closes or quietly
 * refreshes what it showed, which a phone cannot take away from afar; none
 * where it would show and count nothing.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { nativeOf } from '@yaks/push'
 * import { closing, refreshed, said } from '@yaks/push/notice'
 * let notice = { title: 'Shep', body: 'Done.', tag: 't1', url: 'https://yaks.app/jeff' }
 * equal(nativeOf(said(notice, 2)), {
 *   title: 'Shep',
 *   body: 'Done.',
 *   badge: 2,
 *   data: { url: 'https://yaks.app/jeff', tag: 't1' },
 * })
 * equal(nativeOf(closing(['t1'], 0)), { badge: 0 })
 * equal(nativeOf(closing(['t1'])), null)
 * equal(nativeOf(refreshed({ ...notice, body: '' }, 't1', true, 1)), { badge: 1 })
 * ```
 */
export let nativeOf = (payload: string): NativeMessage | null => {
  let p = JSON.parse(payload) as Pushed
  let shown = p.notification
  if (shown) {
    let count = shown.data?.count ?? (p.app_badge ? Number(p.app_badge) : null)
    if (shown.silent) return count == null ? null : badgeOf(count)
    p = { ...shown, url: shown.data?.url, count }
  }
  if (p.close || !p.title) return p.count == null ? null : badgeOf(p.count)
  return {
    title: p.title,
    ...p.body ? { body: p.body } : {},
    ...badgeOf(p.count),
    data: {
      ...p.url ? { url: p.url } : {},
      ...p.tag ? { tag: p.tag } : {},
    },
  }
}

type Answer = {
  status?: string
  id?: string
  message?: string
  details?: { error?: string }
}

/** A message Expo took for `token`: the id its receipt is read by
 * ({@link receipts}), once Expo has heard from Apple or Google. */
export type Ticket = { token: string; id: string }

/** Expo's door the receipts of messages it took are read at. */
export const RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts'

let parsed = <T>(text: string): T | Record<string, never> => {
  try {
    return JSON.parse(text) as T
  } catch {
    return {}
  }
}

// What Expo's error for one message means: the phone without the app's token
// is gone (410); a refusal of this message or of our credentials is no
// outage, and a rate limit, or no answer at all, waits.
let refusal = (answer: Answer | undefined, why: string) => {
  let error = answer?.details?.error
  if (error == 'DeviceNotRegistered') return 410
  return new Unpushed(
    error == 'MessageRateExceeded' ? 429 : error ? 400 : 502,
    `${error ?? 'no ticket'}: ${answer?.message ?? why}`.slice(0, 200),
  )
}

// Expo takes no idempotency key, so a message is posted once.
let SENDING: Operation = { service: 'expo', name: 'send' }
// Reading receipts changes nothing. A rate limit is left to the next read.
let READING: Operation = {
  service: 'expo',
  name: 'receipts',
  replay: { kind: 'read' },
  attempts: 3,
  retryDelay: ({ error }, retry) =>
    error instanceof Unpushed && error.status == 429
      ? undefined
      : 500 * 2 ** (retry - 1),
}

let asked = async (
  url: string,
  operation: Operation,
  body: unknown,
  send?: Send,
  watch?: Watch,
): Promise<string> => {
  let got = await posted(
    operation,
    () =>
      new Request(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    send,
    watch,
  )
  if (typeof got != 'string') throw got
  return got
}

/**
 * Push `payload` (a browser's, read by `nativeOf`) to `device` through Expo:
 * its {@link Ticket} once Expo took it, `sent` when there was nothing to show,
 * 410 when Expo says the phone no longer has the app's token
 * (`DeviceNotRegistered`), and `Unpushed` for any other refusal, with `retry`
 * where waiting helps. Apple or Google can still refuse a message Expo took;
 * its receipt says so.
 */
export let sendDevice = async (
  device: Device,
  payload: string,
  send?: Send,
  watch?: Watch,
): Promise<Ticket | 'sent' | 410> => {
  let message = nativeOf(payload)
  if (!message) return 'sent'
  let { data, ...shown } = message
  let why = await asked(
    EXPO,
    SENDING,
    {
      to: device.token,
      ...shown,
      ...shown.title
        ? {
          sound: 'default',
          priority: 'high',
          ...data?.tag
            ? { collapseId: data.tag.slice(0, 64), tag: data.tag }
            : {},
        }
        : {},
      ...data ? { data } : {},
    },
    send,
    watch,
  )
  let got = parsed<{ data?: Answer | Answer[] }>(why)
  let ticket = Array.isArray(got.data) ? got.data[0] : got.data
  if (ticket?.status == 'ok') {
    return ticket.id ? { token: device.token, id: ticket.id } : 'sent'
  }
  let refused = refusal(ticket, why)
  if (refused == 410) return refused
  throw refused
}

/** What a receipt said of one ticket: Apple or Google took it (`ok`), the
 * phone no longer has the app's token (410), or another refusal. */
export type Receipt = 'ok' | 410 | Unpushed

// Expo reads at most this many receipts at once.
let BATCH = 1000

/**
 * The receipts Expo holds for `ids`, by id. A ticket with none is not yet
 * heard from, or older than the day Expo keeps one. Expo failing to answer
 * throws `Unpushed`, with `retry` where waiting helps.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { receipts } from '@yaks/push'
 * let expo = () =>
 *   Promise.resolve(Response.json({
 *     data: {
 *       a: { status: 'ok' },
 *       b: { status: 'error', details: { error: 'DeviceNotRegistered' } },
 *     },
 *   }))
 * let heard = await receipts(['a', 'b', 'c'], expo)
 * equal([heard.get('a'), heard.get('b'), heard.has('c')], ['ok', 410, false])
 * ```
 */
export let receipts = async (
  ids: string[],
  send?: Send,
  watch?: Watch,
): Promise<Map<string, Receipt>> => {
  let heard = new Map<string, Receipt>()
  for (let i = 0; i < ids.length; i += BATCH) {
    let why = await asked(
      RECEIPTS,
      READING,
      { ids: ids.slice(i, i + BATCH) },
      send,
      watch,
    )
    let got = parsed<{ data?: Record<string, Answer> }>(why).data ?? {}
    for (let [id, answer] of Object.entries(got)) {
      heard.set(id, answer?.status == 'ok' ? 'ok' : refusal(answer, why))
    }
  }
  return heard
}
