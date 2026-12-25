// A first release seeds the live rows even when its draft's preview already
// wrote the same seed on its branch: main holds only a bare spine of an
// entity a branch made, which is nobody's row (app-declarations.ts `unseeded`).
import { cleanup, equal, ok, test } from '@yaks/testing'
import { client, connector, fresh, seed } from './probe.ts'

let k = await fresh()
cleanup(() => k.stop())
let space = `sow${crypto.randomUUID().slice(0, 8)}`
let owner = await seed(k, [{ slug: space, apps: ['decks'] }])
let agent = connector(k, owner.cookie)
let host = `${space}.${k.host}`

let app = 'decks', eid = crypto.randomUUID(), word = 'deck'
test('a first deploy after a preview seeds a fixed-eid seed row into the live rows', async () => {
  await agent.tool('app_files', {
    space,
    app,
    files: [
      { path: 'index.html', content: '<html><body>Decks</body></html>' },
      {
        path: 'vocab.json',
        content: JSON.stringify({
          $defs: { [word]: { properties: { text: { type: 'string' } } } },
        }),
      },
      {
        path: 'seed.json',
        content: JSON.stringify([{
          entity: { eid },
          [word]: { text: 'sown' },
        }]),
      },
    ],
  })
  let link = new URL(String(
    (await agent.answer('app_preview', {
      space,
      app,
      screenshot: false,
    })).value!.url,
  ))
  let texts = (rows: Record<string, unknown>[]) =>
    rows.map((r) => (r[word] as { text: string }).text)
  let shown = await k.at(link.host, `${link.pathname}api/query?q=.${word}`, {
    headers: { cookie: owner.cookie },
  })
  equal(texts(await shown.json()), ['sown'])
  let said = await agent.tool('app_deploy', { space, app })
  ok(said.includes('seeded 1 entity'), said)
  equal(texts(await client(k, host, app, owner.cookie).get(`.${word}`)), [
    'sown',
  ])
})

// A store seeded before takes a draft's seed on the preview's branch as the
// next release would: new fixed-eid rows, and changes to rows nobody touched.
test('a later draft’s new and changed seed rows reach its preview', async () => {
  let added = crypto.randomUUID(), form = crypto.randomUUID()
  let link: URL
  let get = (path: string) =>
    k.at(link.host, `${link.pathname}api/${path}`, {
      headers: { cookie: owner.cookie },
    })
  let draft = async (rows: [string, string][]) => {
    await agent.tool('app_files', {
      space,
      app,
      files: [{
        path: 'seed.json',
        content: JSON.stringify([
          ...rows.map(([eid, text]) => ({ entity: { eid }, [word]: { text } })),
          { entity: { eid: form }, form: {}, doc: { title: 'Contact' } },
        ]),
      }],
    })
    link = new URL(String(
      (await agent.answer('app_preview', { space, app, screenshot: false }))
        .value!.url,
    ))
    let shown = await get(`query?q=.${word}`)
    return Object.fromEntries(
      (await shown.json() as Record<string, unknown>[]).map((r) => [
        (r.entity as { eid: string }).eid,
        (r[word] as { text: string }).text,
      ]),
    )
  }
  equal(await draft([[eid, 'changed'], [added, 'new']]), {
    [eid]: 'changed',
    [added]: 'new',
  })
  equal((await get(`form/${form}`)).status, 200)
  equal(await draft([[eid, 'resown'], [added, 'newer']]), {
    [eid]: 'resown',
    [added]: 'newer',
  })
  equal(await draft([[eid, 'sown'], [added, 'newer']]), {
    [eid]: 'sown',
    [added]: 'newer',
  })
  equal((await client(k, host, app, owner.cookie).get(`.${word}`)).length, 1)
})
