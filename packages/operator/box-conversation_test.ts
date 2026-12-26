// One conversation on a person's own host: words sent on its page are answered
// by the host's own harness, which calls a tool, starts a helper and sets a
// schedule, and the page draws what came of them.
import { compose } from '@yaks/cli/host'
import type { Comp } from '@yaks/graph'
import { edgeEid } from '@yaks/edge'
import { at } from '@yaks/harness/testing'
import type { Item, Model } from '@yaks/model'
import { HARNESS } from '@yaks/session/default'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { boxSpace } from './box-conversation.ts'
import { operatorTalk } from './operator-talk.ts'

let person = crypto.randomUUID()
let project = crypto.randomUUID()
let persona = crypto.randomUUID()
let instructions: string[] = []
// The files the model was shown, by kind and name.
let shown: Item[] = []

let call = (name: string, args: unknown): Item => ({
  kind: 'call',
  id: name,
  name,
  args: JSON.stringify(args),
})
// Answers the helper's brief at once; the person, once it has used each tool.
let model: Model = (req) => {
  let text = req.items.map((i) => 'text' in i ? i.text : '').join('\n')
  let ran = req.items.some((i) => i.kind == 'result')
  instructions.push(req.instructions ?? '')
  shown.push(...req.items.filter((i) => i.kind == 'document'))
  let items: Item[] = text.includes('Count the cups')
    ? [{ kind: 'assistant', text: 'Four cups.' }]
    : ran
    ? [{ kind: 'assistant', text: 'The kettle is on.' }]
    : [
      call('graph_query', { q: '.project' }),
      call('fork', { prompt: 'Count the cups' }),
      call('wake_new', { at: '2090-01-01T00:00:00Z', note: 'Descale it' }),
    ]
  return Promise.resolve({ id: crypto.randomUUID(), model: req.model, items })
}

model.reads = { 'application/pdf': 1024 }

let provider = identityEid('provider', ['openai'])
let served = identityEid('model', ['gpt-6-astra'])
// The page's socket, as a browser that opened it would hold it.
let frames: string[] = []
let hears: Record<string, (event: { data: string }) => void> = {}
let socket = {
  readyState: 1,
  send: (text: string) => void frames.push(text),
  close: () => {},
  addEventListener: (name: string, fn: typeof hears[string]) =>
    void (hears[name] = fn),
}
let upgrade = () => ({ socket, response: new Response(null) })
let config = at()
let host = await compose({
  ...config,
  person,
  plugins: [
    ...config.plugins!.map((use) =>
      use == '@yaks/harness'
        ? { use, with: { providers: { openai: model } } }
        : use
    ),
    '@yaks/wake',
    '@yaks/api',
    { use: '@yaks/operator/page', with: { persona, upgrade } },
  ],
} as never, ['graph', 'effects', 'web'] as never)
let { graph } = host
await graph.apply([
  { entity: { eid: provider }, provider: { name: 'openai' } },
  { entity: { eid: served }, model: { name: 'gpt-6-astra' } },
  {
    entity: { eid: edgeEid(provider, 'serves', served) },
    edge: { from: provider, to: served },
    serves: { name: 'gpt-6-astra' },
  },
  { entity: { eid: HARNESS }, using: { provider, model: served } },
  { entity: { eid: person }, person: {}, doc: { title: 'Ada' } },
  { entity: { eid: project }, project: {}, doc: { title: 'Kitchen' } },
  {
    entity: { eid: persona },
    persona: { home: project },
    doc: { title: 'Cook', body: 'You keep the kitchen.' },
  },
], { trusted: true })
// A helper's workspace is recorded and never made.
host.sandboxes!.request = async (id) => {
  await graph.apply([{ entity: { eid: id }, workspace: {} }], { trusted: true })
  return id
}
void host.duties()

let ask = (path: string, init?: RequestInit) =>
  host.handler!(new Request('http://box.test' + path, init))
await ask('/manage/box/operator/ws', { headers: { upgrade: 'websocket' } })
hears.message({
  data: JSON.stringify({
    id: 'talk',
    subscribe: operatorTalk(boxSpace(person)),
  }),
})
let form = new FormData()
form.set('request', crypto.randomUUID())
form.set('say', 'Is the kettle on?')
let pdf = '%PDF-1.4 kettle'
form.append('file', new File([pdf], 'manual.pdf'))
let sent = await ask('/manage/box/operator', { method: 'POST', body: form })
await sent.body?.cancel()

let bodies = async () =>
  (await graph.read('.entry&.output&?content&*')).map((b) =>
    String((b.content as Comp | undefined)?.body)
  )
let said: string[] = []
let until = Date.now() + 8_000
while (
  Date.now() < until &&
  !['The kettle is on.', 'Four cups.'].every((s) => said.includes(s))
) {
  await new Promise((r) => setTimeout(r, 10))
  said = await bodies()
}
let [session] = await graph.read(
  line`.works_for.person=${person}&.main_conversation&*`,
)
let html = await (await ask(sent.headers.get('location')!)).text()

test('words sent on the page are answered in the person’s one session', () => {
  let s = session.session as Comp
  equal([s.persona, s.operator], [persona, true])
  equal((session.filed as Comp).project, project)
  ok(instructions[0].includes('You keep the kitchen.'))
  ok(html.includes('Is the kettle on?'))
  ok(html.includes('The kettle is on.'), html.slice(-3000))
})

test('a file sent with the words is shown to the session’s model', () => {
  let [file] = shown as { bytes: Uint8Array; filename: string }[]
  equal([file?.filename, new TextDecoder().decode(file?.bytes)], [
    'manual.pdf',
    pdf,
  ])
})

test('it called a tool, started a helper and set a schedule', async () => {
  let results = await graph.read(
    line`.entry.session=${session.entity.eid}&.result&*`,
  )
  equal(results.filter((b) => b.exception || b.refusal), [])
  let helpers = await graph.read(line`.spawned.parent=${session.entity.eid}`)
  let wakes = await graph.read('.wake.note="Descale it"&*')
  equal([helpers.length, wakes.length], [1, 1])
  equal((wakes[0].wake as Comp).target, session.entity.eid)
  ok(said.includes('Four cups.'))
})

test('a page watching hears the steps as they land', () => {
  ok(frames.some((f) => f.includes('The kettle is on.')), frames.join('\n'))
})
