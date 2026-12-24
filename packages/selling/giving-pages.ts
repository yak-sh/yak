import { createElement as h, type ReactNode } from 'react'
import { Card, ErrorNotice, Form, Notice } from '@yaks/ui/parts'
import { bodyOf, holding } from '@yaks/blob'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { type Line, line } from '@yaks/query'
import { lanes } from '@yaks/fp'
import type { PaymentSession } from '@yaks/host/payments'
import {
  type Choice,
  type Fund,
  fundOf,
  NOTHING_GIVEN,
  priceOf,
  type Rates,
  suggested,
} from './giving.ts'
import {
  donorForm,
  type FundSummary,
  fundsView,
  paymentForm,
  reviewForm,
  type Tally,
  totalsView,
} from './giving-view.ts'

type Store = {
  read: (line: Line) => Promise<Bundle[]>
  write: (rows: Bundle[]) => Promise<unknown>
}

type Page = {
  title: string
  lead?: string
  status?: number
  controls?: boolean
}

type GivingTerms = {
  request: Request
  provider: string
  mode: 'test' | 'live' | undefined
  connected: (
    test: boolean,
  ) => Promise<{ embedded: boolean; shared?: boolean } | null>
  rates: Rates
}

type Giving = GivingTerms & { store: Store; link: string }

let form = async (request: Request) => {
  if (!request.body) return null
  let body = await holding(bodyOf(request), 4096)
  if (body instanceof Uint8Array) {
    return new URLSearchParams(new TextDecoder().decode(body))
  }
  await body.stream.cancel()
  return null
}

let move = (location: string) =>
  new Response(null, {
    status: 303,
    headers: { location, 'cache-control': 'private, no-store' },
  })

let named = (row: Bundle) => ({
  eid: row.entity.eid,
  fund: fundOf(row as Parameters<typeof fundOf>[0]),
})

let isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id)

let funds = async (store: Store, id?: string | null) => {
  let rows = id
    ? isId(id)
      ? await store.read(line`.entity.eid=${id}&.fund&?doc&?fund_receipt`)
      : []
    : await store.read(line`.fund&?doc&?fund_receipt&.order=doc.title`)
  return rows.map(named)
}

let chosen = (fund: Fund, body: URLSearchParams | null): Choice => ({
  amount: body?.get('amount') ??
    (fund.amounts[0] == null ? '' : (fund.amounts[0] / 100).toFixed(2)),
  monthly: body?.get('frequency') == 'month',
  cover: body?.get('cover') == 'on',
  key: body?.get('key') || mint(),
})

export let givingPage = async (
  at: Giving & {
    payment: (
      fund: Fund,
    ) => Promise<{ test: boolean; account: { embedded: boolean } | null }>
    page: (page: Page, ...parts: ReactNode[]) => Response
  },
  checkout: (body: Record<string, unknown>) => Promise<Response>,
): Promise<Response> => {
  let { request, store, rates, provider } = at
  let url = new URL(request.url)
  let body = request.method == 'POST' ? await form(request) : null
  let [row] = await funds(
    store,
    body?.get('fund') ?? url.searchParams.get('fund'),
  )
  if (!row) return at.page({ title: 'Fund unavailable', status: 404 })
  let { fund, eid } = row
  let route = url.pathname
  let urlFor = new URL(at.link)
  urlFor.searchParams.set('fund', eid)
  let { test, account } = await at.payment(fund)
  if (request.method == 'GET' && url.searchParams.has('status')) {
    return Response.json({
      fund: eid,
      title: fund.title,
      test,
      embedded: account?.embedded ?? false,
    }, { headers: { 'cache-control': 'private, no-store' } })
  }
  let draw = (part: ReactNode, status = 200) =>
    at.page({
      title: fund.title,
      lead: test ? 'Test giving page. No money will move.' : 'Make a donation',
      controls: true,
      status,
    }, part)
  if (request.method != 'POST' && url.searchParams.has('returned')) {
    return draw(
      h(
        Card,
        null,
        'If your payment completed, a receipt will arrive by email.',
      ),
    )
  }
  let fields = chosen(fund, body)
  let edit = (error?: string, status = 200) =>
    draw(
      donorForm(fund, eid, route, fields, rates, provider, !!account, error),
      status,
    )
  if (!account) {
    return edit(
      test
        ? 'Test checkout opens when a sandbox account is connected.'
        : 'This fund is currently closed to payments.',
      body ? 409 : 200,
    )
  }
  if (request.method != 'POST') return edit()
  if (!body || !isId(fields.key)) return edit('Enter your gift again.', 400)
  let priced = priceOf(fields, rates)
  if ('refused' in priced) return edit(priced.refused, 400)
  let { charge } = priced
  if (
    body.get('act') != 'checkout' || body.get('priced') != String(charge.total)
  ) {
    return draw(
      reviewForm(
        route,
        eid,
        fields,
        charge.total,
        charge.covered,
        provider,
        account.embedded,
      ),
    )
  }
  let cancel = urlFor.href
  urlFor.searchParams.set('returned', '1')
  let response = await checkout({
    ...priced.asked,
    fund: eid,
    test,
    key: fields.key,
    success: urlFor.href,
    cancel,
    ...(account.embedded ? { embedded: true } : {}),
  })
  let result = await response.json() as {
    url?: string
    checkout?: PaymentSession
    error?: { message?: string }
  }
  if (response.ok && result.checkout) {
    return draw(
      paymentForm(cancel, urlFor.href, fields, charge.total, result.checkout),
    )
  }
  return response.ok && result.url ? move(result.url) : edit(
    result.error?.message ?? 'Checkout is unavailable. Try again later.',
    response.status,
  )
}

let yearOf = (text: string | null, today: number) => {
  let year = Number(text)
  return Number.isInteger(year) && year >= 2020 && year <= today ? year : today
}

let totals = async (store: Store, year: number) => {
  let from = `${year}-01-01T00:00:00.000Z`
  let to = `${year + 1}-01-01T00:00:00.000Z`
  let gifts = await store.read(
    line`.gift.at>=${from}&.gift.at<${to}&.fields=gift.test,gift.total_cents`,
  )
  let live = { gifts: 0, cents: 0 }, test = { gifts: 0, cents: 0 }
  for (let row of gifts) {
    let gift = row.gift as Comp
    let tally = gift.test ? test : live
    tally.gifts++
    tally.cents += Number(gift.total_cents ?? 0)
  }
  return { live, test }
}

type FundSource = {
  slug: string
  title: string
  public: boolean
  link: string
  store: Store
  tally: (line: Line) => Promise<Record<string, number>>
  letters: (year: number) => Promise<Response>
}

let giftCounts = (source: FundSource) =>
  Promise.all([
    source.tally(
      line`.gift.fund&(.gift.test=false|!gift.test)&.tally=gift.fund`,
    ),
    source.tally(line`.gift.fund&.gift.test=true&.tally=gift.fund`),
  ])

let sum = (counts: Tally[]): Tally => ({
  gifts: counts.reduce((n, count) => n + count.gifts, 0),
  cents: counts.reduce((n, count) => n + count.cents, 0),
})

export let donationSettings = async (
  at: GivingTerms & {
    apps: (() => FundSource)[]
    legacy?: string
    back?: URL
    create?: () => Promise<FundSource | { refused: string }>
  },
  action: URL,
  now: number,
  draw: (status: number, parts: ReactNode[]) => Response | Promise<Response>,
): Promise<Response> => {
  let { request, rates, legacy } = at
  let search = new URL(request.url).searchParams
  let manage = action.pathname + action.search + action.hash
  let today = new Date(now).getUTCFullYear()
  let year = yearOf(search.get('year'), today)
  let body = request.method == 'POST' ? await form(request) : null
  let act = body?.get('act')
  let eid = body?.get('fund') ?? ''
  let app = (eid && body?.get('app')) || legacy
  let sources: {
    source: FundSource
    rows: Awaited<ReturnType<typeof funds>>
  }[] = []
  let [live] = await Promise.all([
    at.mode == 'live' ? at.connected(false) : null,
    lanes(4)(at.apps, async (open) => {
      let source = open()
      sources.push({ source, rows: await funds(source.store) })
    }),
  ])
  let canLive = !!live
  sources.sort((a, b) => a.source.slug.localeCompare(b.source.slug))
  let used = sources.filter(({ rows }) => rows.length)
  let view = async (say?: string, status = 200) => {
    let rows: FundSummary[] = []
    let counts: Awaited<ReturnType<typeof totals>>[] = []
    await lanes(4)(used, async ({ source, rows: entries }) => {
      let [[paid, test], byYear] = await Promise.all([
        giftCounts(source),
        totals(source.store, year),
      ])
      counts.push(byYear)
      for (let entry of entries) {
        rows.push({
          ...entry,
          fund: entry.fund.autoLive
            ? { ...entry.fund, test: !live?.shared }
            : entry.fund,
          app: source.slug,
          appTitle: used.length > 1 ? source.title : undefined,
          link: source.link,
          gifts: paid[entry.eid] ?? 0,
          testGifts: test[entry.eid] ?? 0,
        })
      }
    })
    rows.sort((a, b) =>
      a.fund.title.localeCompare(b.fund.title) || a.app.localeCompare(b.app) ||
      a.eid.localeCompare(b.eid)
    )
    let forStatement = status >= 400 && act == 'statements' && counts.length
    let forFund = status >= 400 && body &&
      (act == 'save' && !eid || (act == 'save' || act == 'mode') &&
          rows.some((row) => row.eid == eid && row.app == app))
    let fundIssue = forFund && body && say ? { body, words: say } : undefined
    return draw(status, [
      say && !forStatement && !forFund
        ? status >= 400
          ? h(ErrorNotice, null, say)
          : h(Notice, { role: 'status' }, say)
        : null,
      canLive ? null : h(
        Form.Hint,
        null,
        `Live gifts require a paid plan and a live ${at.provider} account connected to your space or shared for donations.`,
      ),
      fundsView(rows, manage, canLive, !!fundIssue && !eid, fundIssue),
      counts.length
        ? totalsView(
          action,
          year,
          today,
          sum(counts.map((n) => n.live)),
          sum(counts.map((n) => n.test)),
          forStatement ? say : undefined,
        )
        : null,
    ])
  }
  if (request.method != 'POST') {
    return view(search.has('saved') ? 'Fund saved.' : undefined)
  }
  if (act == 'statements') {
    year = yearOf(body!.get('year'), today)
    if (year >= today) return view('Choose a completed calendar year.', 400)
    let targets = legacy
      ? sources.filter(({ source }) => source.slug == legacy)
      : used
    let count = 0
    for (let { source } of targets) {
      let response = await source.letters(year)
      let { letters } = await response.json() as { letters?: number }
      if (!response.ok) {
        return view(
          'Year-end statements are unavailable. Please try again.',
          response.status,
        )
      }
      count += letters ?? 0
    }
    return view(
      count ? `${count} statements queued.` : 'No new statements to send.',
    )
  }
  let found = (!legacy || app == legacy)
    ? sources.find(({ source }) => source.slug == app)
    : undefined
  let existing = eid ? found?.rows.find((row) => row.eid == eid) : undefined
  if (eid && !existing) return view('Fund unavailable.', 404)
  let mode = body?.get('mode')
  if (mode == 'live' && !canLive) {
    return view(
      'Connect a live account or get a donation account grant before enabling live gifts.',
      409,
    )
  }
  let saved = new URL(at.back ?? action)
  saved.searchParams.set('saved', '1')
  let done = () => move(saved.pathname + saved.search + saved.hash)
  if (
    act == 'mode' && found && existing && (mode == 'test' || mode == 'live')
  ) {
    await found.source.store.write([{
      entity: { eid },
      fund: { test: mode == 'test', auto_live: null },
    }])
    return done()
  }
  if (act != 'save' || !body) return view('Enter the fund details again.', 400)
  let title = body.get('title')?.trim() ?? ''
  let holder = body.get('holder')?.trim() ?? ''
  let statement = body.get('statement')?.trim() || NOTHING_GIVEN
  let amounts = suggested(body.get('amounts') ?? '', rates.minimum)
  if (
    !title || !holder || /[\r\n]/.test(title + holder) || title.length > 120 ||
    holder.length > 120 || statement.length > 400 || !amounts
  ) {
    return view(
      'Enter a fund name, the legal recipient, and up to six valid dollar amounts.',
      400,
    )
  }
  let choose = ({ source }: typeof sources[number]) => source.public
  let target = found?.source ??
    used.find(({ source }) => source.public && source.slug == 'give')?.source ??
    used.find(choose)?.source ??
    used.at(0)?.source ??
    sources.find(({ source }) => source.public && source.slug == 'give')
      ?.source ??
    sources.find(choose)?.source ??
    await at.create?.()
  if (!target) return view('A giving page is unavailable here.', 409)
  if ('refused' in target) return view(target.refused, 409)
  await target.store.write([{
    entity: { eid: eid || mint() },
    doc: { title },
    fund: {
      holder: null,
      statement: null,
      amounts_cents: amounts.join(','),
      ...(!existing || mode ? { test: mode != 'live', auto_live: null } : {}),
    },
    fund_receipt: { holder, statement },
  }])
  return done()
}
