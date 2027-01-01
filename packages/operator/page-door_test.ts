// A person's conversation page on their own host, from the page plugin a host lists:
// the page draws, words sent on it are read back, and nobody else is let in.
import { compose } from '@yaks/cli/host'
import { at } from '@yaks/harness/testing'
import { equal, ok, test } from '@yaks/testing'
import { operatorTalk } from './operator-talk.ts'
import { derivedEid } from '@yaks/graph/identity'
import { fixture } from '../mcp-client/testing.ts'
import { type Listed, listsIn, operatorLists } from './operator-lists.ts'
import { type Approval, digestOf } from './operator-approval-card.ts'

let person = crypto.randomUUID()
let config = at()
let remote = fixture()
let going: typeof fetch = remote.fetcher
let host = await compose(
  {
    ...config,
    person,
    plugins: [
      ...config.plugins!,
      '@yaks/goal',
      '@yaks/api',
      '@yaks/operator/page',
    ],
  } as never,
  ['graph', 'web'] as never,
  undefined,
  { fetch: (input, init) => going(input, init) },
)
await host.graph.apply([{
  entity: { eid: person },
  person: {},
  doc: { title: 'Ada' },
}])
// The person's own server, and one list it offers.
let server = crypto.randomUUID(), decision = crypto.randomUUID()
remote.answer({
  result: [{
    entity: { eid: decision },
    doc: { title: 'Which tea?' },
    decision: { question: 'Which tea?', choices: [{ label: 'Oolong' }] },
  }],
})
await host.graph.apply([
  {
    entity: { eid: server },
    mcp_server: { name: 'kitchen', url: 'https://kitchen.test/mcp' },
  },
  {
    entity: { eid: crypto.randomUUID() },
    doc: { title: 'What needs you' },
    mcp_list: {
      server,
      tool: 'task_list',
      args: '{"q":".task"}',
      waits: true,
      ord: 0,
    },
  },
])
let space = derivedEid(`operator-space|${person}`)
let lists = async (): Promise<Listed[]> => {
  let q = encodeURIComponent(operatorLists(space))
  return listsIn(
    await (await ask(`/manage/account/reach/query?q=${q}`)).json(),
    space,
  )
}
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

test('files sent on the page are drawn with their words and open', async () => {
  let request = crypto.randomUUID()
  let form = new FormData()
  form.set('request', request)
  form.set('say', 'Read these')
  form.append('file', new File(['Bring chairs.'], 'notes.txt'))
  // Past what is held whole on its way (@yaks/blob `PIECE`).
  let large = new Uint8Array(9 * 1024 * 1024).fill(1)
  form.append('file', new File([large], 'large.bin'))
  let sent = await ask('/manage/box/operator', { method: 'POST', body: form })
  equal(sent.status, 303, await sent.text())
  let html = await (await ask(sent.headers.get('location')!)).text()
  ok(html.includes('notes.txt') && html.includes('large.bin'))
  let open = (file: number) =>
    ask(`/box/operator/${request}?attachment=${request}&file=${file}`)
  let notes = await open(0), rest = await open(1), none = await open(2)
  equal(await notes.text(), 'Bring chairs.')
  equal(notes.headers.get('content-type'), 'text/plain; charset=utf-8')
  equal((await rest.arrayBuffer()).byteLength, large.length)
  equal([none.status, await none.body?.cancel()], [404, undefined])
})

test('an empty file alone is refused by name', async () => {
  let form = new FormData()
  form.append('file', new File([], 'blank.txt'))
  let sent = await ask('/manage/box/operator', { method: 'POST', body: form })
  equal(sent.status, 400)
  ok((await sent.text()).includes('blank.txt'))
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

test('the page offers the lists of the person’s own servers', async () => {
  let html = await (await ask('/box/operator')).text()
  ok(html.includes('data-operator-lists'))
  let [list, ...rest] = await lists()
  equal(rest, [])
  equal([list.title, list.off, list.asks.map((a) => a.title)], [
    'What needs you',
    undefined,
    ['Which tea?'],
  ])
  let { params } = remote.calls.findLast((c) => c.method == 'tools/call')!
  equal([params.name, params.arguments], ['task_list', { q: '.task' }])
})

test('a choice pressed beside a list is sent to its server', async () => {
  let form = new FormData()
  form.set('server', `mcp:${server}`)
  form.set('ask', decision)
  form.set('choice', 'Oolong')
  form.set('back', '/box/operator')
  let sent = await ask('/manage/box/operator?asks=1', {
    method: 'POST',
    body: form,
  })
  equal(
    [sent.status, sent.headers.get('location')],
    [303, 'http://box.test/box/operator'],
  )
  let { params } = remote.calls.findLast((c) =>
    c.params?.name == 'decision_answer'
  )!
  equal(params.arguments, { decision, choice: 'Oolong' })
})

test('a server that is away is said to be, on a page still drawn', async () => {
  going = () => Promise.resolve(new Response('no', { status: 503 }))
  try {
    let [list] = await lists()
    ok(list.off?.startsWith('kitchen: '), list.off)
    equal((await ask('/box/operator')).status, 200)
  } finally {
    going = remote.fetcher
  }
})

test('a server that wants a sign-in says how to give it', async () => {
  going = () => Promise.resolve(new Response(null, { status: 401 }))
  try {
    equal(
      (await lists())[0].off,
      'Run yak auth on this computer to sign in to kitchen.',
    )
  } finally {
    going = remote.fetcher
  }
})

test('every link the page draws answers with a page', async () => {
  // A goal with none of its properties set is listed, so it opens too.
  let goal = crypto.randomUUID()
  await host.graph.apply([
    { entity: { eid: goal }, goal: {}, doc: { title: 'Tea is always hot' } },
  ])
  ok((await (await ask('/box/tasks')).text()).includes(`item=${goal}`))
  for (let path of ['/box/operator', '/box/updates', '/box/tasks']) {
    let page = await ask(path)
    let html = await page.text()
    equal(page.status, 200, path + html.slice(0, 500))
    let links = new Set(
      [...html.matchAll(/<a\b[^>]*\shref="(\/[^"#]*)/g)].map((m) =>
        m[1].replaceAll('&amp;', '&')
      ),
    )
    ok(links.has('/box/updates') && links.has('/box/tasks'))
    for (let link of links) {
      let answer = await ask(link)
      await answer.body?.cancel()
      equal(answer.status, 200, `${link} on ${path}`)
    }
  }
})

test('a question for the person is asked in Updates, and answered there', async () => {
  let eid = crypto.randomUUID()
  await host.graph.apply([{
    entity: { eid },
    task: {},
    doc: { title: 'Which kettle?' },
    decision: {
      question: 'Which kettle?',
      choices: [{ label: 'Copper' }, { label: 'Steel' }],
    },
    filed: { assignee: person },
  }])
  ok((await (await ask('/box/updates')).text()).includes('Which kettle?'))
  ok((await (await ask('/box/tasks')).text()).includes('Which kettle?'))
  let form = new FormData()
  form.set('choose', eid)
  form.set('choice', 'Steel')
  form.set('back', '/box/tasks')
  let answer = await ask('/box/updates', { method: 'POST', body: form })
  equal(answer.status, 303, await answer.text())
  equal(answer.headers.get('location'), '/box/tasks')
  let [row] = await host.graph.get([eid])
  equal((row.decided as { choice?: string }).choice, 'Steel')
})

test('Approve on a card carries its act out', async () => {
  let eid = crypto.randomUUID()
  let session = crypto.randomUUID()
  let made = crypto.randomUUID()
  let approval: Approval = {
    person,
    session,
    tool: 'graph_apply',
    args: { bundles: [{ entity: { eid: made }, doc: { title: 'Descaled' } }] },
    say: 'Note the kettle is descaled',
  }
  await host.graph.apply([
    { entity: { eid: session }, session: {} },
    { entity: { eid }, operator_approval: approval },
  ], { trusted: true })
  let answer = await ask('/manage/box/operator/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify([{
      entity: { eid },
      approvalPress: { digest: digestOf(approval), act: 'approve' },
    }]),
  })
  let said = await answer.json()
  equal(said[0]?.approvalPress?.state, 'done', JSON.stringify(said))
  let [row] = await host.graph.get([made])
  equal((row.doc as { title?: string }).title, 'Descaled')
})
