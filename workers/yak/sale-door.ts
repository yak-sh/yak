// The customer door returns one checked receipt or artifact. The seller's
// graph remains behind its existing editor authority.
import { appReads } from '@yaks/platform/app-authority'
import type { Bundle, Comp } from '@yaks/graph'
import { createElement as h, type ReactNode } from 'react'
import { Stack } from '@yaks/ui/parts'
import { type Built, joined, type Line, line, sub } from '@yaks/query'
import { orderSubscription, subscriptionStatus } from '@yaks/platform/sales'
import { mode, reads } from '@yaks/member'
import type { Answer, Asked } from './apps.ts'
import { appStore, url as appUrl } from './directory.ts'
import type { App } from '@yaks/platform/directory-types'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { blobPrefix } from './blob-key.ts'
import { blobBytes } from './files.ts'
import { r2Objects } from './lib/objects.ts'
import { imageVariant } from '@yaks/platform/blob-images'
import { uploaded } from './uploads.ts'
import { Untaken, useOf } from '@yaks/blob/upload'
import { type Artifact, bodyOf, type Put } from '@yaks/blob'
import { referenceFiles } from '@yaks/platform/reference-files'
import { keyed } from './platform-keys.ts'
import { privateImagesReady } from './private-images.ts'
import {
  backTo,
  giftPortal,
  giving,
  quoteDoor,
  refundDoor,
  refusedSell,
  statements,
} from './sell.ts'
import { donationSettings, givingPage } from '@yaks/platform/giving-pages'
import { url as hostUrl } from '@yaks/platform/host'
import { donationPath } from '@yaks/platform/routes'
import { donationAccount, fundPayment, payments, shops } from './payments.ts'
import type { Fund } from '@yaks/platform/giving'
import { page } from './pages.ts'
import { asset } from './sheets.ts'
import { instrumentEid } from '@yaks/platform/instrument'
import {
  ARTIFACT_LIFE,
  artifactPermit,
  artifactTicket,
  type Buyer,
  mayReceive,
  protectedArtifact,
  type SaleAccess,
} from '@yaks/platform/sale-private'

let privateJson = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  })
let missing = () => privateJson({ error: { code: 'not_found' } }, 404)
let editor = ({ who }: Asked) =>
  who.role == 'owner' || String(who.role) == 'editor'
let storeOf = ({ env, space, app }: Pick<Asked, 'env' | 'space' | 'app'>) =>
  metaOf(appStore(env.STORE, space, app, env), {
    ...KERNEL,
    'x-yak-person': app.eid,
    'x-yak-role': 'editor',
  })
let accessOf = (row: Bundle) => row.sale_access as SaleAccess | undefined
let customer = (at: Asked, subject?: Buyer): Buyer =>
  subject ??
    {
      person: at.who.service?.person ?? at.who.person,
      via: at.who.via,
      ...(at.who.service?.person == null ||
          at.who.service.person === at.who.person
        ? { browsers: at.who.browsers }
        : {}),
    }
let allowed = (at: Asked, row: Bundle, subject?: Buyer) =>
  (!subject && editor(at)) || mayReceive(
    accessOf(row) ?? {},
    customer(at, subject),
  )
let artifactRows = (rows: Bundle[], sha: string, bytes: number) => {
  let attachment = rows.find((row) => row.attachment)!.attachment as Comp
  return rows.map((row) =>
    row.entity.eid == sha
      ? {
        ...row,
        artifact: { address: sha, media_type: attachment.mime, size: bytes },
      }
      : row
  )
}

/** Provider payment identifiers stay on the seller's graph. */
export let customerReceipt = (row: Bundle) => {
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
  let graph = storeOf(at)
  let rows = await graph.query(
    line`(.entity.eid=${id} .order|.order.quote=${id}) ?sale_access ?doc`,
  )
  let row = rows.find((row) => row.order && allowed(at, row))
  return row ? privateJson(customerReceipt(row)) : missing()
}

/** Keep `bytes` as a private artifact of one customer of `app`: the seller's
 * app reads it on their behalf (`subject=customer`), and nobody else can.
 * A file a customer sends a seller arrives here, by the seller's worker
 * (`/pay/artifacts`) or by the app's MCP door (app-mcp.ts). */
export let keepArtifact = async (
  env: Asked['env'],
  space: Asked['space'],
  app: App,
  bytes: Put,
  file: { mime: string; name: string },
  customer: { buyer?: string | null; via?: string | null },
) => {
  let kept = await uploaded(
    env,
    space,
    app,
    storeOf({ env, space, app }),
    bytes,
    {
      ...file,
      protect: (rows, sha, size) =>
        protectedArtifact(artifactRows(rows, sha, size), sha, customer),
    },
  )
  return {
    eid: kept.sha,
    attachment: kept.use,
    url: `/${app.slug}/api/pay/artifacts/${kept.sha}`,
    mime: kept.mime,
    bytes: kept.bytes,
    ...kept.size,
  }
}

let upload = async (at: Asked) => {
  if (at.req.method != 'POST') return at.json(405, 'method_not_allowed')
  if (!editor(at)) return at.json(403, 'not_an_editor')
  let url = new URL(at.req.url)
  let buyer = url.searchParams.get('buyer')
  let via = url.searchParams.get('via')
  if (!buyer && !via) return at.json(400, 'missing_customer')
  let bytes = bodyOf(at.req)
  if (bytes.size === 0) return at.json(400, 'no_bytes')
  let name = at.req.headers.get('x-yak-name') ?? ''
  try {
    name = decodeURIComponent(name)
  } catch { /* Keep the sent name. */ }
  return privateJson(
    await keepArtifact(at.env, at.space, at.app, bytes, {
      mime: at.req.headers.get('content-type') ?? 'application/octet-stream',
      name,
    }, { buyer, via }),
  )
}

let entitled = async (at: Asked, sha: string, subject?: Buyer) => {
  let rows = await storeOf(at).query(
    line`.sale_artifact.artifact=${sha} ?sale_access`,
  )
  return rows.some((row) => allowed(at, row, subject))
}

/** Scheduled app work narrows its merchant authority to the captured customer.
 * A missing customer in this mode never falls back to the seller. */
let artifactSubject = (at: Asked): Buyer | Response | undefined => {
  let params = new URL(at.req.url).searchParams
  let mode = params.get('subject')
  if (!params.has('subject') && !params.has('buyer') && !params.has('via')) {
    return undefined
  }
  if (mode != 'customer') {
    return at.json(
      400,
      'subject',
      'Use subject=customer to restrict an artifact read',
    )
  }
  if (!editor(at)) {
    return at.json(
      403,
      'subject',
      'Only the seller app or an editor selects a customer subject',
    )
  }
  let person = params.get('buyer'), via = params.get('via')
  if (!person && !via) {
    return at.json(
      400,
      'missing_customer',
      'A customer subject needs its buyer or browser instrument',
    )
  }
  return { person, via }
}

let accessFilter = (who: Buyer): Built | null => {
  let instruments = who.person && who.browsers !== undefined
    ? who.browsers
    : who.via
    ? [instrumentEid(who.via)]
    : []
  let clauses = [
    ...who.person ? [line`.sale_access.buyer=${who.person}`] : [],
    ...instruments.length
      ? [
        line`(!sale_access.buyer .sale_access.via=${instruments})`,
      ]
      : [],
  ]
  return clauses.length ? line`(${sub(joined(clauses, '|'))})` : null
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
    ? await storeOf(at).query(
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
  let [row] = await storeOf(at).query(
    line`.entity.eid=${id} .order.subscription ?sale_access`,
  )
  let order = orderSubscription(row)
  if (
    !order?.payer || !order.account ||
    !mayReceive(accessOf(row) ?? {}, customer(at))
  ) {
    return missing()
  }
  let provider = await shops(at.env)
  let url = await provider.portal(
    order.account,
    order.payer,
    order.subscription,
    appUrl(at.space, at.app, at.env),
    'subscription',
  )
  return privateJson({ url })
}

// One returned value per selected address, even if many customers or browser
// instruments hold it. Chunked reads keep query URLs and returned rows bounded.
let linkedArtifacts = async (
  read: (asked: Line) => Promise<unknown>,
  artifacts: string[],
  who?: Buyer,
): Promise<Set<string>> => {
  let filter = who ? accessFilter(who) : line``
  if (filter === null) return new Set()
  let found = new Set<string>()
  for (let at = 0; at < artifacts.length; at += 128) {
    let chunk = artifacts.slice(at, at + 128)
    let rows = await read(
      line`.sale_artifact.artifact=${chunk} ${
        sub(filter)
      } .distinct=sale_artifact.artifact`,
    ) as { distinct: string[] }
    for (let sha of rows.distinct) found.add(sha)
  }
  return found
}

let artifactUrl = async (at: Asked, sha: string, now: number) => {
  let url = new URL(at.req.url)
  url.pathname = url.pathname.slice(0, url.pathname.lastIndexOf('/artifacts')) +
    `/artifacts/${sha}`
  url.search = ''
  url.searchParams.set(
    'ticket',
    await artifactTicket(at.app.eid, sha, at.env.SESSION_SECRET!, now),
  )
  return { artifact: sha, url: url.href, expires: now + ARTIFACT_LIFE }
}

let artifactLinks = async (at: Asked) => {
  if (at.req.method != 'POST') return at.json(405, 'method_not_allowed')
  let subject = artifactSubject(at)
  if (subject instanceof Response) return subject
  let body = await at.req.json().catch(() => null) as
    | { artifacts?: unknown }
    | null
  let input = body?.artifacts
  if (
    !Array.isArray(input) || !input.length || input.length > 800 ||
    !input.every((sha) => typeof sha == 'string' && /^[0-9a-f]{64}$/.test(sha))
  ) {
    return at.json(
      400,
      'artifacts',
      'artifacts must contain 1 to 800 content-addressed artifact ids',
    )
  }
  let artifacts = [...new Set(input)] as string[]
  let graph = storeOf(at)
  let found = await linkedArtifacts(
    (asked) => graph.query(asked),
    artifacts,
    !subject && editor(at) ? undefined : customer(at, subject),
  )
  if (artifacts.some((sha) => !found.has(sha))) return missing()
  if (!at.env.SESSION_SECRET) return at.json(503, 'signing_unavailable')
  let now = Date.now()
  // Warm the signing key once before parallel signing, including in a cold
  // isolate; the shared key cache deliberately does not keep pending imports.
  let first = await artifactUrl(at, artifacts[0], now)
  let rest = await Promise.all(
    artifacts.slice(1).map((sha) => artifactUrl(at, sha, now)),
  )
  return privateJson({ links: [first, ...rest], expires: now + ARTIFACT_LIFE })
}

let artifacts = async (at: Asked, sha: string, link: boolean) => {
  let { req, env, app, space } = at
  let subject = artifactSubject(at)
  if (subject instanceof Response) return subject
  let token = new URL(req.url).searchParams.get('ticket')
  let signed = !subject && !link && !!token && !!env.SESSION_SECRET &&
    await artifactPermit(token, app.eid, sha, env.SESSION_SECRET)
  if (!signed && !await entitled(at, sha, subject)) return missing()
  if (link) {
    if (req.method != 'POST') return at.json(405, 'method_not_allowed')
    if (!env.SESSION_SECRET) return at.json(503, 'signing_unavailable')
    let now = Date.now()
    let { url, expires } = await artifactUrl(at, sha, now)
    return privateJson({ url, expires })
  }
  if (req.method != 'GET' && req.method != 'HEAD') {
    return at.json(405, 'method_not_allowed')
  }
  // A signed URL never revives bytes whose entitlement has been removed.
  if (
    signed &&
    !(await storeOf(at).query(line`.sale_artifact.artifact=${sha}`)).length
  ) {
    return missing()
  }
  let [file] = await storeOf(at).query(line`.entity.eid=${await useOf(sha)}`)
  if (!file?.attachment) return missing()
  let mime = String((file.attachment as Comp).mime)
  let read = (range?: string | null, method?: string) =>
    blobBytes(env, app, blobPrefix(space, app), sha, range, method)
  // A picture asked for at a `width` is resized as the app's files are
  // (./api/blob), once its reader is known to be entitled to it.
  let sized = await imageVariant(
    app.eid,
    new URL(req.url).pathname.slice(0, -at.path.length) + '/blob/',
    env.IMAGES,
    env.SESSION_SECRET,
    undefined,
    undefined,
    { store: r2Objects(env.BLOBS), prefix: blobPrefix(space, app) },
  )(req, sha, { mime, etag: sha }, async () => {
    let source = await read()
    if (source.ok) return source
    await source.body?.cancel()
    return null
  })
  if (sized) return sized
  let body = await read(req.headers.get('range'), req.method)
  if (!body.ok) return body
  let headers = new Headers(body.headers)
  headers.set('content-type', mime)
  headers.set('cache-control', 'private, no-store')
  headers.set('x-content-type-options', 'nosniff')
  return new Response(body.body, { status: body.status, headers })
}

type GivingAt = Pick<Asked, 'req' | 'env' | 'space' | 'app'> & {
  who: Pick<Asked['who'], 'person'>
}

let givingTerms = async (
  { req, env, space }: Omit<GivingAt, 'app' | 'who'>,
) => {
  let { name: provider, shops } = await payments(env)
  return {
    request: req,
    provider,
    mode: shops.mode(),
    connected: async (test: boolean) => {
      if (!test && refusedSell(space, env)) return null
      let account = await donationAccount(env, space, test)
      return account && {
        embedded: account.shops.embedded?.on() ?? false,
        shared: !!account.designation,
      }
    },
    rates: {
      card: shops.costs.card,
      recurring: shops.costs.recurring,
      minimum: shops.minimum('usd'),
    },
  }
}

let givingSource = (at: GivingAt) => {
  let { env, space, app, who } = at
  let store = storeOf(at)
  return {
    slug: app.slug,
    title: app.title || app.slug,
    public: reads(mode(app.access), null),
    link: new URL('api/pay/give', appUrl(space, app, env)).href,
    store: {
      read: store.query,
      write: (rows: Parameters<typeof store.apply>[0]) =>
        store.apply(rows, { 'x-yak-person': who.person ?? app.eid }),
    },
    tally: store.tally,
    letters: (year: number) => statements(env, at, { year }),
  }
}

let givingFrame = (env: Asked['env']) =>
(
  { controls, ...params }: {
    title: string
    lead?: string
    status?: number
    controls?: boolean
  },
  ...parts: ReactNode[]
) =>
  page(env, {
    ...params,
    headers: {
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
    },
    head: controls
      ? `<script type="module" src="${
        asset(env, '_giving.js')
      }" crossorigin></script>`
      : '',
  }, ...parts)

export let showGiving = async (at: Asked, shown: URL) =>
  givingPage(
    {
      ...await givingTerms(at),
      ...givingSource(at),
      payment: async (fund: Fund) => {
        let { test, account } = await fundPayment(at.env, at.space, fund)
        return {
          test,
          account: account &&
            { embedded: account.shops.embedded?.on() ?? false },
        }
      },
      page: givingFrame(at.env),
    },
    (body) =>
      giving(at.env, {
        space: at.space,
        app: at.app.slug,
        root: shown.href,
        paymentDomain: shown.hostname,
        buyer: at.who.service?.person ?? at.who.person,
        via: at.who.via,
      }, body),
  )

export let fundSettings = async (
  at: Omit<GivingAt, 'app'> & {
    apps: App[]
    legacy?: string
    back?: URL
    create?: () => Promise<App | { refused: string }>
  },
  action: URL,
  draw: (status: number, parts: ReactNode[]) => Response | Promise<Response>,
) => {
  let { create } = at
  return donationSettings(
    {
      ...await givingTerms(at),
      apps: at.apps.map((app) => () => givingSource({ ...at, app })),
      legacy: at.legacy,
      back: at.back,
      create: create && (async () => {
        let app = await create()
        return 'refused' in app ? app : givingSource({ ...at, app })
      }),
    },
    action,
    at.env.CLOCK?.now() ?? Date.now(),
    draw,
  )
}

export let saleDoor: Answer = async (at) => {
  if (at.path.startsWith('/pay/references/')) {
    if (!editor(at)) return at.json(403, 'not_an_editor')
    let db = storeOf(at)
    return referenceFiles({
      bucket: at.env.BLOBS,
      scope: blobPrefix(at.space, at.app),
      images: at.env.IMAGES,
      ready: async () => privateImagesReady(await keyed(at.env)),
      find: async (id) => {
        let [row] = await db.query(line`.entity.eid=${id} .artifact`)
        return row?.artifact as Artifact | undefined
      },
      keep: async (eid, artifact) => {
        await db.apply([{ entity: { eid }, artifact, sale_access: {} }])
      },
    })(at.req, at.path)
  }
  if (at.path == '/pay/donations') {
    if (at.who.role != 'owner') return at.json(403, 'not_an_owner')
    if (!['GET', 'HEAD', 'POST'].includes(at.req.method)) {
      return at.json(405, 'method_not_allowed')
    }
    let requested = new URL(at.req.url)
    if (at.req.method != 'POST') {
      let to = new URL(
        hostUrl(at.env, donationPath(at.space.slug, at.app.slug)),
      )
      for (let name of ['year', 'saved']) {
        let value = requested.searchParams.get(name)
        if (value != null) to.searchParams.set(name, value)
      }
      return new Response(null, {
        status: 303,
        headers: { location: to.href, 'cache-control': 'private, no-store' },
      })
    }
    return fundSettings(
      { ...at, apps: [at.app], legacy: at.app.slug },
      new URL(requested.pathname, requested),
      (status, parts) =>
        givingFrame(at.env)(
          {
            title: 'Donations',
            lead: 'Set up a fund and see what it received.',
            status,
          },
          h(
            'p',
            null,
            h('a', { href: backTo(at.space, at.env) }, 'Back to Selling'),
          ),
          h(Stack, null, ...parts),
        ),
    )
  }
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
