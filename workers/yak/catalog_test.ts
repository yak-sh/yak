import { keepIcon, siteIcon } from '@yaks/connections/integration-icons'
import { integrationLogo } from '@yaks/platform/routes'
import { seeds } from '@yaks/connections'
// A catalog card's logo door answers only an SVG document: the broker's, kept
// once fetched, from whichever of its addresses answers one, else the
// service's initial, reported.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { within } from '@yaks/workerd/defects'
import { signedPlatform as platform } from './testing.ts'
import { logoDoor } from '@yaks/connections/connection-catalog'

let SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>'
let PAGE = '<!doctype html><html><body><svg></svg></body></html>'
let OWN = 'https://app.nango.dev/images/template-logos/hub.svg'
let MIRROR =
  'https://raw.githubusercontent.com/NangoHQ/nango/master/packages/webapp/public/images/template-logos/hub.svg'

// A door over a kept list naming `hub`, whose addresses answer as `answers`
// says (a page where it says nothing), and what it asked and reported.
let door = async (
  answers: Record<string, string> = {},
  at: number | null = Date.now(),
) => {
  let reports: Bundle[] = [], asked: string[] = []
  let retained: Promise<void>[] = []
  let { env } = platform({
    ERRORS: {
      send: (rows) => (
        reports.push(...rows.filter((r) => r.error)), Promise.resolve()
      ),
    },
  })
  if (at != null) {
    await env.BLOBS.put(
      'platform/catalog/nango.json',
      JSON.stringify({
        at,
        closed: [],
        listings: [{
          name: 'hub',
          title: 'HubSpot',
          logo: OWN,
          categories: [],
          hosts: ['api.hub.example'],
          connects: 'signin',
        }],
      }),
    )
  }
  let fetcher = ((at: string) => {
    asked.push(at)
    return Promise.resolve(
      new Response(answers[at] ?? PAGE, {
        headers: {
          'content-type': answers[at] ? 'image/svg+xml' : 'text/html',
        },
      }),
    )
  }) as typeof fetch
  let get = (name = 'hub') =>
    within(
      env,
      {},
      async () => {
        let res = (await logoDoor(env, `/connections/logo/${name}`, fetcher))!
        return {
          status: res.status,
          body: await res.text(),
          cache: res.headers.get('cache-control'),
        }
      },
      undefined,
      { retain: (work) => retained.push(work) },
    )
  return { get, asked, reports, retained }
}

let WEEK = 'public, max-age=604800'

test('a logo is served as its address answers it, and kept', async () => {
  let d = await door({ [OWN]: SVG })
  equal(await d.get(), { status: 200, body: SVG, cache: WEEK })
  equal(await d.get(), { status: 200, body: SVG, cache: WEEK })
  equal(d.asked, [OWN])
})

test('a logo still reads an expired catalog without asking its broker', async () => {
  let d = await door({ [OWN]: SVG }, 0)
  equal(await d.get(), { status: 200, body: SVG, cache: WEEK })
  await Promise.all(d.retained)
  // There is no broker vault in this fixture, so asking it reports a failure.
  equal(d.reports, [])
})

test("a logo too big for an integration's row is still served", async () => {
  let big = SVG.replace('<path', `<desc>${'x'.repeat(300_000)}</desc><path`)
  let d = await door({ [OWN]: big })
  equal((await d.get()).body.length, big.length)
})

test('a page answered for a logo is never relayed; its mirror stands in', async () => {
  let d = await door({ [MIRROR]: SVG })
  equal(await d.get(), { status: 200, body: SVG, cache: WEEK })
  equal(d.asked, [OWN, MIRROR])
  equal(d.reports.length, 0)
})

test('a mirror that links to another logo is followed to it', async () => {
  let via = MIRROR.replace('hub.svg', 'hub-scim.svg')
  let shared = MIRROR.replace('hub.svg', 'hubspot.svg')
  let d = await door({
    [MIRROR]: 'hub-scim.svg\n',
    [via]: 'hubspot.svg',
    [shared]: SVG,
  })
  equal(await d.get(), { status: 200, body: SVG, cache: WEEK })
  equal(d.asked, [OWN, MIRROR, via, shared])
})

test('a service no address answers for wears its initial, reported', async () => {
  let d = await door()
  let { status, body, cache } = await d.get()
  equal([status, cache], [200, 'public, max-age=3600'])
  equal([body.startsWith('<svg'), body.includes('>H</text>')], [true, true])
  equal(d.reports.length > 0, true)
  // Not kept: asked again the next time.
  await d.get()
  equal(d.asked, [OWN, MIRROR, OWN, MIRROR])
})

test('a name the list does not hold wears an initial without a broker request', async () => {
  let d = await door({ [OWN]: SVG })
  let { status, body, cache } = await d.get('nope')
  equal([status, cache, body.includes('>N</text>')], [
    200,
    'public, max-age=3600',
    true,
  ])
  equal(d.asked, [])
})

test('Slack and the public examples have artwork without a broker catalog', async () => {
  let slack = 'https://app.nango.dev/images/template-logos/slack.svg'
  let notion = 'https://app.nango.dev/images/template-logos/notion.svg'
  let d = await door({ [slack]: SVG, [notion]: SVG }, null)
  equal(await d.get('slack'), { status: 200, body: SVG, cache: WEEK })
  equal(await d.get('notion'), { status: 200, body: SVG, cache: WEEK })
  equal(d.asked, [slack, notion])
})

test('a bundled logo is served directly without a broker catalog', async () => {
  let d = await door({}, null)
  let discord = seeds().find((i) => i.name == 'discord')!
  equal(await d.get('discord'), {
    status: 200,
    body: discord.logo!,
    cache: WEEK,
  })
  equal(d.asked, [])
})

test('a missing stored logo wears a fallback until its artwork is available', async () => {
  let { env } = platform({})
  let path = `/connections/logo/file/${'a'.repeat(64)}`
  let res = (await logoDoor(env, path))!
  equal([res.status, res.headers.get('content-type')], [200, 'image/svg+xml'])
  equal(res.headers.get('cache-control'), 'public, max-age=3600')
  equal((await res.text()).startsWith('<svg'), true)
})

test("a built integration's logo is served from its row's address", async () => {
  let gmail = 'https://app.nango.dev/images/template-logos/google-mail.svg'
  let d = await door({ [gmail]: SVG })
  equal(await d.get('gmail'), { status: 200, body: SVG, cache: WEEK })
  equal(d.asked, [gmail])
})

test('a custom integration uses its largest working site icon from the blob store', async () => {
  let { env } = platform({})
  let requests: string[] = []
  let fetcher: typeof fetch = (input) => {
    let url = new URL(String(input))
    requests.push(url.pathname)
    return Promise.resolve(
      url.pathname == '/'
        ? new Response(`
          <template><link rel="apple-touch-icon" href="/made-later.png"></template>
          <link rel="icon" sizes="16x16" href="/small.ico">
          <link rel="icon" sizes="192x192" href="/large.svg">
          <link rel="apple-touch-icon" href="/touch.png">
        `)
        : new Response(url.pathname == '/large.svg' ? SVG : PAGE),
    )
  }
  let bytes = await siteIcon('https://service.example.com/', fetcher)
  let image = await keepIcon(env.BLOBS, bytes!)
  let url = integrationLogo({ name: 'mine', image })!
  let path = new URL(url).pathname
  let answer = (await logoDoor(env, path, fetcher))!
  equal(await answer.text(), SVG)
  equal(answer.headers.get('content-type'), 'image/svg+xml')
  equal(answer.headers.get('x-content-type-options'), 'nosniff')
  equal(requests, ['/', '/touch.png', '/large.svg'])
})
