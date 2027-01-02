// Hosted giving pages and the seller's donation settings.
import { donationAccount, fundPayment } from './payments.ts'
import { createElement as h, type ReactNode } from 'react'
import { Stack } from '@yaks/ui/parts'
import { mode, reads } from '@yaks/member'
import type { App, Space } from '@yaks/platform/directory-types'
import { donationSettings, givingPage } from './giving-pages.ts'
import type { Fund } from './giving.ts'
import { url as hostUrl } from '@yaks/platform/host'
import type { metaOf } from '@yaks/store/meta'
import { donationPath } from '@yaks/platform/routes'
import type { SaleAsked } from './sale-request.ts'
import {
  backTo,
  giving,
  refusedSell,
  type Selling,
  statements,
} from './sell.ts'

export type GivingHost = Omit<Selling, 'store'> & {
  store: (
    space: Space,
    app: App,
  ) => Pick<ReturnType<typeof metaOf>, 'query' | 'apply' | 'tally'>
  page: (page: {
    title: string
    lead?: string
    status?: number
    headers: Record<string, string>
    head: string
  }, ...parts: ReactNode[]) => Response
  givingScript: () => string
}

type GivingAt = Pick<SaleAsked<GivingHost>, 'req' | 'env' | 'space' | 'app'> & {
  who: Pick<SaleAsked<unknown>['who'], 'person'>
}

let givingTerms = async (
  { req, env, space }: Omit<GivingAt, 'app' | 'who'>,
) => {
  let { name: provider, shops } = await env.payments()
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
  let store = env.store(space, app)
  return {
    slug: app.slug,
    title: app.title || app.slug,
    public: reads(mode(app.access), null),
    link: new URL('api/pay/give', env.appUrl(space, app)).href,
    store: {
      read: store.query,
      write: (rows: Parameters<typeof store.apply>[0]) =>
        store.apply(rows, { 'x-yak-person': who.person ?? app.eid }),
    },
    tally: store.tally,
    letters: (year: number) => statements(env, at, { year }),
  }
}

let givingFrame = (env: GivingHost) =>
(
  { controls, ...params }: {
    title: string
    lead?: string
    status?: number
    controls?: boolean
  },
  ...parts: ReactNode[]
) =>
  env.page({
    ...params,
    headers: {
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
    },
    head: controls
      ? `<script type="module" src="${env.givingScript()}" crossorigin></script>`
      : '',
  }, ...parts)

/** What a monthly gift's cancel link answers once the gift has ended. */
export let giftEnded = (
  { env, space, app }: Pick<GivingAt, 'env' | 'space' | 'app'>,
): Response =>
  givingFrame(env)(
    {
      title: 'Your monthly gift has ended',
      lead: 'You won’t be charged for it again.',
    },
    h(
      'p',
      null,
      h(
        'a',
        { href: env.appUrl(space, app) },
        `Back to ${app.title || app.slug}`,
      ),
    ),
  )

export let showGiving = async (
  at: SaleAsked<GivingHost>,
  shown: URL,
): Promise<Response> =>
  givingPage(
    {
      ...await givingTerms(at),
      ...givingSource(at),
      payment: async (fund: Fund) => {
        let { test, account } = await fundPayment(
          at.env,
          at.space,
          fund,
          !!at.app.shows,
        )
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
        ...at.app.shows ? { draft: at.app } : {},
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
): Promise<Response> => {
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

/** The app's legacy settings address; its GET moves to Selling. */
export let donations = (
  at: SaleAsked<GivingHost>,
): Response | Promise<Response> => {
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
