// A phone app that allowed notifications: its token on Expo's push service,
// which carries a message to Apple's or Google's for it. The app asks for
// the token on every launch and whenever the platform changes it, so a row
// here is the newest the phone said. The same payloads a browser is pushed
// (./notice.ts `said`, `declared`, `refreshed`, `closing`) are read here as
// the one notification a phone shows (`nativeOf`).
import { identityEid } from '@yaks/graph/identity'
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

type Ticket = {
  status?: string
  message?: string
  details?: { error?: string }
}

/**
 * Push `payload` (a browser's, read by `nativeOf`) to `device` through Expo:
 * `sent` once Expo took it or there was nothing to show, 410 when Expo says
 * the phone no longer has the app's token (`DeviceNotRegistered`), and
 * `Unpushed` for any other refusal, with `retry` where waiting helps.
 */
export let sendDevice = async (
  device: Device,
  payload: string,
  send: (request: Request) => Promise<Response> = (r) => fetch(r),
): Promise<'sent' | 410> => {
  let message = nativeOf(payload)
  if (!message) return 'sent'
  let { data, ...shown } = message
  let response = await send(
    new Request(EXPO, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        to: device.token,
        ...shown,
        ...shown.title
          ? {
            sound: 'default',
            priority: 'high',
            ...data?.tag ? { collapseId: data.tag.slice(0, 64) } : {},
          }
          : {},
        ...data ? { data } : {},
      }),
    }),
  )
  let why = await response.text().catch(() => '')
  if (!response.ok) {
    let later = Number(response.headers.get('retry-after'))
    throw new Unpushed(
      response.status,
      why.slice(0, 200),
      later > 0 ? later * 1000 : 1000,
    )
  }
  let got = (() => {
    try {
      return JSON.parse(why) as { data?: Ticket | Ticket[] }
    } catch {
      return {}
    }
  })()
  let ticket = Array.isArray(got.data) ? got.data[0] : got.data
  if (ticket?.status == 'ok') return 'sent'
  let error = ticket?.details?.error
  if (error == 'DeviceNotRegistered') return 410
  throw new Unpushed(
    // A refusal of this message or of our credentials is no outage: the
    // alert goes the next way. A rate limit, or no ticket at all, waits.
    error == 'MessageRateExceeded' ? 429 : error ? 400 : 502,
    `${error ?? 'no ticket'}: ${ticket?.message ?? why}`.slice(0, 200),
  )
}
