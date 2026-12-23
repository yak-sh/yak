import { equal, test } from '@yaks/testing'
import { door } from '@yaks/tracker/report'
import { reportAudience } from './report-audience.ts'
import { CHECK } from './bots.ts'
import { GRANT } from './routes.ts'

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
      ...reportAudience(req, 'app', (count) => counts.push({ ...count })),
      file: (b, index) => filed.push([b.message, index]),
      serving: () => ++reads,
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

  // What a page our own check opened says broke is filed, though Cloudflare
  // verifies the browser as a bot; a crawler's render beside it counts apart.
  let checked = {
    message: 'TypeError: e is not a function',
    page: `https://example.test/?utm_source=${CHECK}`,
  }
  let crawled = post(
    [report, checked],
    chrome.replace('Chrome/', 'HeadlessChrome/'),
    { verifiedBotCategory: 'Search Engine Crawler' },
  )
  equal((await handle(crawled)).status, 204)
  equal(counts.at(-1), { verified: 1 })
  equal([filed, reads, checks], [[[checked.message, 1]], 1, 1])
  equal((await handle(post({}, chrome))).status, 204)
  equal(checks, 2)
})

test('the apex still accepts native shell reports without requiring a user agent', async () => {
  let counts: object[] = [], filed: string[] = []
  let handle = (req: Request, at: 'platform' | 'app' = 'platform') =>
    door({
      ...reportAudience(req, at, (count) => counts.push({ ...count })),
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
    ...reportAudience(worker, 'app', (count) => counts.push({ ...count })),
    file: (b) => filed.push(b.message),
  })(worker)
  equal([counts, filed], [[], [report.message]])
})
