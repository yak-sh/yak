// An app's models, asked through its own store (D-40545): a page writes an
// entry asking for a turn and the answer lands beside it, a typed question is
// answered as an entry of its own, a model calls the commands the app marks
// for it and no others, as the person who asked, a visitor asks only an app
// that opens its models, and the space's budget moves by what a call cost
// until the remaining dollars cannot cover a call. Workers AI
// is a fake binding here; the directory and the stores are the platform's own.

import { line as q } from '@yaks/query'
import { assert, assertAlmostEquals, assertEquals } from '@std/assert'
import { begin, connect, need } from '@yaks/connections'
import { install, seeds } from '@yaks/connections/integrations'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import type { Bundle, Comp } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { appStore } from './directory.ts'
import type { Env } from './env.ts'
import { accounted, CALL, countedMedia } from './meter.ts'
import { expired } from './model-spend.ts'
import { identityEid } from '@yaks/graph'
import { edgeEid } from '@yaks/edge'
import {
  listPrice,
  mediaReceipts,
  type MediaRecord,
  type Model,
  ModelError,
  promptBound,
  weigh,
} from '@yaks/model'
import { records } from '@yaks/secrets'
import { vaultOf } from '@yaks/connections/vault'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { meta as appMeta } from './speaks.ts'
import { receiptPrefix } from '@yaks/blob/blob-prefix'
import { workersAi } from '@yaks/workers-ai'
import { memoryBlobs, objectBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import { assertRejects } from '@std/assert'
import { system } from '@yaks/fp'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { visiting } from '@yaks/billing/meter'

import * as apps from './apps.ts'
import { ctxOf } from './connections.ts'
import { within } from '@yaks/workerd/defects'
import { visit } from '../../packages/serving/testing.ts'
import { as as signedIn } from '../../packages/identity/testing.ts'
import { cleanup, test, until } from '@yaks/testing'
import { hosting, RELEASE } from './inference.ts'
import { executing, vale } from './testing.ts'
import { COOKIE } from '@yaks/platform/cookie'
import { seal } from '@yaks/platform/seal'
import { installPair, made } from '../../packages/workerd/testing.ts'
import type { Frame } from '@yaks/api'
import { frozen, granted } from './providers.ts'
import { keysOn, platformKeys } from './platform-keys.ts'

// The fixture space's month, set by the platform, and no starter: each case
// counts against figures it states.
let MONTH = 0.2

let sourceTotal = async (env: Env, space: string, source: string) => {
  let [row] = await appMeta(env).query(q`.entity.eid=${space}&?trend`)
  let sources = (row.trend as Comp).sources as Record<
    string,
    Record<string, number>
  >
  return Object.values(sources[source] ?? {}).reduce((a, b) => a + b, 0)
}

let ADA = 'a0000000-0000-4000-8000-0000000000ad'
let BOB = 'b0000000-0000-4000-8000-0000000000b0'
let FLASH = '@cf/deepseek-ai/deepseek-v4.1-flash-1017'
let JEV = 'typesafe/jev'
let SEED = 'bytedance-seed/seed-audio-1-0'

// Ada's app with OpenRouter connected through its vault, a model allowance
// with 12.5 cents left, a builder's `call` in its store, and the hosted
// executor running each submission in this process: `dispatched` holds what
// it was handed, `workflows` its runs.
let hosted = async ({ guests = false } = {}) => {
  let key = 'probe-openrouter-key'
  let vaultKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(4)))
  let v = await vale(() => ({ response: 'workers-only' }), {
    env: { VAULT: d1() as unknown as D1Like, VAULT_KEY: vaultKey },
    models: MONTH - 0.125,
    ...guests ? { access: 'open', manifest: { models: 'open' } } : {},
  })
  let { dispatched, workflows, quiet } = executing(v.env, v.settled)
  let c = ctxOf(v.env, { person: ADA, role: 'owner' })
  let space = (await v.dir.space('ada'))!
  let integrations = await install(
    c.graph.read,
    seeds().filter((integration) => integration.name == 'openrouter'),
  )
  if (integrations.length) await v.dir.stamp({ entities: integrations })
  let [connection] = await c.graph.apply(
    await need(c.graph.read, {
      owner: space.eid,
      app: v.app.eid,
      integration: 'openrouter',
    }),
  )
  c.fetch = () => Promise.resolve(Response.json({ key }))
  let { attempt } = await begin(c, connection.entity.eid)
  await connect(c, connection.entity.eid, {
    attempt: attempt!,
    callback: `https://yaks.app/connections/callback?code=probe&state=${
      attempt!.state
    }`,
  })
  let builder = crypto.randomUUID(), build = crypto.randomUUID()
  let call = crypto.randomUUID()
  assertEquals(
    (await v.send('/apply', [
      { entity: { eid: builder }, builder: { query: '' }, staged: {} },
      { entity: { eid: build }, build: { builder } },
      { entity: { eid: call }, call: { source: build } },
    ])).status,
    200,
  )
  await quiet()
  return { v, key, space, build, call, dispatched, workflows, quiet }
}

// Built when the file loads, so the case times its asks and not a platform's
// start; the case closes it, paying for what its asks leave running.
let openRouter = await hosted()

test('an existing OpenRouter receipt delivers audio and settles once without generation', async () => {
  let { v, key, space, build, call, dispatched, workflows, quiet } = openRouter
  cleanup(v.close)
  let bytes = new Uint8Array([
    0xff,
    0xfb,
    0x90,
    0x64,
    ...new Array(400).fill(0),
  ])
  let session = crypto.randomUUID(), callId = crypto.randomUUID()
  let job = {
    call: callId,
    executor: RELEASE,
    request: `inference/apps/${v.app.eid}/${RELEASE}/${callId}/request`,
    receipt: `inference/apps/${v.app.eid}/${RELEASE}/${callId}/receipt`,
  }
  let privateRequest = {
    call: callId,
    executor: job.executor,
    app: v.app.eid,
    provider: { name: 'openrouter', key: 'existing-credential-sentinel' },
    request: { call: callId, model: SEED, items: [], tools: [] },
  }
  let artifact = await artifactStore(
    objectBlobs(
      v.env.MODEL_RECEIPTS!,
      `inference/apps/${v.app.eid}/${RELEASE}/${callId}/artifacts/`,
    ),
  )(bytes, 'audio/mpeg')
  await v.env.MODEL_RECEIPTS!.put(job.request, JSON.stringify(privateRequest))
  await v.env.MODEL_RECEIPTS!.put(
    job.receipt,
    JSON.stringify({
      call: callId,
      reply: {
        id: 'gen-test',
        model: SEED,
        items: [],
        cost: 0.125,
        costReported: true,
        artifacts: [artifact],
      },
    }),
  )
  let request = asking(session, SEED)
  request[0] = { ...request[0], session: { source: call } }
  request.push({
    entity: { eid: callId },
    entry: { session },
    ask: { to: identityEid('model', [SEED]), through: request[1].entity.eid },
    using: request[1].using,
    attempt: { by: ADA },
    submitted: { at: new Date().toISOString() },
    inference: { executor: job.executor, request: job.request },
  })
  let original = globalThis.fetch
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    let sent = new Request(input, init)
    assertEquals(sent.method, 'GET')
    assert(sent.url.includes('/models'))
    return Promise.resolve(Response.json({
      data: [{
        id: SEED,
        name: 'Seed',
        architecture: { output_modalities: ['speech'] },
      }],
    }))
  }) as typeof fetch
  try {
    await metaOf(appStore(v.env.STORE, space, v.app, v.env), KERNEL).apply(
      request,
    )
    await hosting(v.env).delivered(job)
    await quiet()
    let [attachment] = await v.landed(
      `.entry.session=${session}&.attachment&*`,
    )
    let eid = (attachment.attachment as Comp).artifact as string
    let [artifact] = await v.read(`.entity.eid=${eid}&.artifact&*`)
    assertEquals((artifact.artifact as Comp).media_type, 'audio/mpeg')
    let alias = await apps.fetch(
      visit(`/vale/api/blob/${eid}`, {
        headers: { cookie: await signedIn(ADA) },
      }),
      v.env,
    )
    assertEquals(alias.status, 302)
    let file = await apps.fetch(
      visit(new URL(alias.headers.get('location')!).pathname, {
        headers: { cookie: await signedIn(ADA) },
      }),
      v.env,
    )
    assertEquals(file.status, 200)
    assertEquals(file.headers.get('content-type'), 'audio/mpeg')
    assertEquals(new Uint8Array(await file.arrayBuffer()), bytes)
    assertEquals(dispatched.length, 0)
    await Promise.all(workflows)
    let host = hosting(v.env)
    assertEquals(await host.submitted(job), true)
    assertEquals(await host.claim(job), { claimed: false })
    await host.delivered(job)
    await host.delivered(job)
    assertEquals(
      (await v.send('/query?trusted=1&q=.inference', {})).status,
      400,
    )
    assert(
      !JSON.stringify(await v.read(`.entity.eid=${job.call}&*`)).includes(
        'inference/',
      ),
    )
    await assertRejects(() =>
      host.grants({ ...job, request: job.request + '-forged' })
    )
    await assertRejects(() => host.checkpoint(job, { submitted: { at: null } }))
    assertEquals(privateRequest.request.call, job.call)
    assertEquals(privateRequest.app, v.app.eid)
    assert(!JSON.stringify(privateRequest).includes(key))
    // A text receipt has no media checkpoint, and an unknown price remains
    // unknown while the answer is still made available to its original ask.
    let store = metaOf(appStore(v.env.STORE, space, v.app, v.env), KERNEL)
    let reports: Bundle[][] = []
    v.env.ERRORS = {
      send: (rows) => {
        reports.push(rows)
        return Promise.resolve()
      },
    }
    // An ask of its own that the executor finished with `reply`, or with
    // `failure`: its frozen request copied from the first, its receipt, and
    // its rows to write.
    let receipted = async (
      reply: Comp | undefined,
      more: Comp = {},
      failure?: Comp,
    ) => {
      let call = crypto.randomUUID(), session = crypto.randomUUID()
      let next = {
        ...job,
        call,
        request: `inference/apps/${v.app.eid}/${job.executor}/${call}/request`,
        receipt: `inference/apps/${v.app.eid}/${job.executor}/${call}/receipt`,
      }
      await v.env.MODEL_RECEIPTS!.put(
        next.request,
        JSON.stringify({
          ...privateRequest,
          call,
          request: { ...privateRequest.request, call },
        }),
      )
      await v.env.MODEL_RECEIPTS!.put(
        next.receipt,
        JSON.stringify({
          call,
          ...reply ? { reply: { model: SEED, ...reply } } : { failure },
        }),
      )
      return {
        job: next,
        rows: [
          { entity: { eid: session }, session: {} },
          {
            ...more,
            entity: { eid: call },
            entry: { session },
            ask: { to: identityEid('model', [SEED]) },
            inference: { executor: next.executor, request: next.request },
          },
        ],
      }
    }
    let texts = await Promise.all([0, undefined].map(async (cost) => ({
      cost,
      ...await receipted({
        id: 'text',
        items: [{ kind: 'assistant', text: 'saved answer' }],
        cost,
      }),
    })))
    await store.apply(texts.flatMap((text) => text.rows))
    for (let { cost, job: next } of texts) {
      await host.delivered(next)
      await host.delivered(next)
      let [ask] = await store.query(q`.entity.eid=${next.call}&*`, {
        trusted: true,
      })
      assertEquals((ask.inference as Comp).receipt, next.receipt)
      assertEquals(
        ask.cost,
        cost === undefined ? undefined : { dollars: 0, reported: true },
      )
    }
    assertEquals(reports.length, 2)
    assertEquals(reports[0][0].entity.eid, reports[1][0].entity.eid)
    // A generation cut off after submission is reported once, by the
    // executor, as its interruption; delivery adds no unknown-cost report.
    let lost = await receipted(undefined, {}, {
      code: 'media_missing',
      interrupted: true,
      reason:
        'No answer was saved for this call: it was cut off before one arrived',
    })
    await store.apply(lost.rows)
    await host.delivered(lost.job)
    assertEquals(reports.length, 2)
    assertEquals((await v.spent()).meter!.models, MONTH)
    let [cost] = await v.read(`.entry.session=${session}&.cost&*`)
    assertEquals(cost.cost, { dollars: 0.125, reported: true })
    let [built] = await v.read(`.entity.eid=${build} .fields=build.cost`)
    assertEquals((built.build as Comp).cost, 0.125)
    // The receipt spent the space's month: a hold past it is refused
    // (model-spend_test.ts), and a hosted ask so refused says so, `limit`
    // ('a connected hosted model refuses unbounded speech...').
    assert(
      !JSON.stringify(await v.read(`.entry.session=${session}&*`))
        .includes(key),
    )
    // A paid receipt still owes the account even after the app is trashed.
    let { job: dormant, rows } = await receipted(
      { id: 'paid', items: [], cost: 0.02 },
      { submitted: { at: new Date().toISOString() } },
    )
    await store.apply(rows)
    await appMeta(v.env).apply([{
      entity: { eid: v.app.eid },
      trashed: { at: new Date().toISOString(), by: ADA },
    }], KERNEL)
    await until(async () => (await v.send('/query?q=.ask', {})).status === 404)
    for (let i = 0; i < 2; i++) {
      await assertRejects(() => host.delivered(dormant))
    }
    assertAlmostEquals((await v.spent()).meter!.models, MONTH + 0.02)
    assertAlmostEquals(
      await sourceTotal(v.env, (await v.spent()).eid, 'openrouter'),
      0.145,
    )
    await host.report(dormant, {
      code: 'inference_delivery',
      reason: 'Awaiting restore',
      interrupted: false,
    })
    await assertRejects(() => host.grants(job))
    assertEquals(dispatched.length, 0)
    assertEquals(v.asked.length, 0)
  } finally {
    globalThis.fetch = original
  }
})

// 12.5 cents of the space's allowance is left (`hosted`), and a refused
// claim holds none of it, so the quote that does not fit is asked first. The
// session has no input, so no turn takes the ask up.
let quoted = await hosted()
for (let [dollars, claimed] of [[0.2, false], [0.1, true]] as const) {
  test(`a call its model prices, such as an image, is claimed at that quote only when it fits: $${dollars}`, async () => {
    let { v, space } = quoted
    if (claimed) cleanup(v.close)
    let ask = crypto.randomUUID()
    let job = {
      call: ask,
      executor: RELEASE,
      request: `inference/apps/${v.app.eid}/${RELEASE}/${ask}/request`,
      receipt: `inference/apps/${v.app.eid}/${RELEASE}/${ask}/receipt`,
    }
    await v.env.MODEL_RECEIPTS!.put(
      job.request,
      JSON.stringify({
        call: ask,
        executor: job.executor,
        app: v.app.eid,
        provider: { name: 'openrouter', key: 'credential-sentinel' },
        request: { call: ask, model: SEED, items: [], tools: [], tokens: 0 },
        quote: { dollars, tokens: 0 },
      }),
    )
    let session = crypto.randomUUID()
    await metaOf(appStore(v.env.STORE, space, v.app, v.env), KERNEL).apply([{
      entity: { eid: session },
      session: {},
    }, {
      entity: { eid: ask },
      entry: { session },
      ask: { to: identityEid('model', [SEED]) },
      inference: { executor: job.executor, request: job.request },
    }])
    let answer = await hosting(v.env).claim(job)
    assertEquals(
      'claimed' in answer ? answer.claimed : answer.refused.code,
      claimed || 'limit',
    )
  })
}

test("a visitor's hosted text call spends the space's budget, and a member's on the app's own key doesn't", async () => {
  let { v, dispatched, quiet } = await hosted({ guests: true })
  cleanup(v.close)
  let original = globalThis.fetch
  let tokens = 0, posts = 0
  globalThis.fetch =
    (async (input: string | URL | Request, init?: RequestInit) => {
      let sent = new Request(input, init)
      if (sent.url.includes('/models')) {
        return Response.json({
          data: [{
            id: 'vendor/text',
            name: 'Text',
            context_length: 100,
            architecture: { output_modalities: ['text'] },
            pricing: { prompt: '0.000001', completion: '0.001' },
          }],
        })
      }
      assertEquals(sent.url, 'https://openrouter.ai/api/v1/responses')
      posts++
      tokens = Number((await sent.json()).max_output_tokens)
      assert(tokens > 0 && tokens < 4096)
      return new Response(
        [
          {
            type: 'response.output_item.done',
            item: {
              type: 'message',
              content: [{ type: 'output_text', text: 'within budget' }],
            },
          },
          {
            type: 'response.completed',
            response: {
              id: 'bounded-' + posts,
              model: 'vendor/text',
              status: 'completed',
              usage: {
                input_tokens: 100,
                output_tokens: tokens,
                cost: 0.0001 + tokens / 1000,
              },
            },
          },
        ].map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    }) as typeof fetch
  try {
    let ask = async (person: string | null) => {
      let rows = asking(crypto.randomUUID(), 'vendor/text')
      assertEquals(
        (await v.send('/apply', rows, person, crypto.randomUUID())).status,
        200,
      )
      await quiet()
      let object = await v.env.MODEL_RECEIPTS!.get(dispatched.at(-1)!.request)
      let frozen = JSON.parse(
        new TextDecoder().decode(await object!.arrayBuffer()),
      )
      assertEquals(frozen.request.tokens, tokens)
      return 0.0001 + tokens / 1000
    }
    let guest = await ask(null)
    assert(guest <= visiting(await v.spent()).limit)
    await ask(ADA)
    assertEquals(posts, 2)
    assertEquals(dispatched.length, 2)
    let meter = (await v.spent()).meter!
    assertAlmostEquals(meter.visitors!, guest)
    assert(meter.models <= MONTH)
    assertAlmostEquals(
      await sourceTotal(v.env, (await v.spent()).eid, 'openrouter'),
      guest,
    )
  } finally {
    globalThis.fetch = original
  }
})

test('a hosted call the executor never ran frees its hold an hour on', async () => {
  let { v, quiet } = await hosted({ guests: true })
  cleanup(v.close)
  let original = globalThis.fetch
  globalThis.fetch = (() =>
    Promise.resolve(Response.json({
      data: [{
        id: 'vendor/text',
        name: 'Text',
        context_length: 100,
        architecture: { output_modalities: ['text'] },
        pricing: { prompt: '0.000001', completion: '0.001' },
      }],
    }))) as typeof fetch
  // The app's Store resets once the call holds its budget, before the
  // executor is handed it.
  v.env.MODEL!.submit = () => Promise.reject(new Error('isolate reset'))
  try {
    let before = (await v.spent()).meter!.models
    let rows = asking(crypto.randomUUID(), 'vendor/text')
    await v.send('/apply', rows, null, crypto.randomUUID())
    await quiet()
    assert((await v.spent()).meter!.models > before)
    await expired(v.env, new Date(Date.now() + CALL + 1))
    assertAlmostEquals((await v.spent()).meter!.models, before)
  } finally {
    globalThis.fetch = original
  }
})

test("speech no price bounds is refused on the space's budget before provider submission", async () => {
  let { v, dispatched, quiet } = await hosted({ guests: true })
  cleanup(v.close)
  let original = globalThis.fetch
  let posts = 0
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    let sent = new Request(input, init)
    if (sent.method == 'POST') posts++
    assert(sent.url.includes('/models'))
    return Promise.resolve(Response.json({
      data: [{
        id: SEED,
        name: 'Seed',
        architecture: { output_modalities: ['speech'] },
      }],
    }))
  }) as typeof fetch
  try {
    let session = crypto.randomUUID(), via = crypto.randomUUID()
    await v.send('/apply', asking(session, SEED), null, via)
    await quiet()
    let [failed] = await v.landed(
      `.entry.session=${session}&.refusal&*`,
      null,
      via,
    )
    assertEquals((failed.refusal as Comp).code, 'limit')
    assertEquals(posts, 0)
    assertEquals(dispatched, [])
    assertAlmostEquals((await v.spent()).meter!.models, MONTH - 0.125)
  } finally {
    globalThis.fetch = original
  }
})

test('an app without the OpenRouter connection cannot ask its model', async () => {
  let v = await vale(() => ({ response: 'workers-only' }))
  let session = crypto.randomUUID()
  assertEquals((await v.send('/apply', asking(session, SEED))).status, 200)
  let [failed] = await v.landed(`.entry.session=${session}&.refusal&*`)
  assertEquals((failed.refusal as Comp).code, 'connection')
  assertEquals(v.asked.length, 0)
})

test('one app-store write dispatches model turns in parallel and answers each session once', async () => {
  let answers = Promise.withResolvers<{ response: string }>()
  let v = await vale(() => answers.promise)
  let sessions = Array.from({ length: 7 }, () => crypto.randomUUID())
  try {
    assertEquals(
      (await v.send('/apply', sessions.flatMap((s) => asking(s, FLASH))))
        .status,
      200,
    )
    await until(() => v.asked.length >= 3, { label: 'three overlapping calls' })
  } finally {
    answers.resolve({ response: 'answered' })
  }
  await v.settled()
  let replies = await v.read('.entry&.output&*')
  assertEquals(
    replies.map((r) => (r.entry as Comp).session).sort(),
    sessions.sort(),
  )
  assert(replies.every((r) => said(r) === 'answered'))
  assertEquals(v.asked.length, sessions.length)
})

// A transcript and the entry that asks it for a turn, as a page writes them.
let asking = (
  session: string,
  model: string,
  more: Record<string, unknown> = {},
): Bundle[] => [
  { entity: { eid: session }, session: {} },
  {
    ...more,
    entity: { eid: crypto.randomUUID() },
    entry: { session },
    content: { body: 'a stranger comes to the forge' },
    using: {
      model,
      provider: identityEid('provider', [
        model.startsWith('@cf/') || model == JEV ? 'workers-ai' : 'openrouter',
      ]),
    },
  },
]

// A plain line in a transcript, which asks for a turn where `using` is in force.
let line = (session: string): Bundle[] => [{
  entity: { eid: crypto.randomUUID() },
  entry: { session },
  content: { body: 'and another thing' },
}]

let said = (b: Bundle) => (b.content as Comp | undefined)?.body

// Exercise the first write before a deploy installs any provider identities.
// Keep the outcomes so each case asserts one behavior without timing boot.
let firstTurns = await (async () => {
  let v = await vale(() => ({ response: 'Welcome, traveller.' }), {
    deploy: false,
  })
  try {
    let before = await v.read('.provider')
    let ask = async (model: string, provider?: string) => {
      let session = crypto.randomUUID()
      let rows = asking(session, model)
      rows[1].using = { model, ...provider ? { provider } : {} }
      let response = await v.send('/apply', rows)
      await v.settled()
      return {
        status: response.status,
        body: await response.json(),
        rows: await v.read(`.entry.session=${session}&*`),
        session: (await v.read(`.entity.eid=${session}&.session`))[0],
      }
    }
    let first = await ask(FLASH)
    let known = await ask(FLASH)
    let unknown = await ask('unknown-model')
    let unsupported = await ask(FLASH, crypto.randomUUID())
    let space = (await v.dir.space('ada'))!
    let store = metaOf(appStore(v.env.STORE, space, v.app, v.env), KERNEL)
    let provider = identityEid('provider', ['openrouter'])
    let model = identityEid('model', [FLASH])
    await store.apply([{
      entity: { eid: edgeEid(provider, 'serves', model) },
      edge: { from: provider, to: model },
      serves: { name: FLASH },
    }])
    let ambiguous = await ask(FLASH)
    await v.deployed()
    return {
      before,
      first,
      known,
      unknown,
      unsupported,
      ambiguous,
      asked: v.asked,
    }
  } finally {
    await v.close()
  }
})()

test('a model name without a provider gets its first turn before deployment', () => {
  assertEquals(firstTurns.before, [])
  assertEquals(firstTurns.first.status, 200)
  assertEquals(firstTurns.first.rows.filter((b) => b.output).map(said), [
    'Welcome, traveller.',
  ])
  assertEquals((firstTurns.first.session.session as Comp).status, 'settled')
})

test('a providerless model resolves an existing offering, else the first provider configured', () => {
  for (let turn of [firstTurns.known, firstTurns.unknown]) {
    assertEquals(turn.rows.filter((b) => b.output).map(said), [
      'Welcome, traveller.',
    ])
  }
  assertEquals(firstTurns.asked.map((a) => a.model), [
    FLASH,
    FLASH,
    'unknown-model',
  ])
})

test('an ambiguous model selection receives a provider refusal', () => {
  let turn = firstTurns.ambiguous
  assertEquals(turn.status, 200)
  let [no] = turn.rows.filter((b) => b.refusal)
  assertEquals((no.refusal as Comp).code, 'provider')
  assert(said(no))
  assertEquals((turn.session.session as Comp).status, 'failed')
})

test('an unknown provider reference is refused by the write with its reason', () => {
  assertEquals(firstTurns.unsupported.status, 400)
  assert(firstTurns.unsupported.body.message.includes('provider'))
})

test('a page asks its store for a turn and the answer lands beside it', async () => {
  let v = await vale(() => ({
    response: 'Welcome, traveller.',
    usage: {
      prompt_tokens: 1_000,
      completion_tokens: 100,
      input_tokens_details: { cached_tokens: 800 },
    },
  }))
  let s = crypto.randomUUID()
  assertEquals((await v.send('/apply', asking(s, FLASH))).status, 200)
  let [reply] = await v.landed(`.entry.session=${s}&.output&*`)
  assertEquals(said(reply), 'Welcome, traveller.')
  assertEquals(v.asked[0].options, {
    extraHeaders: { 'x-session-affinity': s },
  })
  let [counted] = await v.read(`.entry.session=${s}&.usage&*`)
  assertEquals((counted.usage as Comp).cached_tokens, 800)
  assertEquals(v.asked.map((a) => a.model), [FLASH])
  // The space paid for it, at the model's price.
  let cost = weigh({ input: 0.15, cached: 0.03, output: 0.5 }, {
    input_tokens: 1_000,
    output_tokens: 100,
    cached_tokens: 800,
  })
  await until(async () => (await v.spent()).meter?.models)
  assertAlmostEquals((await v.spent()).meter!.models, cost)
  // And the transcript records it, on the ask and summed on the session.
  let [ask] = await v.landed(`.entry.session=${s}&.cost&*`)
  assertEquals((ask.cost as Comp).reported, false)
  assertAlmostEquals(Number((ask.cost as Comp).dollars), cost)
  let [session] = await v.landed(`.entity.eid=${s}&?session.cost&*`)
  assertAlmostEquals(Number((session.session as Comp).cost), cost)
  // A plain line after it asks the next turn, paid again: the visitor's
  // second line below.
})

test('a typed question comes back as an answer entry', async () => {
  let plan = {
    type: 'choice',
    choice: 'forge',
    confidence: 0.82,
    probabilities: { forge: 0.82, well: 0.18 },
  }
  let v = await vale(() => ({
    model: 'jev',
    answers: { plan },
    usage: { input_tokens: 380, output_tokens: 45 },
  }))
  let s = crypto.randomUUID()
  let questions = {
    asked: {
      plan: {
        type: 'choice',
        instructions: 'Where does the smith go next?',
        criteria: { forge: 'to work', well: 'to rest' },
      },
    },
  }
  await v.send('/apply', asking(s, JEV, { questions }))
  let [answer] = await v.landed('.answer.question=plan&*')
  let { choice, confidence, probabilities } = answer.answer as Comp
  assertEquals([choice, confidence, probabilities], [
    plan.choice,
    plan.confidence,
    plan.probabilities,
  ])
  assertEquals((answer.entry as Comp).session, s)
  assertEquals(v.asked[0].input.questions, questions.asked)
})

test('a model calls only the commands marked for it, as the person who asked', async () => {
  let manifest = {
    $defs: {
      mood: {
        component: true,
        type: 'object',
        properties: {
          feeling: { type: 'string' },
          of: { type: 'string' },
          speaker: { type: 'string', stamped: true, turn: 'teller.name' },
        },
      },
      teller: {
        component: true,
        type: 'object',
        properties: { name: { type: 'string' } },
      },
      set_mood: {
        tool: true,
        model: true,
        description: 'Say how the smith feels',
        input: { feeling: { type: 'string' } },
        apply: {
          entity: { eid: '$m' },
          mood: { feeling: '$feeling', of: '$session' },
        },
      },
      sparkle: {
        tool: true,
        model: true,
        description: 'Ask for a new idea.',
        worker: '/sparkle',
      },
      moods: {
        tool: true,
        description: 'Every mood so far',
        query: '.mood',
      },
    },
  }
  let v = await vale((_, n) =>
    n == 1
      ? {
        response: '',
        tool_calls: [{ name: 'set_mood', arguments: { feeling: 'glad' } }],
      }
      : { response: 'The smith is glad.' }, { manifest })
  let s = crypto.randomUUID()
  let teller = { entity: { eid: s }, teller: { name: 'smith' } }
  assertEquals(
    (await v.send('/apply', [...asking(s, FLASH), teller])).status,
    200,
  )
  await v.settled()
  assertEquals(
    (await v.read(`.entry.session=${s}&.output&*`)).map(said),
    ['The smith is glad.'],
  )
  assertEquals(v.asked.length, 2)
  let offered = v.asked[0].input.tools as { function: { name: string } }[]
  assertEquals(offered.map((t) => t.function.name), ['set_mood', 'tool_call'])
  let [mood] = await v.read('.mood&*')
  // `$session` is the transcript whose turn made the call.
  assertEquals(mood.mood, { feeling: 'glad', of: s, speaker: 'smith' })
  assertEquals((mood.created as Comp).by, ADA)
  // And what it wrote came through that transcript, which no page can say.
  assertEquals((mood.created as Comp).via, s)
  // Nor can a page say whose turn wrote a row, and a row it changes says
  // nobody's.
  let { eid } = mood.entity
  let patch = (mood: Comp) => v.send('/apply', [{ entity: { eid }, mood }])
  let forged = await patch({ speaker: 'smith' })
  assert(forged.status >= 400, await forged.text())
  assertEquals((await patch({ feeling: 'sad' })).status, 200)
  let [after] = await v.read('.mood&*')
  assertEquals((after.mood as Comp).speaker ?? null, null)
})

// Ada's private app, whose worker answers its `spark` command for people,
// which its models may call, deployed once for the cases that ask it. Each
// case takes the worker's calls and the model's calls its turn made.
let sparking = await (async () => {
  let calls: unknown[] = []
  let manifest = {
    $defs: {
      spark: {
        tool: true,
        model: true,
        floor: 'person',
        description: 'Find a new story idea.',
        input: { subject: { type: 'string' } },
        worker: '/service/spark',
      },
    },
  }
  let v = await vale(
    (_, n) =>
      n == 1
        ? {
          response: '',
          tool_calls: [{
            name: 'spark',
            arguments: { subject: 'forge', extra: true },
          }],
        }
        : { response: '{"outputs":[]}' },
    {
      manifest,
      access: 'private',
      env: {
        DISPATCH: {
          get: () => ({
            fetch: async (req) => {
              calls.push([
                new URL(req.url).pathname,
                req.headers.get('x-yak-person'),
                await req.json(),
              ])
              return Response.json({ cues: 'songbird' })
            },
          }),
        },
      },
    },
  )
  await v.dir.stamp({
    entities: [{
      entity: { eid: v.app.eid },
      app: { version: 1, worker: 'forge' },
    }],
  }, { 'x-yak-role': 'owner' })
  let heard = async () => {
    await v.settled()
    assertEquals(calls.splice(0), [['/vale/service/spark', v.app.eid, {
      subject: 'forge',
    }]])
    let [, told] = v.asked.splice(0)
    assert(JSON.stringify(told.input).includes('songbird'))
  }
  return { v, heard }
})()

let spark = { tools: ['spark'] }

test('a model hears the named worker command as the app that asked for its turn', async () => {
  let { v, heard } = sparking
  let s = crypto.randomUUID()
  assertEquals(
    (await v.send('/apply', asking(s, FLASH, { sending: spark }), v.app.eid))
      .status,
    200,
  )
  await heard()
})

test('a model builder can ask its own worker for a spark before answering', async () => {
  let { v, heard } = sparking
  let launch = await v.send('/apply', [
    { entity: { eid: crypto.randomUUID() }, doc: { title: 'Source' } },
    {
      entity: { eid: crypto.randomUUID() },
      content: { body: 'Make up a story.' },
      builder: {
        query: '.doc.title=Source',
        to: toolEid('builder_model'),
        immediate: true,
      },
      using: {
        model: FLASH,
        provider: identityEid('provider', ['workers-ai']),
      },
      sending: spark,
    },
  ], v.app.eid)
  assertEquals(launch.status, 200, await launch.text())
  await heard()
})

// A signed-out turn's command runs as nobody, from a browser or not, and a
// command for people is refused it before the worker is asked:
// packages/connector/app-command_test.ts.

// Who reads a visitor's transcript and who adds to it, and kept transcripts'
// readers, are checked in packages/platform/app-session-access_test.ts; here
// a visitor's turn is answered where they read it, and nobody else reads it.
test('a visitor asks an app for a turn only where it opens its models', async () => {
  let answer = () => ({
    response: 'hello',
    usage: { prompt_tokens: 1_000, completion_tokens: 100 },
  })
  // A member's transcript, which a visitor may not add a line to: after an
  // entry with `using` every line in it asks for a turn.
  let theirs = (rows: Bundle[]) => [
    rows[0],
    { ...rows[1], using: undefined },
  ]
  let shut = await vale(answer, { access: 'open' })
  let refused = await shut.send(
    '/apply',
    asking(crypto.randomUUID(), FLASH),
    null,
  )
  assertEquals(refused.status, 403)
  assertEquals(shut.asked.length, 0)
  let ada = crypto.randomUUID()
  assertEquals(
    (await shut.send('/apply', theirs(asking(ada, FLASH)))).status,
    200,
  )
  assertEquals((await shut.send('/apply', line(ada), null)).status, 403)

  let time = Date.now()
  let open = await vale(answer, {
    access: 'open',
    manifest: { models: 'open' },
    env: { CLOCK: { ...system, now: () => time } },
  })
  let s = crypto.randomUUID(), guest = crypto.randomUUID()
  let other = crypto.randomUUID()
  let sent = (b: Bundle[]) => open.send('/apply', b, null, guest)
  let outputs = `.entry.session=${s}&.output&*`
  assertEquals((await sent(asking(s, FLASH))).status, 200)
  assertEquals((await open.landed(outputs, null, guest)).map(said), ['hello'])
  await open.settled()
  let paid = (await open.spent()).meter!.models
  assert(paid > 0)
  // Once a second from one browser, in a new transcript as in this one.
  assertEquals((await sent(line(s))).status, 429)
  assertEquals((await sent(asking(crypto.randomUUID(), FLASH))).status, 429)
  time += 1000
  assertEquals((await sent(line(s))).status, 200)
  await open.settled()
  assertEquals(open.asked.length, 2)
  assertEquals((await open.read(outputs, null, guest)).map(said), [
    'hello',
    'hello',
  ])
  await open.dir.stamp({
    entities: [
      { entity: { eid: BOB }, person: {} },
      {
        entity: { eid: '$editor' },
        grant: { app: open.app.eid, person: BOB, access: 'editor' },
      },
    ],
  })
  let browser = async (via: string) =>
    `${COOKIE}=${await seal('browser', {
      via,
      exp: Math.floor(Date.now() / 1000) + 60,
    }, open.env.SESSION_SECRET!)}`
  let get = async (path: string, cookie: string) => {
    let result = await apps.fetch(
      visit(`/vale/api/${path}`, {
        headers: { cookie },
      }),
      open.env,
    )
    assertEquals(result.status, 200)
    return await result.json()
  }
  let query = (line: string, cookie: string) =>
    get(`query?q=${encodeURIComponent(line)}`, cookie)
  let editor = await signedIn(BOB)
  let watch = async (cookie: string) => {
    let undo = installPair()
    try {
      let opened = await apps.fetch(
        visit('/vale/api/ws', {
          headers: { cookie, upgrade: 'websocket' },
        }),
        open.env,
      )
      assertEquals(opened.status, 101)
      let ws = made.at(-1)![1]
      await open.socket.webSocketMessage(
        ws,
        JSON.stringify({ subscribe: outputs, id: 'visitor-replies' }),
      )
      await until(() => ws.sent.length > 0)
      let rows = (ws.taken() as Frame[]).flatMap((frame) => frame.bundles ?? [])
      await open.socket.webSocketClose(ws)
      return rows
    } finally {
      undo()
    }
  }
  for (
    let [cookie, seen] of [[await browser(guest), 2], [editor, 0]] as const
  ) {
    assertEquals((await query(outputs, cookie)).length, seen)
    assertEquals((await watch(cookie)).length, seen)
  }
  assertEquals(await query(outputs, await browser(other)), [])
  assertAlmostEquals((await open.spent()).meter!.models, paid * 2)
  assertEquals(
    (await open.kernel('/apply', [
      { entity: { eid: s }, $delete: true },
    ])).status,
    200,
  )
  assertEquals(await get(`trash?eid=${s}`, editor), [])
  // Opened models are a visitor's to ask in their own transcript only.
  await open.send('/apply', theirs(asking(ada, FLASH)))
  assertEquals((await sent(line(ada))).status, 403)
  assertEquals(
    (await open.read(`.entity.eid=${ada}&.session`, null, guest)).length,
    1,
  )
})

// T-144737: what visitors spend together is a share of the space's month,
// which its owner sets; past it a visitor is told plainly, on both doors, and
// a member goes on. How a share holds is checked in model-spend_test.ts.
test('visitors spend only the share an owner sets for them', async () => {
  let v = await vale(() => ({
    response: 'hello',
    usage: { prompt_tokens: 1_000, completion_tokens: 100 },
  }), { access: 'open', manifest: { models: 'open' } })
  let share = async (n: number) =>
    v.dir.stamp({
      entities: [{
        entity: { eid: (await v.spent()).eid },
        visitor_share: { percent: n },
      }],
    })
  await share(0)
  let plain = "This app's visitors have spent what an owner sets aside"
  let guest = crypto.randomUUID(), s = crypto.randomUUID()
  assertEquals(
    (await v.send('/apply', asking(s, FLASH), null, guest)).status,
    200,
  )
  let [stopped] = await v.landed(`.entry.session=${s}&.refusal&*`, null, guest)
  assertEquals((stopped.refusal as Comp).code, 'limit')
  assert(String(said(stopped)).startsWith(plain), String(said(stopped)))
  let { status, said: no } = await v.run({ model: FLASH, input: {} }, null)
  assertEquals(status, 429)
  assert(no.error.message.startsWith(plain), no.error.message)
  assertEquals(v.asked.length, 0)
  // A member is not held to it, nor is the app's own automation: whose a
  // transcript's turn is, is checked in app-whose_test.ts.
  assertEquals((await v.run({ model: FLASH, input: {} })).status, 200)
  assertEquals((await v.spent()).meter!.visitors ?? 0, 0)
  // Given a share, the visitor is answered, and counted in it.
  await share(50)
  let { status: ok } = await v.run({ model: FLASH, input: {} }, null)
  assertEquals(ok, 200)
  let meter = (await v.spent()).meter!
  assert(meter.visitors! > 0 && meter.visitors! < meter.models)
})

test('a space past its budget is told so, and the transcript rests', async () => {
  let v = await vale(() => ({ response: 'never' }), { models: MONTH })
  let s = crypto.randomUUID()
  await v.send('/apply', asking(s, FLASH))
  let [stopped] = await v.landed(`.entry.session=${s}&.refusal&*`)
  assertEquals((stopped.refusal as Comp).code, 'limit')
  assert(
    String(said(stopped)).includes(
      "ada's model and voice budget for this month is spent",
    ),
  )
  assertEquals(v.asked.length, 0)
  let [session] = await v.read(`.entity.eid=${s}&*`)
  assertEquals((session.session as Comp).status, 'failed')
  // And a call asked outright is answered with the same sentence.
  let { status, said: no } = await v.run({ model: FLASH, input: {} })
  assertEquals(status, 429)
  assert(
    no.error.message.includes(
      "ada's model and voice budget for this month is spent",
    ),
  )
  assertEquals(v.asked.length, 0)
})

for (let hosted of [false, true]) {
  test(`the free plan buys cheaper models only, and the app's own key buys any at no cost to the space${hosted ? ', hosted' : ''}`, async () => {
    let usage = { input_tokens: 100, output_tokens: 10 }
    let bought: string[] = [], theirs: (string | null)[] = []
    let answer = (model: string) =>
      new Response(
        [{
          type: 'response.output_item.done',
          item: {
            type: 'message',
            content: [{ type: 'output_text', text: 'aye' }],
          },
        }, {
          type: 'response.completed',
          response: {
            id: 'own-1',
            model,
            status: 'completed',
            usage: {
              ...usage,
              input_tokens_details: { cache_write_tokens: 0 },
            },
          },
        }].map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    let astra = 'gpt-6.3-astra'
    let v = await vale(() => ({}), {
      env: {
        OPENAI_MODELS_KEY: 'models-key',
        VAULT: d1() as unknown as D1Like,
        VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(9))),
        // yaks.app's transport: its catalogue, and nothing bought.
        MODEL_FETCH: (input, init) => {
          let req = new Request(input, init)
          if (req.method != 'GET') bought.push(req.url)
          return Promise.resolve(
            req.url.endsWith('/v1/models')
              ? Response.json({ data: [{ id: astra }] })
              : new Response('1,050,000 context window'),
          )
        },
      },
    })
    cleanup(v.close)
    // The executor's transport, which its grants put the app's key on.
    let run = hosted
      ? executing(v.env, v.settled, (input, init) => {
        let req = new Request(input, init)
        theirs.push(req.headers.get('authorization'))
        return Promise.resolve(answer(astra))
      })
      : undefined
    let ask = async () => {
      let session = crypto.randomUUID()
      let rows = asking(session, astra)
      rows[1].using = { model: 'astra' }
      assertEquals((await v.send('/apply', rows)).status, 200)
      await (run?.quiet() ?? v.settled())
      return await v.read(`.entry.session=${session}&*`)
    }
    let refused = (await ask()).find((r) => r.refusal)!
    assertEquals((refused.refusal as Comp).code, 'limit')
    assert(String(said(refused)).includes('Connect your own key'))
    assertEquals([bought, theirs], [[], []])
    await v.settled()
    let [counted, ...more] = await appMeta(v.env).query(
      '.tool_refusal.tool=model&*',
    )
    assertEquals(more, [])
    assertEquals(
      (counted.tool_refusal as Comp).space,
      (await v.dir.space('ada'))!.eid,
    )
    assert(
      String((counted.content as Comp).body).includes('astra is not a model'),
    )

    let c = ctxOf(v.env, { person: ADA, role: 'owner' })
    let space = (await v.dir.space('ada'))!
    let integrations = await install(
      c.graph.read,
      seeds().filter((integration) => integration.name == 'openai-api'),
    )
    if (integrations.length) await v.dir.stamp({ entities: integrations })
    let [connection] = await c.graph.apply(
      await need(c.graph.read, {
        owner: space.eid,
        app: v.app.eid,
        integration: 'openai-api',
      }),
    )
    await connect(c, connection.entity.eid, { key: 'sk-proj-own' })
    // The app's egress, where its connection's key goes on.
    let original = globalThis.fetch
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      theirs.push(new Request(input, init).headers.get('authorization'))
      return Promise.resolve(answer(astra))
    }) as typeof fetch
    let rows: Bundle[]
    try {
      rows = await ask()
    } finally {
      globalThis.fetch = original
    }
    assert(rows.some((r) => said(r) === 'aye'))
    // Refused calls never reached the executor; the one on their key did.
    assertEquals(run?.dispatched.length, hosted ? 1 : undefined)
    assertEquals([bought, theirs], [[], ['Bearer sk-proj-own']])
    // What it cost is kept on the ask; the space neither held nor spent it.
    let cost = rows.find((r) => r.ask)!.cost as Comp
    assertEquals(cost.dollars, weigh(listPrice(astra)!, usage))
    assertEquals((await v.spent()).meter?.models ?? 0, 0)
  })
}

// These cases ask the model or its HTTP door directly. A transcript uses
// the stored provider identities, while these calls resolve providers from
// the bindings and need no app deploy.
let direct = (
  answer: Parameters<typeof vale>[0],
  options?: Parameters<typeof vale>[1],
) => vale(answer, { deploy: false, ...options })

// Which release a family is asked of, and that a continuation or a release
// named for itself stays where it is, are checked in
// packages/platform/app-models_test.ts; here a transcript is asked of a
// release catalogued after it began, at that release's price.
test('a family follows newly catalogued releases and charges their price', async () => {
  let old = 'gpt-6.3-astra', next = 'gpt-6.10-astra'
  let posted: string[] = []
  let usage = { input_tokens: 100, output_tokens: 10, cache_write_tokens: 0 }
  let v = await vale(() => ({}), {
    env: {
      OPENAI_MODELS_KEY: 'models-key',
      VAULT: d1() as unknown as D1Like,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
      MODEL_FETCH: async (input, init) => {
        let req = new Request(input, init)
        if (req.url.endsWith('/input_tokens')) {
          return Response.json({ input_tokens: usage.input_tokens })
        }
        if (req.url.includes('qwen3-embedding')) {
          return new Response(
            'Text Embeddings • Qwen\nContext Window | 8,192 tokens\nUnit Pricing | $0 per M input tokens',
          )
        }
        if (req.method == 'GET') {
          return req.url.endsWith('/v1/models')
            ? Response.json({ data: [{ id: old }] })
            : new Response('1,050,000 context window')
        }
        let { model } = await req.json()
        posted.push(model)
        assertEquals(req.headers.get('authorization'), 'Bearer models-key')
        return new Response(
          [
            {
              type: 'response.output_item.done',
              item: {
                type: 'message',
                content: [{ type: 'output_text', text: model }],
              },
            },
            {
              type: 'response.completed',
              response: {
                id: 'answer-' + posted.length,
                model,
                status: 'completed',
                usage: {
                  ...usage,
                  input_tokens_details: {
                    cache_write_tokens: usage.cache_write_tokens,
                  },
                },
              },
            },
          ].map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
          {
            headers: { 'content-type': 'text/event-stream' },
          },
        )
      },
    },
  })
  cleanup(v.close)
  // Astra is beyond what the free plan pays for.
  await v.dir.stamp({
    entities: [{
      entity: { eid: (await v.dir.space('ada'))!.eid },
      plan: { tier: 'plus' },
    }],
  })
  let session = crypto.randomUUID()
  let asked = async (rows: Bundle[]) => {
    let res = await v.send('/apply', rows)
    assertEquals(res.status, 200, await res.text())
    await v.settled()
  }
  let rows = asking(session, 'astra')
  rows[1].using = { model: 'astra' }
  rows[1].sending = { tokens: 32 }
  await asked(rows)
  let price = { input: 12, output: 48 }
  await appMeta(v.env).apply([{
    entity: { eid: identityEid('model', [next]) },
    model: {
      name: next,
      vendor: 'openai',
      context: 1_050_000,
      output: 128_000,
    },
    price,
  }], KERNEL)
  await asked([{
    entity: { eid: crypto.randomUUID() },
    entry: { session },
    content: { body: 'Continue the discussion.' },
  }])
  assertEquals(posted, [old, next])
  let asks = await v.read(`.entry.session=${session}&.ask&.order=entry.seq&*`)
  assertEquals(asks.map((row) => (row.ask as Comp).to), [
    identityEid('model', [old]),
    identityEid('model', [next]),
  ])
  assertEquals(asks.map((row) => (row.cost as Comp)?.dollars), [
    weigh(listPrice(old)!, usage),
    weigh(price, usage),
  ])
  assertAlmostEquals(
    (await v.spent()).meter!.models,
    weigh(listPrice(old)!, usage) + weigh(price, usage),
  )
})

test('a model request and a Store alarm both use the platform vault', async () => {
  let model = 'gpt-6-luna'
  let posts: string[] = []
  let v = await vale(() => ({ response: 'Workers AI' }), {
    env: {
      VAULT: d1() as unknown as D1Like,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
      MODEL_FETCH: (input, init) => {
        let req = new Request(input, init)
        if (req.url.includes('qwen3-embedding')) {
          return Promise.resolve(
            new Response(
              'Text Embeddings • Qwen\nContext Window | 8,192 tokens\nUnit Pricing | $0 per M input tokens',
            ),
          )
        }
        let path = new URL(req.url).pathname
        if (path == '/v1/models') {
          return Promise.resolve(Response.json({
            data: [{ id: model }],
          }))
        }
        if (req.method == 'GET') {
          return Promise.resolve(new Response('- 1,050,000 context window'))
        }
        assertEquals(req.headers.get('authorization'), 'Bearer models-key')
        if (path == '/v1/responses/input_tokens') {
          return Promise.resolve(Response.json({ input_tokens: 10 }))
        }
        posts.push(path)
        let message = { role: 'assistant', content: 'Welcome.' }
        if (path == '/v1/chat/completions') {
          return Promise.resolve(Response.json({
            choices: [{ message }],
            usage: { prompt_tokens: 10, completion_tokens: 2 },
          }))
        }
        return Promise.resolve(
          new Response(
            [
              {
                type: 'response.output_item.done',
                item: {
                  type: 'reasoning',
                  summary: [{ type: 'summary_text', text: 'A model summary.' }],
                },
              },
              {
                type: 'response.output_item.done',
                item: {
                  type: 'message',
                  content: [{ type: 'output_text', text: message.content }],
                },
              },
              {
                type: 'response.completed',
                response: {
                  id: 'response',
                  model,
                  status: 'completed',
                  usage: { input_tokens: 10, output_tokens: 2 },
                },
              },
            ].map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(
              '',
            ),
            { headers: { 'content-type': 'text/event-stream' } },
          ),
        )
      },
    },
  })
  let c = ctxOf(v.env)
  let [app] = await c.graph.read(q`.app.store=${PLATFORM_STORE}&*`)
  for (
    let [binding, key] of [
      ['OPENAI_MODELS_KEY', 'models-key'],
      ['OPENAI_API_KEY', 'images-key'],
    ]
  ) {
    let [connection] = await c.graph.apply(
      await need(c.graph.read, {
        owner: String((app.app as Comp).space),
        app: app.entity.eid,
        integration: 'openai-api',
        binding,
        separate: true,
      }),
    )
    await connect(c, connection.entity.eid, { key })
  }

  let answer = await v.run({
    model: '@cf/zai-org/glm-5.3-flash',
    input: { messages: [{ role: 'user', content: 'Hello.' }], max_tokens: 32 },
  })
  let detail = { answer: answer.said, posts }
  if (answer.status != 200) {
    // Tell a stale or failed key snapshot apart from a provider routing
    // failure. Read the overlay first and never include the keys themselves.
    let held = !!keysOn(v.env).OPENAI_MODELS_KEY
    let stored = await platformKeys(v.env).then(
      (keys) => Boolean(keys.OPENAI_MODELS_KEY),
      () => 'read failed',
    )
    Object.assign(detail, { modelsKey: { held, stored } })
  }
  assertEquals(
    [answer.status, answer.said.response],
    [200, 'Welcome.'],
    JSON.stringify(detail),
  )

  // A turn naming a release takes the price the catalogue holds now.
  await appMeta(v.env).apply([{
    entity: { eid: identityEid('model', [model]) },
    model: { name: model, vendor: 'openai' },
    price: { ...listPrice(model)!, input: 0.3 },
  }], KERNEL)
  let session = crypto.randomUUID()
  let rows = asking(session, model)
  rows[1].using = { provider: 'openai', model }
  rows[1].sending = { tokens: 32 }
  assertEquals((await v.send('/apply', rows)).status, 200)
  await v.settled()
  let [reply] = await v.read(`.entry.session=${session}&.output&.content&*`)
  assertEquals(reply && said(reply), 'Welcome.')
  let [priced] = await v.read(`.model.name=${model}&*`)
  assertEquals((priced.price as Comp).input, 0.3)
  assertEquals(posts, ['/v1/chat/completions', '/v1/responses'])

  // Hosted execution may freeze and exchange the credentials in cold isolates.
  let options = async (model: string) =>
    (await frozen({ ...v.env }, v.app.eid, 'openai', model)).with
  let images = await options('gpt-image-2.6-flare')
  let text = await options(model)
  assert(typeof images.key == 'string' && typeof text.key == 'string')
  assert(images.key != text.key)
  let grants = await granted({ ...v.env }, 'openai')
  assertEquals(grants, [
    { sentinel: images.key, value: 'images-key', hosts: ['api.openai.com'] },
    {
      sentinel: text.key,
      value: 'models-key',
      hosts: ['api.openai.com'],
    },
  ])
  assert(!/images-key|models-key|textKey/.test(JSON.stringify([images, text])))
})

test('./api/ai/run bounds the final answered call and concurrent spend to the space cap', async () => {
  let v = await direct(({ input }) => ({
    response: 'affordable',
    usage: { input_tokens: 100, output_tokens: Number(input.max_tokens) },
  }), {
    models: MONTH - 0.0005,
    env: {
      MODEL_FETCH: () =>
        Promise.resolve(
          new Response(
            'Context Window | 100 tokens\n$1 per M input tokens, $100 per M output tokens',
          ),
        ),
    },
  })
  let run = () => v.run({ model: FLASH, input: { max_tokens: 1000 } })
  let results = await Promise.all([run(), run()])
  assertEquals(results.map((r) => r.status).sort(), [200, 429])
  assertEquals(v.asked.length, 1)
  assert(Number(v.asked[0].input.max_tokens) > 0)
  assert(Number(v.asked[0].input.max_tokens) < 1000)
  assert((await v.spent()).meter!.models <= MONTH)
  assertEquals((await run()).status, 429)
  assertEquals(v.asked.length, 1)
  assert((await v.spent()).meter!.models <= MONTH)
})

test('./api/ai/run answers what the model said, and the space pays for it', async () => {
  let usage = { prompt_tokens: 2_000, completion_tokens: 50 }
  let v = await direct(() => ({ response: 'Welcome.', usage }))
  let input = { messages: [{ role: 'user', content: 'hello' }] }
  assertEquals(await v.run({ model: FLASH, input }), {
    status: 200,
    said: { response: 'Welcome.', usage },
  })
  assertEquals(v.asked, [{
    model: FLASH,
    input: { ...input, max_tokens: 4096 },
    options: undefined,
  }])
  let cost = weigh({ input: 0.15, cached: 0.03, output: 0.5 }, {
    input_tokens: 2_000,
    output_tokens: 50,
  })
  assertAlmostEquals((await v.spent()).meter!.models, cost)
  // A release not previously requested goes straight to its provider.
  assertEquals(
    (await v.run({ model: '@cf/example/new-release', input })).status,
    200,
  )
  assertEquals(v.asked.length, 2)
})

test('./api/ai/run answers a chat name apps already use from OpenAI, at its rate, and the rest from Workers AI', async () => {
  let posted: Request[] = []
  let completion = {
    choices: [{ message: { role: 'assistant', content: 'Welcome.' } }],
    usage: { prompt_tokens: 2_000, completion_tokens: 50 },
  }
  let v = await direct(() => ({ response: 'from Workers AI' }), {
    env: {
      OPENAI_MODELS_KEY: 'models-key',
      MODEL_FETCH: (input, init) => {
        let req = new Request(input, init)
        if (req.method == 'POST') posted.push(req)
        return Promise.resolve(
          req.method == 'POST' ? Response.json(completion) : new Response(
            req.url.includes('openai.com')
              ? '- 1,050,000 context window'
              : 'Context Window | 100,000 tokens\nUnit Pricing | $0.15 per M input tokens, $0.5 per M output tokens',
          ),
        )
      },
    },
  })
  let messages = [{ role: 'user', content: 'hello' }]
  assertEquals(
    await v.run({
      model: '@cf/zai-org/glm-5.3-flash',
      input: { messages, max_tokens: 400, temperature: 0.2 },
    }),
    { status: 200, said: { ...completion, response: 'Welcome.' } },
  )
  assertEquals(v.asked, [])
  assertEquals(
    posted.map((r) => [r.url, r.headers.get('authorization')]),
    [['https://api.openai.com/v1/chat/completions', 'Bearer models-key']],
  )
  assertEquals(await posted[0].json(), {
    model: 'gpt-6-luna',
    messages,
    reasoning_effort: 'none',
    max_completion_tokens: 400,
  })
  // Usage does not say how much was cached, so allow the default write rate.
  let price = listPrice('gpt-6-luna')!
  let cost = (2_000 * price.cache_write! + 50 * price.output) / 1e6
  assertAlmostEquals((await v.spent()).meter!.models, cost)
  assertEquals(
    (await v.run({ model: '@cf/example/new-release', input: { messages } }))
      .said,
    { response: 'from Workers AI' },
  )
  assertEquals(posted.length, 1)
})

test('./api/ai/run answers embeddings and bills their published input-only rate', async () => {
  let answer = {
    shape: [1, 3],
    data: [[0.1, 0.2, 0.3]],
    usage: { prompt_tokens: 3 },
  }
  let v = await direct(() => answer, {
    env: {
      MODEL_FETCH: () =>
        Promise.resolve(
          new Response(
            'Text Embeddings • Qwen\nContext Window | 8,192 tokens\n$0.0118 per M input tokens',
          ),
        ),
    },
  })
  assertEquals(
    await v.run({
      model: '@cf/baai/bge-m3',
      input: { text: ['hello'] },
    }),
    {
      status: 200,
      said: answer,
    },
  )
  assertEquals(v.asked.length, 1)
  assertAlmostEquals((await v.spent()).meter!.models, 0.0118 * 3 / 1_000_000)
})

test('./api/ai/run returns classifications and holds their input cost without a context window', async () => {
  let model = '@cf/huggingface/distilbert-sst-2-int8'
  let input = { text: 'I love this notebook.' }
  let answer = [{ label: 'POSITIVE', score: 0.99 }]
  let rate = 0.0263
  // The provider returns labels but no usage, so the reserved bound settles.
  let cost = promptBound(input, Infinity) * rate / 1_000_000
  let v = await direct(() => answer, {
    models: MONTH - 1.5 * cost,
    env: {
      MODEL_FETCH: () =>
        Promise.resolve(
          new Response(`Text Classification • Hugging Face
| Unit Pricing | $${rate} per M input tokens |`),
        ),
    },
  })
  cleanup(v.close)
  for (
    let invalid of [{ text: '' }, { text: [input.text] }, {
      ...input,
      requests: [input],
    }]
  ) {
    assertEquals((await v.run({ model, input: invalid })).status, 400)
  }
  assertEquals(v.asked, [])
  assertEquals(await v.run({ model, input }), { status: 200, said: answer })
  assertAlmostEquals(
    await sourceTotal(v.env, (await v.spent()).eid, 'workers-ai'),
    cost,
    0.0000005,
  )
  assertEquals((await v.run({ model, input })).status, 429)
  assertEquals(v.asked, [{ model, input, options: undefined }])
})

let RESNET = '@cf/microsoft/resnet-50'
let resnetPage = (units: string) =>
  `# resnet-50

Image Classification • Microsoft

| Model Info | |
| --- | --- |
| Unit Pricing | ${units} |`

test('./api/ai/run classifies one image and charges the published per-request rate', async () => {
  // Deliberately different from Cloudflare's current rate: use the page, not
  // a baked-in price. The reply has labels, not token usage.
  let rate = 0.00000457
  let input = { image: [255, 216, 255, 217] }
  let answer = [{ label: 'bicycle', score: 0.99 }]
  let v = await direct(() => answer, {
    models: MONTH - 1.5 * rate,
    env: {
      MODEL_FETCH: (url) =>
        Promise.resolve(
          new Response(
            String(url).endsWith('/resnet-50/index.md')
              ? resnetPage(`$${rate.toFixed(8)} per inference request`)
              : 'Text Embeddings • Qwen\n$0 per M input tokens',
          ),
        ),
    },
  })
  cleanup(v.close)
  for (
    let invalid of [
      {},
      { image: [] },
      { image: [[255], [216]] },
      { image: [256] },
      { image: [0.5] },
      { ...input, requests: [input] },
      { ...input, n: 2 },
    ]
  ) {
    let bad = await v.run({ model: RESNET, input: invalid })
    assertEquals(bad.status, 400)
    assertEquals(bad.said.error.code, 'bad_request')
  }
  assertEquals(v.asked, [])
  assertAlmostEquals((await v.spent()).meter!.models, MONTH - 1.5 * rate, 1e-9)
  assertEquals(await v.run({ model: RESNET, input }), {
    status: 200,
    said: answer,
  })
  assertAlmostEquals((await v.spent()).meter!.models, MONTH - 0.5 * rate, 1e-9)
  assertAlmostEquals(
    await sourceTotal(v.env, (await v.spent()).eid, 'workers-ai'),
    rate,
    0.0000005,
  )
  assertEquals((await v.run({ model: RESNET, input })).status, 429)
  assertEquals(v.asked, [{ model: RESNET, input, options: undefined }])
})

test('./api/ai/run returns speech bytes and charges for the submitted text', async () => {
  let audio = Uint8Array.of(0x49, 0x44, 0x33)
  let cost = 0.03
  let v = await direct(
    () => new Response(audio, { headers: { 'content-type': 'audio/mpeg' } }),
    {
      models: MONTH - 1.5 * cost,
      env: {
        MODEL_FETCH: () =>
          Promise.resolve(
            new Response(
              'Text-to-Speech • Deepgram\n| Unit Pricing | $0.03 per 1k characters |',
            ),
          ),
      },
    },
  )
  cleanup(v.close)
  let model = '@cf/deepgram/aura-2-en'
  let input = { text: 'Hello '.repeat(166) + 'word', speaker: 'luna' }
  let res = await v.runRaw({ model, input })
  assertEquals(res.status, 200)
  assertEquals(res.headers.get('content-type'), 'audio/mpeg')
  assertEquals(new Uint8Array(await res.arrayBuffer()), audio)
  assertAlmostEquals((await v.spent()).meter!.models, MONTH - 0.5 * cost)
  assertAlmostEquals(
    await sourceTotal(v.env, (await v.spent()).eid, 'workers-ai'),
    cost,
  )
  assertEquals((await v.run({ model, input })).status, 429)
  assertEquals(v.asked, [{
    model,
    input,
    options: { returnRawResponse: true },
  }])
})

for (let lang of [undefined, 'es']) {
  test(`./api/ai/run keeps the retired MeloTTS request and reply (${lang ?? 'default'})`, async () => {
    let audio = Uint8Array.of(0x49, 0x44, 0x33)
    let model = '@cf/myshell-ai/melotts'
    let slug = `aura-2-${lang ?? 'en'}`
    let replacement = `@cf/deepgram/${slug}`
    let cost = 0.03
    let pages: string[] = []
    let v = await direct(
      () =>
        lang == 'es'
          ? new Blob([audio]).stream()
          : new Response(audio, { headers: { 'content-type': 'audio/mpeg' } }),
      {
        models: MONTH - 1.5 * cost,
        env: {
          MODEL_FETCH: (url) => {
            let page = new URL(String(url)).pathname
            pages.push(page)
            return Promise.resolve(
              new Response(
                page.endsWith('/melotts/index.md')
                  ? 'Text-to-Speech • MyShell\n| Unit Pricing | $0.000205 per audio minute |'
                  : 'Text-to-Speech • Deepgram\n| Unit Pricing | $0.03 per 1k characters |',
              ),
            )
          },
        },
      },
    )
    cleanup(v.close)
    let prompt = 'Hola. '.repeat(166) + 'Hola'
    let input = { prompt, lang }
    assertEquals(await v.run({ model, input }), {
      status: 200,
      said: { audio: 'SUQz' },
    })
    assertAlmostEquals(
      await sourceTotal(v.env, (await v.spent()).eid, 'workers-ai'),
      cost,
    )
    for (
      let invalid of [{ prompt, lang: 'fr' }, { prompt, lang: ['en'] }, {
        prompt: '',
        lang,
      }]
    ) {
      let { status, said } = await v.run({ model, input: invalid })
      assertEquals([status, said.error.code], [400, 'bad_request'])
    }
    assertEquals((await v.run({ model, input })).status, 429)
    assertEquals(pages, [`/workers-ai/models/${slug}/index.md`])
    assertEquals(v.asked, [{
      model: replacement,
      input: { text: prompt, encoding: 'mp3' },
      options: { returnRawResponse: true },
    }])
  })
}

test('./api/ai/run does not buy replacement speech without a character price', async () => {
  let v = await direct(() => {
    throw new Error('must not run')
  }, {
    env: {
      MODEL_FETCH: () =>
        Promise.resolve(
          new Response(
            'Text-to-Speech • Deepgram\n| Unit Pricing | $0.15 per M input tokens, $0.5 per M output tokens |',
          ),
        ),
    },
  })
  cleanup(v.close)
  let { status, said } = await v.run({
    model: '@cf/myshell-ai/melotts',
    input: { prompt: 'Hello.' },
  })
  assertEquals([status, said.error.code], [400, 'model'])
  assertEquals(v.asked, [])
  assertEquals((await v.spent()).meter?.models ?? 0, 0)
})

let SCHNELL = '@cf/black-forest-labs/flux-1-schnell'
// The image tariff is published in Cloudflare's platform pricing Markdown, not
// as input/output token rates on the model page.
let imagePricing = `## Image model pricing

| Model | Price in Tokens | Price in Neurons |
| --- | --- | --- |
| @cf/black-forest-labs/flux-1-schnell | $0.0000528 per 512x512 tile <br> $0.0001056 per step | 4.80 neurons per 512x512 tile <br> 9.60 neurons per step |
| @cf/leonardo/lucid-origin | $0.006996 per 512x512 tile <br> $0.000132 per step | 636.00 neurons per 512x512 tile <br> 12.00 neurons per step |`

test('./api/ai/run returns a FLUX.1 Schnell image and meters its tiles and steps', async () => {
  // The start of a JPEG with a 1024×1024 frame, enough to read the size.
  let answer = {
    image: btoa('\xff\xd8\xff\xc0\x00\x11\x08\x04\x00\x04\x00\x03'),
  }
  let cost = 0.0019008 // 4 tiles × ($0.0000528 + 4 steps × $0.0001056)
  let v = await direct(() => answer, {
    models: MONTH - 1.5 * cost,
    env: {
      MODEL_FETCH: (url) => {
        assertEquals(
          new URL(String(url)).pathname,
          '/workers-ai/platform/pricing/index.md',
        )
        return Promise.resolve(new Response(imagePricing))
      },
    },
  })
  cleanup(v.close)
  let input = { prompt: 'A red bicycle' }
  for (let fields of [{ steps: 9 }, { n: 2 }, { width: 2048 }, { seed: 9 }]) {
    let bad = await v.run({ model: SCHNELL, input: { ...input, ...fields } })
    assertEquals(bad.status, 400)
    assertEquals(bad.said.error.code, 'bad_request')
  }
  assertEquals(
    (await v.run({ model: SCHNELL, input: { ...input, steps: 8 } })).status,
    429,
  )
  assertEquals(v.asked, [])
  assertEquals(await v.run({ model: SCHNELL, input }), {
    status: 200,
    said: answer,
  })
  assertEquals(v.asked, [{
    model: SCHNELL,
    input: { ...input, steps: 4 },
    options: undefined,
  }])
  assertAlmostEquals((await v.spent()).meter!.models, MONTH - 0.5 * cost)
  assertAlmostEquals(
    await sourceTotal(v.env, (await v.spent()).eid, 'workers-ai'),
    0.001901, // The usage trend rounds to millionths of a dollar.
  )
})

test('./api/ai/run settles FLUX.1 Schnell at the returned size and current rates', async () => {
  // Quote for four tiles; the binding returns a one-tile image this time.
  let answer = {
    image: btoa('\xff\xd8\xff\xc0\x00\x11\x08\x02\x00\x02\x00\x03'),
  }
  let v = await direct(() => answer, {
    env: {
      MODEL_FETCH: () =>
        Promise.resolve(
          new Response(
            imagePricing.replace('$0.0000528', '$0.001').replace(
              '$0.0001056',
              '$0.002',
            ),
          ),
        ),
    },
  })
  cleanup(v.close)
  let input = { prompt: 'A red bicycle', steps: 2 }
  assertEquals(await v.run({ model: SCHNELL, input }), {
    status: 200,
    said: answer,
  })
  assertEquals(v.asked, [{ model: SCHNELL, input, options: undefined }])
  assertAlmostEquals((await v.spent()).meter!.models, 0.005)
})

test('./api/ai/run keeps the FLUX.1 Schnell quote if the provider reply cannot be measured', async () => {
  let v = await direct(() => ({ image: 'not an image' }), {
    env: { MODEL_FETCH: () => Promise.resolve(new Response(imagePricing)) },
  })
  cleanup(v.close)
  let { status, said } = await v.run({
    model: SCHNELL,
    input: { prompt: 'A red bicycle' },
  })
  assertEquals(status, 502)
  assertEquals(said.error.code, 'model_failed')
  assertEquals(v.asked.length, 1)
  assertAlmostEquals((await v.spent()).meter!.models, 0.0019008)
})

test('./api/ai/run never generates a FLUX.1 Schnell image without its own published rate', async () => {
  let v = await direct(() => ({ image: 'must not run' }), {
    env: {
      MODEL_FETCH: () =>
        Promise.resolve(
          new Response(
            imagePricing.replaceAll(SCHNELL, '@cf/vendor/not-schnell'),
          ),
        ),
    },
  })
  cleanup(v.close)
  let { status, said } = await v.run({
    model: SCHNELL,
    input: { prompt: 'A red bicycle' },
  })
  assertEquals(status, 400)
  assertEquals(said.error.code, 'model')
  assertEquals(v.asked, [])
  assertEquals((await v.spent()).meter?.models ?? 0, 0)
})

for (let priced of [false, true]) {
  test(`./api/ai/run checks pricing before inference (${priced ? 'fetch failed' : 'no price'})`, async () => {
    let v = await direct(() => ({ response: 'must not run' }), {
      env: {
        MODEL_FETCH: () =>
          priced
            ? Promise.reject(new Error('Docs unavailable'))
            : Promise.resolve(new Response('No published price')),
      },
    })
    let result = await v.run({
      model: '@cf/llava-hf/llava-1.5-7b-hf',
      input: {},
    })
    assertEquals(result.status, priced ? 502 : 400)
    assertEquals(v.asked, [])
    assertEquals((await v.spent()).meter?.models ?? 0, 0)
  })
}

test('./api/ai/run distinguishes a missing model from missing pricing', async () => {
  let listed = '@cf/vendor/listed'
  let unknown = '@cf/other/listed'
  let searched: (string | undefined)[] = []
  let v = await direct(() => ({ response: 'must not run' }), {
    catalogue: (params) => {
      searched.push(params?.search)
      return params?.search == '@cf/vendor/unverified'
        ? Promise.reject(new Error('Catalogue unavailable'))
        : Promise.resolve([{ name: listed }])
    },
    env: {
      MODEL_FETCH: () => Promise.resolve(new Response(null, { status: 404 })),
    },
  })
  cleanup(v.close)
  for (
    let [model, status, code] of [
      [unknown, 400, 'model'],
      [listed, 502, 'model_failed'],
      ['@cf/vendor/unverified', 502, 'model_failed'],
      ['@hf/vendor/unverified', 502, 'model_failed'],
    ] as const
  ) {
    let result = await v.run({ model, input: {} })
    assertEquals(result.status, status)
    assertEquals(result.said.error.code, code)
    assert(result.said.error.message.includes(model))
  }
  assertEquals(searched, [unknown, listed, '@cf/vendor/unverified'])
  assertEquals(v.asked, [])
  assertEquals((await v.spent()).meter?.models ?? 0, 0)
})

test('./api/ai/run refuses unpriced partner or bare model names without buying inference', async () => {
  let reports: Bundle[] = []
  let searched: (string | undefined)[] = []
  let v = await direct(() => ({ response: 'must not run' }), {
    catalogue: (params) => {
      searched.push(params?.search)
      return Promise.resolve([])
    },
    env: {
      MODEL_FETCH: () => Promise.resolve(new Response(null, { status: 404 })),
      ERRORS: { send: (rows) => (reports.push(...rows), Promise.resolve()) },
    },
  })
  cleanup(v.close)
  for (
    let model of [
      'facebook/bart-large-cnn',
      'gpt-6-luna',
      'meta/llama-3.1-8b-instruct',
      'meta/llama-3.1-8b-instruct',
      'mistral/mistral-7b-instruct-v0.1',
      'qwen/qwen1.5-14b-chat-awq',
      'zzz/not-a-model',
    ]
  ) {
    let { status, said } = await within(
      v.env,
      {},
      () => v.run({ model, input: {} }),
    )
    assertEquals(status, 400)
    assertEquals(said.error.code, 'model')
    assertEquals(
      said.error.message,
      `No published price for ${model}; ask another model`,
    )
  }
  assertEquals(searched, [])
  assertEquals(reports.filter((r) => r.exception), [])
  assertEquals(v.asked, [])
  assertEquals((await v.spent()).meter?.models ?? 0, 0)
})

test('./api/ai/run shares one price lookup across concurrent and repeated calls', async () => {
  let reads = 0
  let v = await direct(() => {
    assertEquals(reads, 1)
    return {
      response: 'hello',
      usage: { input_tokens: 1000, output_tokens: 100 },
    }
  }, {
    env: {
      MODEL_FETCH: () => {
        reads++
        return Promise.resolve(
          new Response(
            'Context Window | 10,000 tokens\n$1 per M input tokens, $2 per M output tokens',
          ),
        )
      },
    },
  })
  let run = () => v.run({ model: FLASH, input: {} })
  assertEquals((await Promise.all([run(), run()])).map((r) => r.status), [
    200,
    200,
  ])
  assertEquals((await run()).status, 200)
  assertEquals(reads, 1)
  assertAlmostEquals((await v.spent()).meter!.models, 0.0036)
})

test('./api/ai/run waits for current pricing before reserving and purchasing inference', async () => {
  let reads = 0
  let finish!: (response: Response) => void
  let page = new Promise<Response>((resolve) => finish = resolve)
  let v = await direct(() => ({
    response: 'hello',
    usage: { input_tokens: 1000, output_tokens: 100 },
  }), { env: { MODEL_FETCH: () => (reads++, page) } })
  let graph = metaOf(
    appStore(v.env.STORE, (await v.dir.space('ada'))!, v.app, v.env),
    KERNEL,
  )
  let eid = identityEid('model', [FLASH])
  await graph.apply([{
    entity: { eid },
    model: { name: FLASH, offered: true, context: 10000 },
    price: { input: 1, output: 2 },
  }])
  let result = v.run({ model: FLASH, input: {} })
  await until(() => reads == 1, { label: 'current model pricing' })
  assertEquals(v.asked, [])
  finish(
    new Response(
      'Context Window | 10,000 tokens\n$3 per M input tokens, $4 per M output tokens',
    ),
  )
  assertEquals((await result).status, 200)
  assertAlmostEquals((await v.spent()).meter!.models, 0.0034)
  assertEquals((await graph.query(q`.entity.eid=${eid}&.price`))[0].price, {
    input: 3,
    output: 4,
  })
  assertEquals((await v.run({ model: FLASH, input: {} })).status, 200)
  assertEquals(reads, 1)
  assertAlmostEquals((await v.spent()).meter!.models, 0.0068)
})

test('./api/ai/run refuses unavailable current pricing before purchasing inference', async () => {
  let reports: Bundle[] = [], reads = 0
  let v = await direct(() => ({ response: 'must not run' }), {
    env: {
      MODEL_FETCH: () => {
        reads++
        return Promise.reject(new Error('Price refresh unavailable'))
      },
      ERRORS: { send: (rows) => (reports.push(...rows), Promise.resolve()) },
    },
  })
  let graph = metaOf(
    appStore(v.env.STORE, (await v.dir.space('ada'))!, v.app, v.env),
    KERNEL,
  )
  let eid = identityEid('model', [FLASH])
  await graph.apply([{
    entity: { eid },
    model: { name: FLASH, context: 10000 },
    price: { input: 1, output: 2 },
  }])
  let result = await within(
    v.env,
    {},
    () => v.run({ model: FLASH, input: {} }),
  )
  assertEquals(result.status, 502)
  assertEquals(v.asked, [])
  assertEquals((await v.spent()).meter?.models ?? 0, 0)
  // The tracker counts the outage, and opens its bug only once it lasts.
  assertEquals(reads, 3)
  assertEquals(
    reports.flatMap((r) => r.error ? [(r.error as Comp).level] : []),
    ['warning'],
  )
})

test('./api/ai/run reports an unpriced model once and never purchases inference', async () => {
  let reports: Bundle[] = []
  let v = await direct(() => ({ response: 'must not run' }), {
    env: {
      MODEL_FETCH: () => Promise.resolve(new Response('No published price')),
      ERRORS: { send: (rows) => (reports.push(...rows), Promise.resolve()) },
    },
  })
  let models = ['@cf/llava-hf/llava-1.5-7b-hf', FLASH, RESNET]
  for (let model of models) {
    let input = model == RESNET ? { image: [255, 216, 255, 217] } : {}
    for (let n = 0; n < 2; n++) {
      let result = await within(v.env, {}, () => v.run({ model, input }))
      assertEquals(result.status, 400)
      assertEquals(result.said.error.code, 'model')
    }
  }
  let errors = reports.filter((r) => r.exception)
  assertEquals(
    errors.map((r) => (r.error as Comp).tags).map((t) => (t as Comp).model),
    models,
  )
  assertEquals(v.asked, [])
  assertEquals((await v.spent()).meter?.models ?? 0, 0)
})

test('./api/ai/run answers a visitor only where the app opens its models', async () => {
  let body = { model: JEV, input: { prompt: 'hi' } }
  let answer = () => ({ response: 'hello' })
  let shut = await direct(answer, { access: 'open' })
  await shut.dir.stamp({ entities: [{ entity: { eid: BOB }, person: {} }] })
  assertEquals((await shut.run(body, null)).status, 401)
  assertEquals((await shut.run(body, BOB)).status, 403)
  assertEquals(shut.asked.length, 0)
  let open = await vale(answer, {
    access: 'open',
    manifest: { models: 'open' },
  })
  await open.dir.stamp({ entities: [{ entity: { eid: BOB }, person: {} }] })
  assertEquals((await open.run(body, null)).status, 200)
  assertEquals((await open.run(body, BOB)).status, 200)
  // Opening the models opens them to whoever may write, and no further.
  let read = await vale(answer, {
    access: 'public',
    manifest: { models: 'open' },
  })
  await read.dir.stamp({ entities: [{ entity: { eid: BOB }, person: {} }] })
  assertEquals((await read.run(body, BOB)).status, 403)
})

test('./api/ai/run carries affinity through its metered binding', async () => {
  let p = await direct(() => ({
    response: 'ok',
    usage: {
      input_tokens: 1000,
      output_tokens: 10,
      input_tokens_details: { cached_tokens: 900 },
    },
  }))
  await p.run({ model: FLASH, input: {}, session_id: 'chat-body' })
  assertEquals(p.asked.at(-1)?.options, {
    extraHeaders: { 'x-session-affinity': 'chat-body' },
  })
  await p.run({ model: FLASH, input: {}, session_id: 'chat-body' }, ADA, {
    'x-session-affinity': 'chat-header',
  })
  assertEquals(p.asked.at(-1)?.options, {
    extraHeaders: { 'x-session-affinity': 'chat-header' },
  })
  await p.run({ model: FLASH, input: {} })
  assertEquals(p.asked.at(-1)?.options, undefined)
  let cost = weigh({ input: 0.15, cached: 0.03, output: 0.5 }, {
    input_tokens: 3000,
    output_tokens: 30,
    cached_tokens: 2700,
  })
  assertAlmostEquals((await p.spent()).meter!.models, cost)
  assertAlmostEquals(
    await sourceTotal(p.env, (await p.spent()).eid, 'workers-ai'),
    cost,
  )
})

test('raw Workers AI audio debits its tariff once and refuses at the space limit', async () => {
  let v = await direct(() => ({ audio: 'https://media.example/song.mp3' }), {
    models: MONTH - 0.15,
  })
  let raw = workersAi(v.env.AI!, {
    media: { store: artifactStore(memoryBlobs()) },
    fetch: () =>
      Promise.resolve(
        new Response(
          new Uint8Array([
            0xff,
            0xfb,
            0x90,
            0x64,
            ...new Array(413).fill(0),
          ]),
        ),
      ),
  })
  let model = accounted(v.env, (dir) => dir.space('ada'), raw)
  let req = {
    model: 'minimax/music-2.6',
    input: { is_instrumental: true },
    items: [{ kind: 'user' as const, text: 'A quiet tune' }],
    tools: [],
  }
  let reply = await model(req)
  assertEquals(reply.cost, 0.15)
  assertEquals(reply.costReported, false)
  assertEquals(reply.artifacts?.[0].media_type, 'audio/mpeg')
  assertAlmostEquals((await v.spent()).meter!.models, MONTH)
  await assertRejects(() => model(req), ModelError)
  assertEquals(v.asked.length, 1)
})

test('accounting preserves provider continuation metadata and passes requests whole', async () => {
  let v = await direct(() => ({}))
  let raw: Model = Object.assign((req: Parameters<Model>[0]) => {
    assertEquals(req.anchor, 'prior')
    req.onText?.({ index: 0, text: 'hello' })
    return Promise.resolve({
      id: 'reply',
      model: req.model,
      items: [],
      cost: 0,
    })
  }, {
    mark: () => ({ openrouter: { response_id: 'reply' } }),
    anchor: () => 'prior',
    vocab: { $defs: {} },
    info: () =>
      Promise.resolve({
        name: 'fixture',
        context: 0,
        price: { input: 0, output: 0 },
      }),
  })
  let model = accounted(v.env, (dir) => dir.space('ada'), raw)
  assertEquals(model.mark, raw.mark)
  assertEquals(model.anchor, raw.anchor)
  assertEquals(model.vocab, raw.vocab)
  let text = ''
  await model({
    model: 'fixture',
    items: [],
    tools: [],
    anchor: 'prior',
    onText: (delta) => text += delta.text,
  })
  assertEquals(text, 'hello')
})

test('raw partner calls carry configured gateway and affinity through the meter', async () => {
  let p = await direct(() => ({
    response: 'ok',
    usage: { prompt_tokens: 10, completion_tokens: 1 },
  }), { env: { AI_GATEWAY: 'music' } })
  await p.run({ model: 'typesafe/jev', input: {}, session_id: 'pilot' })
  assertEquals(p.asked.at(-1)?.options, {
    gateway: { id: 'music' },
    extraHeaders: { 'x-session-affinity': 'pilot' },
  })
})

// Recovery accounts an already generated recording, including one attached
// locally after a download failure. It never asks a provider to generate.
test('original media debit is atomic once across concurrent and repeated recovery', async () => {
  let v = await direct(() => {
    throw new Error('No paid calls')
  })
  let space = (await v.dir.space('ada'))!
  let call = crypto.randomUUID()
  await Promise.all(
    [1, 2, 3].map(() =>
      countedMedia({ STORE: v.env.STORE }, space, call, 0.45, true, {
        source: 'openai',
      })
    ),
  )
  await countedMedia({ STORE: v.env.STORE }, space, call, 0.45, true, {
    source: 'openai',
  })
  assertAlmostEquals((await v.spent()).meter!.models, 0.45)
  assertAlmostEquals(await sourceTotal(v.env, space.eid, 'openai'), 0.45)
  assertEquals(v.asked, [])
})

// An ask whose generation left no receipt has nothing to recover: the app
// that asks hears so, and no defect is filed for it.
test('recovery door answers a call with nothing to recover as not found', async () => {
  let reports: Bundle[] = []
  let v = await vale(() => {
    throw new Error('No generation')
  }, {
    env: {
      VAULT: d1() as unknown as D1Like,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(5))),
      ERRORS: { send: (rows) => (reports.push(...rows), Promise.resolve()) },
    },
  })
  cleanup(v.close)
  let session = crypto.randomUUID(), call = crypto.randomUUID()
  assertEquals(
    (await v.send('/apply', [
      { entity: { eid: session }, session: {} },
      { entity: { eid: call }, entry: { session, seq: 1 }, ask: {} },
    ])).status,
    200,
  )
  let recover = async (call: string) =>
    apps.fetch(
      visit('/vale/api/ai/recover', {
        method: 'POST',
        headers: { cookie: await signedIn(ADA) },
        body: JSON.stringify({ call }),
      }),
      v.env,
    )
  let answer = await recover(call)
  assertEquals(answer.status, 404)
  assertEquals((await answer.json()).code, 'media_missing')
  assertEquals((await recover(crypto.randomUUID())).status, 404)
  assertEquals(reports.filter((r) => r.exception), [])
  assertEquals(v.asked, [])
})

test('recovery door accounts an existing attachment without download or generation', async () => {
  let v = await vale(() => {
    throw new Error('No generation')
  }, {
    env: {
      VAULT: d1() as unknown as D1Like,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(4))),
    },
  })
  let session = crypto.randomUUID(), call = crypto.randomUUID()
  let space = (await v.dir.space('ada'))!
  let app = (await v.dir.app(space, 'vale'))!
  let store = mediaReceipts(
    records<MediaRecord>(
      {
        apply: (bundles) =>
          appMeta({ STORE: v.env.STORE }).apply(bundles, KERNEL),
      },
      vaultOf(v.env),
      'generated-media:' + app.eid + ':',
    ),
    objectBlobs(v.env.BLOBS, receiptPrefix(app)),
  )
  await store.save({
    call,
    id: 'attached',
    provider: 'openai',
    model: 'fixture',
    input: {},
    response: {},
    cost: 0.45,
  })
  let artifact = crypto.randomUUID()
  assertEquals(
    (await v.send('/apply', [
      { entity: { eid: session }, session: {} },
      {
        entity: { eid: call },
        entry: { session, seq: 1 },
        ask: {},
        cost: { dollars: 0.45, reported: true },
        attempt: { state: 'completed' },
      },
      {
        entity: { eid: artifact },
        artifact: {
          address: 'fixture-artifact',
          media_type: 'audio/mpeg',
          size: 576,
        },
      },
      {
        entity: { eid: crypto.randomUUID() },
        entry: { session, seq: 2 },
        attachment: { artifact },
        output: { source: call },
        content: { body: 'Fixture already recovered' },
      },
    ])).status,
    200,
  )
  let post = (person: string | null = ADA) =>
    apps.fetch(
      visit('/vale/api/ai/recover', {
        method: 'POST',
        headers: person ? { cookie: '' } : {},
        body: JSON.stringify({ call }),
      }),
      v.env,
    )
  // Anonymous callers cannot debit or recover another account's recordings.
  assertEquals((await post(null)).status, 401)
  let recover = async () =>
    apps.fetch(
      visit('/vale/api/ai/recover', {
        method: 'POST',
        headers: { cookie: await signedIn(ADA) },
        body: JSON.stringify({ call }),
      }),
      v.env,
    )
  assertEquals((await recover()).status, 200)
  assertEquals((await recover()).status, 200)
  assertAlmostEquals((await v.spent()).meter!.models, 0.45)
  assertAlmostEquals(await sourceTotal(v.env, space.eid, 'openai'), 0.45)
  assertEquals(v.asked, [])
  // A receipt without delivered artifacts must use the adapter that recorded it.
  let original = crypto.randomUUID()
  let bytes = new Uint8Array(576)
  bytes.set([255, 251, 180, 0])
  await store.save({
    call: original,
    id: 'or-generation',
    provider: 'openrouter',
    model: 'speech',
    input: {},
    cost: 0.04,
    response: {
      kind: 'speech',
      reply: { id: 'or-generation', model: 'speech', items: [] },
      audio: btoa(String.fromCharCode(...bytes)),
      mediaType: 'audio/mpeg',
      images: [],
      lookupCost: false,
    },
  })
  assertEquals(
    (await v.send('/apply', [{
      entity: { eid: original },
      entry: { session, seq: 3 },
      ask: {},
    }])).status,
    200,
  )
  call = original
  assertEquals((await recover()).status, 200)
  assertEquals(
    (await v.read(`.output.source=${original}&.attachment`)).length,
    1,
  )
  assertAlmostEquals((await v.spent()).meter!.models, 0.49)
  assertAlmostEquals(await sourceTotal(v.env, space.eid, 'openrouter'), 0.04)
  assertEquals(v.asked, [])
})

test('accounted recovery preserves cost and never debits a second time', async () => {
  let v = await direct(() => {
    throw new Error('No generation')
  })
  let call = crypto.randomUUID()
  let raw: Model = Object.assign(
    () => Promise.reject(new Error('No generation')),
    {
      recover: () =>
        Promise.resolve({
          id: 'same',
          model: 'fixture',
          items: [],
          cost: 0.45,
          costReported: true,
        }),
    },
  )
  let model = accounted(v.env, (dir) => dir.space('ada'), raw)
  assertEquals((await model.recover!(call)).cost, 0.45)
  await model.recover!(call)
  assertAlmostEquals((await v.spent()).meter!.models, 0.45)
  assertEquals(v.asked, [])
})
