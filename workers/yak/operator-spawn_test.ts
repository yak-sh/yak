import { askOperator } from '@yaks/operator/testing-conversations'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { type Item, type Model, ModelError, type Request } from '@yaks/model'
import { parseHTML } from 'linkedom'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { hostedOperatorMemory } from './testing.ts'
import { drain } from '@yaks/operator/operator-drain'
import { operating } from './operator-lent.ts'
import { conversationOf, frameOf } from '@yaks/operator/operator-host'
import { drawLines } from '@yaks/operator/operator-draw'
import { toolEid } from '@yaks/tools/result'
import { spawnChild, transcript } from '@yaks/session'
import { agents } from './config.ts'

let operatorMemory = await hostedOperatorMemory()

// The Operator runs on Sol and starts a helper in a child session, here on a
// model its spawn names: each ask is priced at its own model's price.
let SOL = agents.operator[0].model
let OTHER = 'other-model'
let price = (name: string) => ({ input: name == OTHER ? 4 : 2, output: 0 })
let asked: Request[] = []
// The child's answer comes back as words given to the session that asked.
let said = (r: Request) =>
  r.items.some((i) => i.kind == 'user' && i.text.endsWith('settled\nFixed.'))
let model: Model = Object.assign(
  (req: Request) => {
    asked.push(req)
    let items: Item[] = req.model == OTHER
      ? [{ kind: 'assistant', text: 'Fixed.' }]
      : said(req)
      ? [{ kind: 'assistant', text: 'The helper fixed the page.' }]
      : req.items.some((i) => i.kind == 'result')
      ? [{ kind: 'assistant', text: 'A helper is on it.' }]
      : [{
        kind: 'call',
        id: crypto.randomUUID(),
        name: 'spawn',
        args: JSON.stringify({ prompt: 'Fix the page', model: OTHER }),
      }]
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items,
      usage: { input_tokens: 1000, output_tokens: 0 },
    })
  },
  {
    info: (name: string) =>
      Promise.resolve({ name, price: price(name), context: 10_000 }),
  },
)

let owner = crypto.randomUUID()
// The platform holds the Operator's OpenAI key, so the Operator is on Sol.
let { env } = platform('operator-spawn', {
  OPENAI_OPERATOR_API_KEY: 'probe',
})
let dir = directoryOf(env.STORE)
let id = await dir.mint(owner, 'claude', 'Claude', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
let space = (await dir.at(id))!
let store = operatorMemory()
let out = await askOperator(
  operating(store, env, { model, name: SOL }),
  { person: owner },
  space,
  {
    say: 'The page is broken; fix it.',
  },
)
await drain(store)
let [child] = await store.g.read(line`.spawned.parent=${out.session}&*`)
let entries = async (session: string) =>
  (await transcript(store.g, session)).flatMap((b) =>
    b.cost ? [(b.cost as { dollars: number }).dollars] : []
  )

test("the Operator's helper works for its space at its own model's price", async () => {
  assertEquals(
    child.operator_session,
    (await store.g.get([out.session]))[0].operator_session,
  )
  let on = (name: string) => asked.filter((r) => r.model == name)
  let [other] = on(OTHER)
  assertEquals(on(OTHER).length, 1)
  // Given where spawn is given, which the helper is not.
  assert(on(SOL)[0].tools.some((t) => t.name == 'spawn'))
  assertEquals(other.tools.some((t) => t.name == 'spawn'), false)
  // The child's answer wakes the session that asked, once.
  assertEquals(on(SOL).filter(said).length, 1)
  assertEquals(said(on(SOL).at(-1)!), true)
  assertEquals(await entries(child.entity.eid), [0.004])
  assertEquals((await entries(out.session)).every((d) => d == 0.002), true)
})

test('a successful report can stay in Activity while a failed helper resumes its parent once', async () => {
  let store = operatorMemory()
  let parentAsks = 0
  let fail = false
  let answering: Model = Object.assign((req: Request) => {
    if (req.model != OTHER) parentAsks++
    if (req.model == OTHER && fail) {
      return Promise.reject(new ModelError('limit', REFUSED))
    }
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant' as const, text: 'Finished.' }],
      usage: { input_tokens: 1000, output_tokens: 0 },
    })
  }, { info: model.info })
  let operator = operating(store, env, { model: answering, name: SOL })
  let { session } = await askOperator(operator, { person: owner }, space, {
    say: 'I have work for a helper.',
  })
  let helper = () =>
    spawnChild(store.g, session, {
      prompt: 'Check the app',
      model: OTHER,
      report: 'record',
    }, operator.children)
  await drain(store)
  let done = await helper()
  await drain(store)
  let [record] = await store.g.read(line`.delivery.child=${done}&*`)
  assertEquals(!!record?.notice, true)
  assertEquals(parentAsks, 1)
  fail = true
  let failed = await helper()
  await drain(store)
  let reports = await store.g.read(line`.delivery.child=${failed}&*`)
  assertEquals(reports.length, 1)
  assertEquals(!!reports[0]?.notice, false)
  assertEquals(parentAsks, 2)
})

test('the helper keeps its own context, not a copy on the parent page', async () => {
  let parent = await conversationOf(
    store,
    '/manage/claude/operator',
    out.session,
    {
      called: space.operator,
    },
  )
  let own = await conversationOf(
    store,
    '/manage/claude/operator',
    child.entity.eid,
    {
      called: space.operator,
    },
  )
  assertStringIncludes(parent.html, `The context ${space.operator} was given`)
  assertEquals(parent.html.includes('The context the helper was given'), false)
  assertEquals(parent.html.includes('Started a helper'), false)
  assertStringIncludes(own.html, 'The context')
})

test('parallel tool calls from a helper survive the socket frame and conversation read', async () => {
  let reading = toolEid('fixture_read_list')
  let exporting = toolEid('fixture_export_pdf')
  let first = crypto.randomUUID()
  let second = crypto.randomUUID()
  let session = child.entity.eid
  await store.g.apply([
    {
      entity: { eid: reading },
      tool: { name: 'fixture_read_list', title: 'Read the list' },
    },
    {
      entity: { eid: exporting },
      tool: { name: 'fixture_export_pdf', title: 'Export the PDF' },
    },
    {
      entity: { eid: first },
      entry: { session },
      call: { to: reading, args: {} },
    },
    {
      entity: { eid: second },
      entry: { session },
      call: { to: exporting, args: {} },
    },
  ], { trusted: true })
  let opens = '/manage/claude/operator'
  let one = await frameOf(store, session, 0, undefined, undefined, opens)
  assertEquals(one?.frame.operator.active?.[session].map((s) => s.id), [
    first,
    second,
  ])
  assertEquals(
    drawLines(one!.frame.operator.lines).filter((l) => l.running).length,
    1,
  )
  let parent = await conversationOf(store, opens, out.session)
  for (
    let words of [
      'Reading the list',
      'Exporting the PDF',
      'Open helper conversation',
    ]
  ) {
    assertStringIncludes(parent.html, words)
  }
  assertEquals(parent.aside?.active?.[session].map((s) => s.id), [
    first,
    second,
  ])
  await store.g.apply([{
    entity: { eid: crypto.randomUUID() },
    entry: { session },
    result: { call: second },
    refusal: { code: 'access' },
    content: { body: 'private diagnostic' },
  }], { trusted: true })
  let settled = await frameOf(
    store,
    session,
    one?.seq,
    undefined,
    undefined,
    opens,
  )
  assertEquals(settled?.frame.operator.active?.[session].map((s) => s.id), [
    first,
  ])
  let wire = JSON.stringify(settled?.frame.operator.lines)
  assertStringIncludes(wire, 'The tool did not have access.')
  assert(!wire.includes('private diagnostic'))
  await store.g.apply([{
    entity: { eid: crypto.randomUUID() },
    entry: { session },
    result: { call: first },
  }], { trusted: true })
})

test('a helper between calls shows it is thinking until it ends', async () => {
  let session = child.entity.eid
  let opens = '/manage/claude/operator'
  let step = async (...rows: object[]) => {
    for (let row of rows) {
      await store.g.apply([{
        entity: { eid: crypto.randomUUID() },
        entry: { session },
        ...row,
      }], { trusted: true })
    }
    let sent = await frameOf(store, session, 0, undefined, undefined, opens)
    let page = await conversationOf(store, opens, out.session)
    let { operator } = sent!.frame
    return {
      live: operator.active?.[session].map((s) => s.label),
      running: drawLines(operator.lines).some((l) => l.running),
      read: page.aside?.active?.[session]?.map((s) => s.label),
    }
  }
  // A turn's request reaches its input, so its reply settles it.
  let input = crypto.randomUUID()
  let replied = (through: string) => [
    { ask: { through } },
    { output: {}, content: { body: 'Fixed.' } },
  ]
  assertEquals(
    await step({
      entity: { eid: input },
      content: { body: 'And the footer' },
      using: {},
    }),
    {
      live: ['Thinking…'],
      running: true,
      read: ['Thinking…'],
    },
  )
  assertEquals(await step(...replied(input)), {
    live: [],
    running: false,
    read: undefined,
  })
  // Stopped from outside, it is not thinking though its turn never ended.
  let later = crypto.randomUUID()
  await step({
    entity: { eid: later },
    content: { body: 'And the header' },
    using: {},
  })
  await store.g.apply([
    { entity: { eid: session }, session: { ended: true } },
  ], { trusted: true })
  let stopped = await frameOf(store, session, 0, undefined, undefined, opens)
  let page = await conversationOf(store, opens, out.session)
  assertEquals(stopped!.frame.operator.active?.[session], [])
  assertEquals(page.aside?.active?.[session], undefined)
  await store.g.apply([
    { entity: { eid: session }, session: { ended: null } },
  ], { trusted: true })
  await step(...replied(later))
})

// A helper's end reaches the conversation as one of the Operator's steps,
// never as words the person said: the one that settled and the one whose
// model was refused, as Opus was in Jeff's space for want of budget.
let REFUSED = 'What is left of claude’s model and voice budget is too little'
let talked = async (refused: boolean) => {
  let store = operatorMemory()
  let refusing: Model = Object.assign(
    (req: Request) =>
      refused && req.model == OTHER
        ? Promise.reject(new ModelError('limit', REFUSED))
        : model(req),
    { info: model.info },
  )
  let { session } = await askOperator(
    operating(store, env, { model: refusing, name: SOL }),
    { person: owner },
    space,
    { say: 'The page is broken; fix it.' },
  )
  await drain(store)
  let { html } = await conversationOf(
    store,
    '/manage/claude/operator',
    session,
  )
  let { document } = parseHTML(`<main>${html}</main>`)
  let all = (s: string) =>
    [...document.querySelectorAll(s)].map((e) => e.textContent?.trim())
  return { all, document }
}

test("a helper's end is the Operator's step in the conversation, never the person's words", async () => {
  for (let refused of [false, true]) {
    let { all, document } = await talked(refused)
    assertEquals(all('.Transcript_Bubble'), ['The page is broken; fix it.'])
    assertEquals(
      all('.More:not(.Transcript_Error > *) > summary').at(-1),
      refused ? 'I couldn’t finish this work' : 'Work finished',
    )
    if (refused) {
      assertEquals(all('.More-no .Transcript_Error > p'), [
        'The Operator stopped before finishing the request.',
      ])
      assertEquals(
        document.querySelector('main')!.innerHTML.includes(REFUSED),
        false,
      )
    }
  }
})

// A helper stepping long after the step that started it, that step older
// than the newest lines its conversation's frame is drawn from: the step
// comes with what answered it, so the conversation is told nothing is
// starting, as Jeff's was under a helper two days done.
test('a helper stepping long after its start tells its conversation nothing is starting', async () => {
  let store = operatorMemory()
  let { session } = await askOperator(
    operating(store, env, { model, name: SOL }),
    { person: owner },
    space,
    { say: 'The page is broken; fix it.' },
  )
  await drain(store)
  let [child] = await store.g.read(line`.spawned.parent=${session}&*`)
  await store.g.apply(Array.from({ length: 70 }, (_, i) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session },
    content: { body: `Note ${i}` },
    notice: {},
  })))
  let { operator } = (await frameOf(store, child.entity.eid))!.frame
  assertEquals(operator.now, '')
  assertEquals(drawLines(operator.lines).filter((l) => l.tone == 'on'), [])
})

// Helpers refused while the Operator prepares its next request are heard in
// that request, as Jeff's three were not: it said it had started them after
// their refusals were in, then that none had run (T-137585).
test('the Operator hears helpers refused while it prepares, and answers once', async () => {
  let store = operatorMemory()
  let parent: string | undefined
  let delivered = new Set<string>()
  let ready = Promise.withResolvers<void>()
  let read = store.g.read
  let apply = store.g.apply
  // Hold the parent's turn context until every helper's refusal is in its
  // transcript. The race still happens when the tool offer is already held.
  store.g.read = async (query, options) => {
    let rows = await read(query, options)
    if (
      parent && typeof query == 'string' &&
      query == `.entity.eid=${parent}&.fields=session.topic`
    ) await ready.promise
    return rows
  }
  store.g.apply = async (bundles, options) => {
    let rows = await apply(bundles, options)
    for (let row of rows) {
      if (
        (row.entry as { session?: string } | undefined)?.session == parent &&
        (row.content as { body?: string } | undefined)?.body?.endsWith(REFUSED)
      ) delivered.add(row.entity.eid)
    }
    if (delivered.size == 3) ready.resolve()
    return rows
  }
  let heard = (r: Request) =>
    r.items.filter((i) => i.kind == 'user' && i.text.endsWith(REFUSED)).length
  let three: Model = Object.assign(
    (req: Request) => {
      if (req.model == OTHER) {
        return Promise.reject(new ModelError('limit', REFUSED))
      }
      parent = req.conversation
      let items: Item[] = req.items.some((i) => i.kind == 'result')
        ? [{ kind: 'assistant', text: `${heard(req)} of 3 were refused.` }]
        : [1, 2, 3].map(() => ({
          kind: 'call',
          id: crypto.randomUUID(),
          name: 'spawn',
          args: JSON.stringify({ prompt: 'Fix an app', model: OTHER }),
        }))
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items,
        usage: { input_tokens: 1000, output_tokens: 0 },
      })
    },
    { info: model.info },
  )
  let { session } = await askOperator(
    operating(store, env, { model: three, name: SOL }),
    { person: owner },
    space,
    { say: 'Fix every app with errors.' },
  )
  await drain(store)
  assertEquals(
    (await transcript(store.g, session)).flatMap((b) =>
      b.output ? [(b.content as { body: string }).body] : []
    ),
    ['3 of 3 were refused.'],
  )
})
