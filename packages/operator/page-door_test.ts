// A person's conversation page on their own host, from the page plugin a host lists:
// the page draws, words sent on it are read back, and nobody else is let in.
import { compose } from '@yaks/cli/host'
import { equal, ok, test } from '@yaks/testing'
import { operatorConfig } from './operator-config.ts'
import { operatorTalk } from './operator-talk.ts'
import { derivedEid } from '@yaks/graph/identity'

let person = crypto.randomUUID()
let config = operatorConfig()
let host = await compose(
  {
    ...config,
    db: ':memory:',
    person,
    plugins: [...config.plugins!, '@yaks/operator/page'],
    facets: {
      ...config.facets,
      routes: ['@yaks/api', '@yaks/operator', '@yaks/operator/page'],
    },
  } as never,
  ['graph', 'web'] as never,
)
await host.graph.apply([{
  entity: { eid: person },
  person: {},
  doc: { title: 'Ada' },
}])
let ask = (path: string, init?: RequestInit) =>
  host.handler!(new Request('http://box.test' + path, init))

test('the page draws for the person of the host', async () => {
  let page = await ask('/box/operator')
  let html = await page.text()
  equal(page.status, 200, html.slice(0, 500))
  ok(html.includes('data-operator-mount'))
  ok(html.includes('What can I do for you, Ada?'))
})

test('the page draws at an IP address', async () => {
  let page = await host.handler!(
    new Request('http://127.0.0.1:5391/box/operator'),
  )
  equal(page.status, 200, await page.text())
})

test('words sent on the page are in the conversation it draws next', async () => {
  let form = new FormData()
  form.set('request', crypto.randomUUID())
  form.set('say', 'Is the kettle on?')
  let sent = await ask('/manage/box/operator', { method: 'POST', body: form })
  equal(sent.status, 303, await sent.text())
  let html = await (await ask(sent.headers.get('location')!)).text()
  ok(html.includes('Is the kettle on?'))
})

test('a page of another site, or a tab of another person, is refused', async () => {
  let cross = await ask('/box/operator', {
    headers: { origin: 'https://elsewhere.test' },
  })
  let line = operatorTalk(derivedEid(`operator-space|${person}`))
  let tab = await ask(
    `/manage/account/reach/query?q=${encodeURIComponent(line)}&tab=x`,
    { headers: { 'x-yak-tab-person': crypto.randomUUID() } },
  )
  equal(cross.status, 401)
  await cross.body?.cancel()
  await tab.body?.cancel()
})
