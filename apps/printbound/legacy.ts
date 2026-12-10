// The unsubscribe links PrintBound's mail sent before it moved here keep
// working. This door has no payment, rendering, fulfillment, membership or
// mail effects. What a customer's assistant calls is the platform's MCP door
// at the app's own `/mcp`, over the commands in vocab.json.
import { type Bundle, sha256 } from '@yaks/graph'
import { h } from 'preact'
import { Button } from '@yaks/ui/parts'
import { root } from '@yaks/store/request'
import { note } from './site/note.ts'

export type LegacyStore = {
  query: (q: string) => Promise<Bundle[]>
  apply?: (rows: Bundle[]) => Promise<unknown>
}
let json = (value: unknown, status = 200): Response =>
  Response.json(value, {
    status,
    headers: { 'cache-control': 'no-store, private' },
  })

let optOut = (request: Request, unsubscribed: boolean): Response => {
  if (request.headers.get('accept')?.includes('application/json')) {
    return json({ unsubscribed })
  }
  let page = note(
    root(request).href,
    'Unsubscribe',
    unsubscribed
      ? h(
        'p',
        {},
        'You’re unsubscribed. PrintBound won’t send you news or offers.',
      )
      : [
        h('p', {}, 'Stop getting news and offers from PrintBound by email.'),
        h('form', { method: 'post' }, h(Button, { mod: 'go' }, 'Unsubscribe')),
      ],
  )
  return new Response(page, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store, private',
    },
  })
}

/** The app wrapper supplies its trusted store; responses contain receipt fields only. */
export let legacyPage = async (
  request: Request,
  db: LegacyStore,
): Promise<Response | null> => {
  let url = new URL(request.url), path = url.pathname
  let unsubscribe = path.match(/^\/unsubscribe(?:\/([^/]+))?$/)
  if (unsubscribe && ['GET', 'POST'].includes(request.method)) {
    // The source mailed `/unsubscribe?token=…`, which suppressed on opening
    // and answers RFC 8058's one-click POST; the path form asks first.
    let token = url.searchParams.get('token') ?? ''
    let opens = !unsubscribe[1]
    try {
      if (unsubscribe[1]) token = decodeURIComponent(unsubscribe[1])
    } catch {
      return json({ error: 'This link is not available.' }, 404)
    }
    let [row] = token
      ? await db.query(
        `.legacy_opt_out.digest=${sha256(token)}&?mail_opt_out`,
      )
      : []
    if (!row) return json({ error: 'This link is not available.' }, 404)
    let suppress = opens || request.method === 'POST'
    if (suppress && !row.mail_opt_out) {
      if (!db.apply) {
        throw Error('The unsubscribe write boundary is unavailable')
      }
      await db.apply([{
        entity: row.entity,
        mail_opt_out: { at: new Date().toISOString() },
      }])
    }
    return optOut(request, suppress || !!row.mail_opt_out)
  }
  return null
}
