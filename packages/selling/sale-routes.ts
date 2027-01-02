// App sale routes under /api/pay. The app host lends its own store,
// payment service, blob operations, image resizing, and page rendering.
import type { Bundle, Comp } from '@yaks/graph'
import { line, sub } from '@yaks/query'
import { Untaken } from '@yaks/blob/upload'
import { appReads } from '@yaks/member/app-authority'
import { donations, giftEnded, type GivingHost } from './giving-routes.ts'
import {
  type ArtifactHost,
  artifactLinks,
  artifacts,
  references,
  upload,
} from './sale-artifacts.ts'
import { mayReceive } from './sale-private.ts'
import {
  accessFilter,
  accessOf,
  allowed,
  customer,
  editor,
  missing,
  privateJson,
  type SaleAsked,
} from './sale-request.ts'
import { orderSubscription, subscriptionStatus } from './sales.ts'
import { giftPortal, quoteDoor, refundDoor, statements } from './sell.ts'

export { fundSettings, showGiving } from './giving-routes.ts'
export { keepArtifact } from './sale-artifacts.ts'

export type SaleHost =
  & GivingHost
  & Omit<ArtifactHost, 'store' | 'SESSION_SECRET'>

type Asked = SaleAsked<SaleHost>

/** Provider payment identifiers stay on the seller's graph. */
let customerReceipt = (row: Bundle) => {
  let order = row.order as Comp
  let fields = [
    'items',
    'total_cents',
    'refunded_cents',
    'source',
    'status',
    'until',
    'quote',
    'document',
    'revision',
    'specification',
    'quantity',
    'currency',
    'destination',
    'shipping',
    'shipping_cents',
    'tax_cents',
  ]
  return {
    entity: { eid: row.entity.eid },
    doc: { title: (row.doc as Comp | undefined)?.title },
    order: Object.fromEntries(
      fields.filter((k) => order[k] != null)
        .map((k) => [k, order[k]]),
    ),
  }
}

let orders = async (at: Asked, id: string) => {
  if (at.req.method != 'GET') return at.json(405, 'method_not_allowed')
  let graph = at.env.store(at.space, at.app)
  let rows = await graph.query(
    line`(.entity.eid=${id} .order|.order.quote=${id}) ?sale_access ?doc`,
  )
  let row = rows.find((row) => row.order && allowed(at, row))
  return row ? privateJson(customerReceipt(row)) : missing()
}

let subscription = async (at: Asked) => {
  if (at.req.method != 'GET') return at.json(405, 'method_not_allowed')
  if (!appReads(at.app.access, at.who)) return at.refuse('not_a_reader')
  let params = new URL(at.req.url).searchParams
  let buyer = params.get('buyer')
  if (params.has('buyer') && !editor(at)) {
    return at.json(403, 'not_an_editor')
  }
  if (params.has('buyer') && !buyer) return at.json(400, 'missing_customer')
  let who = customer(at, buyer ? { person: buyer } : undefined)
  let filter = accessFilter(who)
  let rows = filter
    ? await at.env.store(at.space, at.app).query(
      line`.order.subscription ${sub(filter)} ?sale_access .order=-created.at`,
    )
    : []
  return privateJson(subscriptionStatus(
    rows.filter((row) => mayReceive(accessOf(row) ?? {}, who)),
    params.get('product'),
    at.env.CLOCK?.now() ?? Date.now(),
  ))
}

let subscriptionPortal = async (at: Asked, id: string) => {
  if (at.req.method != 'POST') return at.json(405, 'method_not_allowed')
  let [row] = await at.env.store(at.space, at.app).query(
    line`.entity.eid=${id} .order.subscription ?sale_access`,
  )
  let order = orderSubscription(row)
  if (
    !order?.payer || !order.account ||
    !mayReceive(accessOf(row) ?? {}, customer(at))
  ) {
    return missing()
  }
  let { shops } = await at.env.payments()
  let url = await shops.portal(
    order.account,
    order.payer,
    order.subscription,
    at.env.appUrl(at.space, at.app),
    'subscription',
  )
  return privateJson({ url })
}

export let saleDoor = async (at: Asked): Promise<Response | null> => {
  if (at.path.startsWith('/pay/references/')) return references(at)
  if (at.path == '/pay/donations') return donations(at)
  if (at.path == '/pay/subscription') return subscription(at)
  let portal = /^\/pay\/subscriptions\/([0-9a-f-]{36})\/portal$/.exec(at.path)
  if (portal) return subscriptionPortal(at, portal[1])
  if (at.path == '/pay/artifacts/links') return artifactLinks(at)
  let quote = /^\/pay\/quotes(?:\/([0-9a-f-]{36,64})(\/close)?)?$/.exec(
    at.path,
  )
  if (quote) {
    return editor(at)
      ? quoteDoor(
        at.req,
        at.env,
        { space: at.space, app: at.app },
        quote[1],
        !!quote[2],
      )
      : at.json(403, 'not_an_editor')
  }
  let refund = /^\/pay\/refunds(?:\/([0-9a-f-]{36}))?$/.exec(at.path)
  if (refund) {
    return editor(at)
      ? refundDoor(at.req, at.env, { space: at.space, app: at.app }, refund[1])
      : at.json(403, 'not_an_editor')
  }
  let gift = /^\/pay\/gifts\/([0-9a-f-]{36})$/.exec(at.path)
  if (gift) {
    if (at.req.method != 'GET') return at.json(405, 'method_not_allowed')
    return giftPortal(
      at.env,
      { space: at.space, app: at.app },
      gift[1],
      new URL(at.req.url).searchParams.get('ticket') ?? '',
      () => giftEnded(at),
    )
  }
  if (at.path == '/pay/statements') {
    if (at.req.method != 'POST') return at.json(405, 'method_not_allowed')
    return editor(at)
      ? statements(
        at.env,
        { space: at.space, app: at.app },
        await at.req.json().catch(() => null),
      )
      : at.json(403, 'not_an_editor')
  }
  if (at.path == '/pay/artifacts') {
    try {
      return await upload(at)
    } catch (e) {
      if (e instanceof Untaken) return at.json(e.status, e.code, e.message)
      throw e
    }
  }
  let order = /^\/pay\/orders\/([0-9a-f-]{36,64})$/.exec(at.path)
  if (order) return orders(at, order[1])
  let artifact = /^\/pay\/artifacts\/([0-9a-f]{64})(\/link)?$/.exec(at.path)
  return artifact ? artifacts(at, artifact[1], !!artifact[2]) : null
}
