import { equal, test } from '@yaks/testing'
import { door } from '@yaks/tracker/report'
import { reportAudience } from '@yaks/tracker/report-audience'
import { CHECK } from '@yaks/browser/checking'
import { GRANT } from '@yaks/platform/routes'
import { classed } from './visitor.ts'
import { bearing } from '@yaks/platform/routes'

let senders = { classed, own: bearing, check: CHECK }

let chrome = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
let report = { message: 'TypeError: Failed to fetch at main.tsx:40' }
let post = (body: unknown, agent?: string, cf?: object) =>
  Object.assign(
    new Request('https://example.test/api/report', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: agent ? { 'user-agent': agent } : {},
    }),
    { cf },
  )

test('automated app reports count apart before filing and lookup', async () => {
  let counts: object[] = [], filed: [string, number][] = []
  let reads = 0, checks = 0
  let handle = (req: Request) =>
    door({
      ...reportAudience(req, 'app', senders, (count) =>
        counts.push({ ...count })),
      file: (b, index) =>
        filed.push([b.message, index]),
      serving: () =>
        ++reads,
      flooding: () => (++checks, false),
    })(req)
  for (
    let request of [
      post({}, undefined, { asn: 13335 }),
      post([report, report], undefined, { asn: 13335 }),
      post(report, chrome.replace('Chrome/', 'HeadlessChrome/')),
      post(report, chrome, { verifiedBotCategory: 'Search Engine Crawler' }),
      post(report, 'Mozilla/5.0 (compatible; GPTBot/1.2)'),
    ]
  ) equal((await handle(request)).status, 204)
  equal(counts, [{ bot: 2 }, { bot: 1 }, { verified: 1 }, { agent: 1 }])
  equal([filed, reads, checks], [[], 0, 0])

  equal((await handle(post({}, chrome))).status, 204)
  equal(checks, 1)
})

test('what a page our own check opened says broke files nothing, but a server failure it met is filed', async () => {
  let page = `https://example.test/?utm_source=${CHECK}`
  let thrown = { message: 'TypeError: e is not a function', page }
  let failed = { message: '500 /api/query: boom', status: 500, page }
  let known = {
    ...failed,
    filed: crypto.randomUUID(),
    breadcrumbs: [{ at: '2026-12-24', category: 'press', message: 'Enter' }],
  }
  for (
    let [agent, cf] of [
      [chrome, undefined],
      [chrome.replace('Chrome/', 'HeadlessChrome/'), {
        verifiedBotCategory: 'Monitoring',
      }],
    ] as const
  ) {
    let counts: object[] = [], filed: string[] = [], trails: string[] = []
    await door({
      ...reportAudience(
        post([thrown, failed, known], agent, cf),
        'app',
        senders,
        (count) => counts.push({ ...count }),
      ),
      file: (b) => filed.push(b.message),
      trail: (b) => trails.push(b.filed),
    })(post([thrown, failed, known], agent, cf))
    equal([counts, filed, trails], [
      [{ check: 1 }],
      [failed.message],
      [known.filed],
    ])
  }
})

test('the apex still accepts native shell reports without requiring a user agent', async () => {
  let counts: object[] = [], filed: string[] = []
  let handle = (req: Request, at: 'platform' | 'app' = 'platform') =>
    door({
      ...reportAudience(req, at, senders, (count) => counts.push({ ...count })),
      file: (b) => filed.push(b.request),
    })(req)
  let page = { ...report, type: 'shell', page: 'https://example.test/app/' }
  let shell = { ...page, tags: { variant: 'checks' } }
  let native = 'Yak/1 CFNetwork/3860 Darwin/25.0.0'
  await handle(post(page))
  await handle(post(shell, 'curl/8.5.0'))
  await handle(post(shell, native, { verifiedBotCategory: 'Monitoring' }))
  await handle(post(shell), 'app')
  await handle(post(shell))
  await handle(post(shell, native))
  equal(counts, [{ bot: 1 }, { bot: 1 }, { verified: 1 }, { bot: 1 }])
  equal(filed, ['shell /app/', 'shell /app/'])
})

test("an app's own worker reporting through env.APP is filed, whatever its user agent", async () => {
  let counts: object[] = [], filed: string[] = []
  let worker = post(report)
  worker.headers.set(GRANT, 'sealed')
  await door({
    ...reportAudience(
      worker,
      'app',
      senders,
      (count) => counts.push({ ...count }),
    ),
    file: (b) => filed.push(b.message),
  })(worker)
  equal([counts, filed], [[], [report.message]])
})
