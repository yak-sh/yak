import { equal, ok, test } from '@yaks/testing'
import { read } from './feed.ts'
import { gathered, told } from './tools.ts'

let SINCE = Date.UTC(2026, 11, 20)
let U = 'https://a.example/log'
let titles = (body: string) => read(body, U, SINCE).entries.map((e) => e.title)

let RSS =
  `<rss><channel><lastBuildDate>Mon, 28 Dec 2026 00:00:00 GMT</lastBuildDate>
<item><title><![CDATA[New & <b>bold</b>]]></title><link>https://a.example/1?a=1&amp;b=2</link>
<pubDate>Mon, 21 Dec 2026 19:34:45 GMT</pubDate><description>&lt;p&gt;It&amp;#8217;s out&lt;/p&gt;</description></item>
<item><title>Old</title><link>https://a.example/0</link><pubDate>Fri, 18 Dec 2026 00:00:00 GMT</pubDate></item>
</channel></rss>`

test('a feed answers its entries since a time, as plain text', () => {
  equal(read(RSS, U, SINCE), {
    entries: [{
      title: 'New & bold',
      url: 'https://a.example/1?a=1&b=2',
      at: Date.UTC(2026, 11, 21, 19, 34, 45),
      text: 'It’s out',
    }],
    newest: Date.UTC(2026, 11, 21, 19, 34, 45),
  })
})

test('an Atom entry is linked by its alternate link', () => {
  let xml =
    `<feed><updated>2026-12-28T00:00:00Z</updated><entry><title>v2</title>
<link rel="self" href="https://a.example/self"/><link rel="alternate" href="https://a.example/v2"/>
<updated>2026-12-24T03:55:01Z</updated></entry></feed>`
  let { entries, newest } = read(xml, U, SINCE)
  equal(entries.map((e) => e.url), ['https://a.example/v2'])
  equal(newest, Date.UTC(2026, 11, 24, 3, 55, 1))
})

test('a changelog in Markdown is cut at the days it heads', () => {
  equal(
    titles(
      '# Log\n## December 22, 2026 {#x}\nGone on\n**January 15, 2027**. A date in prose.\n' +
        '## December 11, 2026\nOlder',
    ),
    ['December 22, 2026 {#x}'],
  )
  equal(titles('**December 21, 2026**\n## New endpoints'), [
    'December 21, 2026',
  ])
})

test('a changelog page takes its year from the month above the day', () => {
  let page = (month: string) =>
    `<!DOCTYPE html><html><body><h3>${month}</h3><div><div>Dec 21</div><p>One</p></div></body></html>`
  equal(titles(page('December, 2026')), ['Dec 21'])
  equal(titles(page('December, 2024')), [])
})

test('every source is answered, and one that fails is reported', async () => {
  let reported: unknown[] = []
  let bodies: Record<string, Response> = {
    'https://a.example/rss': new Response(RSS),
    'https://b.example/': new Response('<html>nothing dated</html>'),
    'https://c.example/': new Response('no', { status: 404 }),
  }
  let sources = await gathered(Object.keys(bodies), SINCE, {
    fetch: (r) => Promise.resolve(bodies[r.url]),
    report: (_, context) => void reported.push(context?.tags?.feed),
  })
  let said = told(sources, SINCE)
  ok(said.startsWith('Read 1 of 3 sources'))
  ok(said.includes('FAILED: HTTP 404'))
  ok(said.includes('FAILED: no dated entries found'))
  equal(reported.toSorted(), ['https://b.example/', 'https://c.example/'])
})
