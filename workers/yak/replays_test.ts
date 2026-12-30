// yaks.app's pages recorded for replay, through the kernel: a page names the
// gate and what it never records, its recorder's post is kept only from a page
// of ours in a person's browser, and the admin's Replays pages list, play and
// draw what was kept.
import { gunzip, keyOf } from '@yaks/replay'
import { r2RawObjects } from '@yaks/platform/bucket'
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { kernel } from './probe.ts'

let BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'

let gzipped = async (value: unknown) =>
  new Uint8Array(
    await new Response(
      new Blob([JSON.stringify(value)]).stream()
        .pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer(),
  )

test('a page is recorded only as it says, and the admin plays and maps it', async () => {
  let k = await kernel()
  let home = await k.at(k.host, '/', { headers: { 'user-agent': BROWSER } })
  let { document } = parseHTML(await home.text())
  let gate = JSON.parse(
    document.querySelector('script[data-yak-replay]')!.getAttribute(
      'data-yak-replay',
    )!,
  )
  ok(gate.skip.includes('/login'))
  equal(gate.block, '[data-conversation]')
  ok(document.querySelector('[data-site-home]')?.matches(gate.show))

  let session = crypto.randomUUID(), view = crypto.randomUUID()
  let at = Date.now()
  let post = async (
    headers: Record<string, string>,
    path = '/pricing',
    href =
      'https://example.test/pricing?token=synthetic-replay-marker#code=synthetic-replay-marker',
  ) =>
    (await k.at(k.host, new URL(gate.to).pathname, {
      method: 'POST',
      body: await gzipped({
        session,
        view,
        seq: 0,
        path,
        at,
        width: 1280,
        height: 800,
        page: 2400,
        depth: 0.5,
        clicks: [{ n: 0, x: 640, y: 300 }],
        events: [
          {
            type: 4,
            timestamp: at,
            data: {
              href,
              width: 1280,
              height: 800,
            },
          },
          {
            type: 2,
            timestamp: at + 1,
            data: {
              node: {
                attributes: {
                  href: '/login/link?t=synthetic-replay-marker',
                },
              },
            },
          },
        ],
      }),
      headers: { 'content-type': 'application/gzip', ...headers },
    })).status
  equal(
    await post({ 'user-agent': BROWSER, 'sec-fetch-site': 'cross-site' }),
    204,
  )
  equal(
    await post({
      'user-agent': 'Googlebot/2.1',
      'sec-fetch-site': 'same-origin',
    }),
    204,
  )
  let read = (path: string) =>
    k.at(k.host, path, { headers: { cookie: k.owner.cookie } })
  let events = `/admin/replays/events?session=${session}`
  let same = { 'user-agent': BROWSER, 'sec-fetch-site': 'same-origin' }
  equal(await post(same, '/login/link'), 400)
  equal(await post(same, '/space/example/confirm/erase/example'), 400)
  equal(
    await post(
      same,
      '/',
      'https://yaks.app/login/link?t=synthetic-replay-marker',
    ),
    400,
  )
  let blobs = r2RawObjects(k.env.BLOBS)
  let key = keyOf({ session, view, seq: 0 })
  equal(await blobs.read(key), null)
  equal(await (await read(events)).json(), [])
  equal(
    await post({
      ...same,
      cookie: 'yak_came=utm_source=x&utm_campaign=games&utm_content=build&at=5',
    }),
    204,
  )

  let bytes = await blobs.read(key)
  ok(bytes)
  let body = await gunzip(new Uint8Array(bytes!))
  ok(body)
  ok(!new TextDecoder().decode(body!).includes('synthetic-replay-marker'))

  let list = await (await read('/admin/replays')).text()
  ok(list.includes(`/admin/replays/${session}`))
  let ad = '/admin/replays?campaign=x%2F%2Fgames&content='
  ok((await (await read(ad + 'build')).text()).includes(session))
  ok(!(await (await read(ad + 'play')).text()).includes(session))
  let played = parseHTML(await (await read(`/admin/replays/${session}`)).text())
  equal(
    played.document.querySelector('[data-replay-player]')?.getAttribute(
      'data-replay-events',
    ),
    events,
  )
  ok(played.document.querySelector('script[src*="_replay-view"]'))
  let stored = await (await read(events)).json()
  equal(stored.length, 2)
  equal(stored[0].data.href, 'https://example.test/pricing')
  ok(!JSON.stringify(stored).includes('synthetic-replay-marker'))
  let mapped = parseHTML(
    await (await read('/admin/replays/heatmap?path=%2Fpricing&on=desktop'))
      .text(),
  )
  let heat = mapped.document.querySelector('[data-replay-heat]')!
  ok(
    JSON.parse(heat.getAttribute('data-replay-spots')!).some((
      s: { x: number; y: number },
    ) => s.x == 640 && s.y == 300),
  )
  let stranger = await k.at(k.host, '/admin/replays', {
    headers: { 'user-agent': BROWSER },
  })
  await stranger.body?.cancel()
  equal(stranger.status, 302)
})
