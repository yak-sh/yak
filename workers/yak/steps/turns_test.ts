// An app's model turns, claimed by yak-steps and run by the kernel over the
// store's door: each asked of the model once, whoever else is asked to run it
// and wherever an earlier run was cut.
import type { Event } from '@yaks/effects'
import { effectEid } from '@yaks/effects/invocation'
import type { Bundle, Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { modelToolEid } from '@yaks/builders/model'
import type { AppAbout } from '@yaks/platform/app-letters'
import { consentEid } from '@yaks/phone'
import { cleanup, clock, equal, test, until } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { d1 } from '../../../packages/d1/testing.ts'
import type { D1Like } from '@yaks/d1'
import { vale } from '../testing.ts'
import { relayDoor } from '../relay-door.ts'

let FLASH = '@cf/deepseek-ai/deepseek-v4.1-flash-1017'
let using = {
  model: FLASH,
  provider: identityEid('provider', ['workers-ai']),
}
let line = (session: string, more: Record<string, unknown> = {}): Bundle => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session },
  content: { body: 'Hello' },
  ...more,
})

test('a turn another kernel isolate is running is asked of the model once', async () => {
  let answer = Promise.withResolvers<{ response: string }>()
  let heard = new Set<string>()
  let v = await vale(() => answer.promise, {
    steps: (effect) => void heard.add(effect),
  })
  cleanup(v.close)
  let s = crypto.randomUUID()
  let sent = await v.send('/apply', [
    { entity: { eid: s }, session: {} },
    line(s, { using }),
  ])
  equal(sent.status, 200, await sent.text())
  await until(() => v.asked.length, { label: 'the turn under way' })
  // Each relayed run has a graph and a lease holder of its own, as one in
  // another isolate does.
  let over = false
  let second = relayDoor(v.env).effectFor(
    { store: 'ada/vale', app: v.app.eid, preview: null } as AppAbout,
    'session_run',
    {
      kind: 'created',
      entity: { eid: s },
      name: 'session',
      at: new Date().toISOString(),
    } as Event,
    true,
  ).finally(() => over = true)
  await new Promise((done) => setTimeout(done, 400))
  equal([v.asked.length, over], [1, false])
  answer.resolve({ response: 'Welcome.' })
  equal((await second).error, undefined)
  await v.settled()
  equal(v.asked.length, 1)
  let replies = await v.read(`.entry.session=${s}&.output&*`)
  equal(replies.map((r) => (r.content as Comp).body), ['Welcome.'])
  equal(heard.has('session_input') || heard.has('session_run'), true)
})

test('a turn cut off after it was sent is not asked of the model again', async () => {
  let heard = new Set<string>()
  let v = await vale(() => ({ response: 'Welcome.' }), {
    steps: (effect) => void heard.add(effect),
    // Recovering an ask reads the keys its provider was reached with.
    env: {
      VAULT: d1() as unknown as D1Like,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(3))),
    },
  })
  cleanup(v.close)
  let s = crypto.randomUUID()
  await v.send('/apply', [
    { entity: { eid: s }, session: {} },
    line(s, { using }),
  ])
  await v.settled()
  equal(v.asked.length, 1)
  let [first] = await v.read(`.entry.session=${s}&.ask&*`)
  // What a run whose isolate ended mid-request leaves: an ask still in flight.
  let next = line(s), cut = crypto.randomUUID()
  let left = await v.kernel('/apply', [next, {
    entity: { eid: cut },
    entry: { session: s },
    ask: { to: (first.ask as Comp).to, through: next.entity.eid },
    using: first.using,
    attempt: { by: crypto.randomUUID() },
  }])
  equal(left.status, 200, await left.text())
  await v.settled()
  equal(v.asked.length, 1)
  let [ask] = await v.read(`.entity.eid=${cut}&*`)
  equal((ask.interrupted as Comp)?.code, 'restart')
  equal(
    ['session_result', 'models_install', 'builder_install']
      .filter((e) => !heard.has(e)),
    [],
  )
})

// A draft's branch of Vale's store, registered as its preview registers it.
let drafted = async (v: Awaited<ReturnType<typeof vale>>) => {
  let made = await v.kernel('/branches', {})
  equal(made.status, 201, made.ok ? '' : await made.text())
  let { branch: { id } } = await made.json()
  let link = crypto.randomUUID()
  let request = (path: string, body?: unknown, person?: string) =>
    v.socket.fetch(
      new Request(`http://store${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: {
          'x-store': 'ada/vale',
          'x-yak-app': v.app.eid,
          'x-yak-access': 'public',
          'x-yak-branch': String(id),
          'x-yak-policy': String(v.app.policy),
          // As its link signs it: the app's standing and no person.
          'x-yak-role': 'editor',
          'x-yak-via': link,
          'x-yak-kernel': '1',
          ...person ? { 'x-yak-person': person } : {},
        },
      }),
    )
  let send = async (path: string, body: unknown, person?: string) => {
    let res = await request(path, body, person)
    equal(res.status, 200, await res.text())
  }
  let read = async (q: string): Promise<Bundle[]> => {
    let res = await request(`/query?q=${encodeURIComponent(q)}&trusted=1`)
    let said = await res.text()
    equal(res.status, 200, said)
    return JSON.parse(said)
  }
  await send('/draft-runtime', {
    ...v.app,
    branch: id,
    shows: { draft: crypto.randomUUID() },
    scope: 'store',
    mount: '/vale/~draft/',
    worker: 'draft-script',
    script: 'draft-script',
  })
  return { id, request, send, read }
}

test('a signed-out draft model calls its preview worker and writes only to its branch', async () => {
  let worker: string[] = []
  let v = await vale(
    (_, n) =>
      n == 1
        ? { response: '', tool_calls: [{ name: 'spark', arguments: {} }] }
        : { response: 'The draft answered.' },
    {
      steps: () => {},
      manifest: {
        $defs: {
          spark: {
            tool: true,
            model: true,
            worker: '/service/spark',
            description: 'Suggest a premise.',
          },
        },
      },
      env: {
        DISPATCH: {
          get: (name) => ({
            fetch: (req) => {
              worker.push(name, new URL(req.url).pathname)
              return Promise.resolve(
                Response.json({ premise: 'A traveling lantern' }),
              )
            },
          }),
        },
      },
    },
  )
  cleanup(v.close)
  let draft = await drafted(v)
  let s = crypto.randomUUID()
  await draft.send('/apply', [
    { entity: { eid: s }, session: {} },
    line(s, { using, sending: { tools: ['spark'] } }),
  ])
  await v.settled()
  let q = `.entry.session=${s}&.output&*`
  equal((await draft.read(q)).map((row) => (row.content as Comp).body), [
    'The draft answered.',
  ])
  equal(worker, ['draft-script', '/vale/~draft/service/spark'])
  equal(await v.read(q), [])
  let [session] = await draft.read(`.entity.eid=${s}&.fields=session.status`)
  equal((session.session as Comp).status, 'settled')
  let [whole] = await draft.read(`.entity.eid=${s}&.session`)
  equal((whole.session as Comp).status, 'settled')
})

test('a draft runs a chain of model builders on its branch, charged to the space', async () => {
  let v = await vale(
    ({ input }) => {
      let said = JSON.stringify(input)
      let slot = said.includes('Second') ? 'two' : 'one'
      let source = /Inputs: (@\d+)/.exec(said)![1]
      return {
        response: JSON.stringify({
          outputs: [{
            slot,
            inputs: [source],
            components: { doc: { body: `drawn ${slot}` } },
          }],
        }),
        usage: { prompt_tokens: 1_000, completion_tokens: 100 },
      }
    },
    { steps: () => {} },
  )
  cleanup(v.close)
  let builder = (body: string, query: string) => ({
    entity: { eid: crypto.randomUUID() },
    content: { body },
    builder: { query, to: modelToolEid(), immediate: true },
    using,
  })
  // The released app's own builders, which the draft's branch begins with.
  equal(
    (await v.send('/apply', [
      builder('First $body', '$t .doc.title=Source, doc.body=$body'),
      builder(
        'Second $body',
        '$o .built.slot=one, built.current=true, doc.body=$body',
      ),
    ])).status,
    200,
  )
  await v.settled()
  let draft = await drafted(v)
  let paid = (await v.spent()).meter?.models ?? 0
  await draft.send('/apply', [{
    entity: { eid: crypto.randomUUID() },
    doc: { title: 'Source', body: 'go' },
  }])
  await v.settled()
  let q = '.built.slot=two, built.current=true&*'
  equal(
    (await draft.read(q)).map((row) => (row.doc as Comp).body),
    ['drawn two'],
  )
  equal(v.asked.length, 2)
  equal(((await v.spent()).meter?.models ?? 0) > paid, true)
  equal(await v.read('.built|.build|.call|.session|.entry'), [])
})

test('a draft runs its stored steps and recorded calls through its preview worker', async () => {
  let worker: string[] = [], heard: string[] = [], held: unknown[] = []
  let v = await vale(() => ({ response: 'Made.' }), {
    steps: (effect) => void heard.push(effect),
    manifest: {
      $defs: {
        sketch: { component: true, type: 'object', properties: {} },
        keep: {
          tool: true,
          worker: '/studio/keep',
          floor: 'editor',
          description: 'Keep a drawing.',
          input: { sketch: { type: 'string' } },
        },
      },
    },
    env: {
      DISPATCH: {
        get: (name, _args, options) => ({
          fetch: (req) => {
            held.push(options?.outbound?.CALLER?.reads)
            worker.push(name, new URL(req.url).pathname)
            return Promise.resolve(Response.json({ kept: true }))
          },
        }),
      },
    },
  })
  cleanup(v.close)
  // The released app's own step, which the draft's branch begins with.
  let sent = await v.send('/apply', [{
    entity: { eid: crypto.randomUUID() },
    step: {
      match: '$s .sketch',
      write: [{
        entity: { eid: '$c' },
        call: { to: toolEid('keep'), args: { sketch: '$s' } },
      }],
    },
  }])
  equal(sent.status, 200, await sent.text())
  await v.settled()
  let draft = await drafted(v)
  worker.length = heard.length = 0
  let sketch = crypto.randomUUID()
  await draft.send('/apply', [
    { entity: { eid: sketch }, sketch: {} },
  ])
  await v.settled()
  equal(worker, ['draft-script', '/vale/~draft/studio/keep'])
  equal(heard.includes('step_run'), true)
  equal(await draft.read('.step_due'), [])

  let call = crypto.randomUUID()
  await draft.send('/apply', [{
    entity: { eid: call },
    call: { to: toolEid('keep'), args: { sketch } },
  }])
  await v.settled()
  equal(worker.length, 4)
  // Its calls out only read through the app's connections.
  equal(held, [true, true])
  equal((await draft.read(`.result.call=${call}`)).length, 1)
  let [output] = await draft.read(`.output.source=${call}&*`)
  equal((output.output as Comp).value, { kept: true })
  equal(await v.read('.sketch|.call|.result|.output|.step_due'), [])
})

test('a draft tells no Operator of a saved review', async () => {
  let heard: string[] = []
  let v = await vale(() => ({ response: 'Made.' }), {
    steps: (effect) => void heard.push(effect),
    manifest: { packages: ['@yaks/workflow'], $defs: {} },
  })
  cleanup(v.close)
  let draft = await drafted(v)
  let person = crypto.randomUUID()
  let task = crypto.randomUUID(), attempt = crypto.randomUUID()
  let handoff = crypto.randomUUID()
  await draft.send('/apply', [
    { entity: { eid: person }, person: {} },
    {
      entity: { eid: task },
      task: {},
      doc: { title: 'Find the record' },
      work_review: { attempt },
    },
    {
      entity: { eid: attempt },
      work_attempt: { task, outcome: 'negative' },
    },
    {
      entity: { eid: handoff },
      work_review_handoff: { attempt, prompt: 'Look at this' },
    },
  ], person)
  let [saved] = await draft.read(`.entity.eid=${attempt}&*`)
  equal((saved.created as Comp).by, person)
  await v.settled()
  equal(heard.includes('work_review_send'), true)
  // Delivered to an Operator, this would fail: its submitter has no seat.
  equal(await draft.read('.effect.handler=work_review_send'), [])
  equal(await draft.read(`.entity.eid=${handoff}&.failed`), [])
  equal(await v.read('.work_review_handoff|.work_attempt'), [])
  equal(v.asked, [])
})

test('a draft sends no letter, text or request, and leaves the live app’s queue alone', async () => {
  let rung: string[] = [], heard: string[] = []
  // The live workers never claim their runs, so the store retries its bells.
  // Keep time still while checking what the draft write rings.
  let time = clock(Date.now())
  // A worker that hears its ring and never comes for the run.
  let bell = (name: string) => ({
    fetch: () => {
      rung.push(name)
      return Promise.resolve(Response.json(null))
    },
  })
  let v = await vale(() => ({ response: 'Made.' }), {
    steps: (effect) => void heard.push(effect),
    env: {
      CLOCK: { ...time, pause: () => Promise.resolve() },
      LETTERS: bell('letters'),
      UPKEEP: bell('upkeep'),
    } as unknown as Parameters<typeof vale>[1] extends
      { env?: infer E } | undefined ? E : never,
  })
  cleanup(v.close)
  let reaching = (): Bundle[] => {
    let person = crypto.randomUUID()
    return [
      {
        entity: { eid: person },
        email: { address: `${person}@example.com` },
        phone: { number: '+12695550142' },
      },
      {
        entity: { eid: consentEid(person) },
        sms_consent: { person, consent: 'Yes.', at: '2026-12-01T00:00:00Z' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        doc: { title: 'Your book', body: 'It is ready.' },
        mail: {},
        deliver: { to: person },
      },
      {
        entity: { eid: crypto.randomUUID() },
        doc: { body: 'It is ready.' },
        text: {},
        deliver: { to: person },
      },
      {
        entity: { eid: crypto.randomUUID() },
        call: {
          to: effectEid('fetch'),
          args: {
            url: 'https://ada.yaks.app/vale/api/ai/run',
            method: 'POST',
            body: { model: 'typesafe/jev', input: { prompt: 'once' } },
          },
        },
      },
    ]
  }
  let live = await v.kernel('/apply', reaching())
  equal(live.status, 200, await live.text())
  await v.settled()
  // The live app owes each of them.
  equal([rung.includes('letters'), heard.includes('fetch')], [true, true])
  let queue = async () =>
    (await v.read('.effect.state=pending&*')).map((row) => [
      row.entity.eid,
      (row.effect as Comp).handler,
      (row.effect as Comp).attempts,
    ]).sort()
  let owed = await queue()
  equal(owed.length > 0, true)

  let draft = await drafted(v)
  await v.settled()
  rung.length = heard.length = 0
  await draft.send('/apply', reaching())
  await v.settled()
  equal([rung, heard.filter((e) => e == 'fetch')], [[], []])
  let handlers = [...new Set(owed.map(([, handler]) => String(handler)))]
  let taken = await draft.request('/effects/claim', {
    handlers,
    n: 10,
    owner: crypto.randomUUID(),
  })
  equal([taken.status, await taken.json()], [200, []])
  equal(await queue(), owed)
})
