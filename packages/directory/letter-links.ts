// The addresses yaks.app's letters lead to (@yaks/mail/member-letters): a
// member's invite link and its QR code, and the link that unsubscribes them.
import { UNSUBSCRIBE } from '@yaks/mail/member-letters'
import { type Host, site, url } from '@yaks/platform/host'
import { opened, seal } from '@yaks/platform/seal'

let QR_AT = /^\/i\/([a-z0-9]{4,12})\/qr\.png$/i

/**
 * `/i/<code>/qr.png`: the QR code for the invite link a path's code makes, or
 * null for any other path. It reads nothing, since the code is in the link, so
 * it is the same for everyone and is cached a long time. The host lends
 * `qrPng`, which draws it (@yaks/dashboard/qr).
 *
 * ```ts
 * import { inviteQrDoor } from './letter-links.ts'
 * import { equal } from '@yaks/testing'
 * // a host lends @yaks/dashboard/qr's `qrPng`
 * let qrPng = (_text: string) => Promise.resolve(new Uint8Array([1]))
 * let res = await inviteQrDoor(new Request('https://yaks.app/i/k7q2m/qr.png'), { APEX: 'yaks.app' }, qrPng)
 * equal(res?.headers.get('content-type'), 'image/png')
 * equal(await inviteQrDoor(new Request('https://yaks.app/i/k7q2m'), { APEX: 'yaks.app' }, qrPng), null)
 * ```
 */
export let inviteQrDoor = async (
  req: Request,
  env: Host,
  qrPng: (text: string) => Promise<Uint8Array<ArrayBuffer>>,
): Promise<Response | null> => {
  let code = QR_AT.exec(new URL(req.url).pathname)?.[1]?.toLowerCase()
  if (!code || (req.method != 'GET' && req.method != 'HEAD')) return null
  let bytes = await qrPng(site(env).invite(code))
  return new Response(req.method == 'HEAD' ? null : bytes, {
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  })
}

/** The link that unsubscribes `person` with one click, sealed with the
 * platform's `secret` so it names nobody else. */
export let unsubscribeLink = async (
  env: Host,
  secret: string,
  person: string,
): Promise<string> =>
  url(
    env,
    `${UNSUBSCRIBE}?t=${
      encodeURIComponent(await seal('letters', { person }, secret))
    }`,
  )

/** The person an unsubscribe link's ticket names, or null for one that names
 * nobody. */
export let ticketed = async (
  ticket: string,
  secret: string,
): Promise<string | null> => {
  let held = await opened<{ person?: unknown }>('letters', ticket, secret)
  return typeof held?.person == 'string' ? held.person : null
}
