import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { type Model, ModelError } from '@yaks/model'
import { CONTENT, ENTRY } from '@yaks/session'
import { type Behavior, grade, type Trace } from './behavior.ts'
import { USER } from './recall.ts'
import {
  attempting,
  ended,
  type Held,
  judgedBy,
  limited,
  questioned,
  rewriting,
  type Runs,
  seeded,
  stubbed,
  type Writing,
} from './attempt.ts'

let spec: Behavior = {
  tools: [{
    name: 'file_read',
    description: 'Read a file',
    parameters: { type: 'object', properties: { path: { type: 'string' } } },
    fixtures: [{ args: { path: 'guide.md' }, reply: 'Use the app kit.' }],
  }],
  require: [{
    label: 'read the guide',
    action: { tool: 'file_read', args: { path: 'guide.md' } },
  }],
  forbid: [{
    label: 'open the live account',
    action: { tool: 'account_sign_in' },
  }],
}

let entry = (eid: string, more: Partial<Bundle>): Bundle => ({
  entity: { eid },
  [ENTRY]: { session: 's' },
  ...more,
})
let call = (eid: string, name: string) =>
  entry(eid, { call: { name, args: { path: 'guide.md' } } })
let result = (of: string, more: Partial<Bundle> = {}) =>
  entry(`${of}-result`, { result: { call: of }, ...more })
let answer = (body: string, input: number) =>
  entry(body, {
    output: {},
    [CONTENT]: { body },
    usage: { input_tokens: input },
    cost: { dollars: 1, reported: true },
  })
let still: Held = { requests: 2, measured: false }

test('a fixture tool answers its fixture and refuses anything else', async () => {
  let [read] = stubbed(spec, () => Promise.resolve())
  equal(await read.run({ path: 'guide.md' }), 'Use the app kit.')
  let refused = await read.run({ path: 'other.md' }).catch((e) => e.message)
  equal(refused, 'No fixture matches these arguments')
})

test("a case's next message is said once, as its first call returns", async () => {
  let heard: string[] = []
  let [read] = stubbed({ ...spec, then: 'Add a note too.' }, (words) => {
    heard.push(words)
    return Promise.resolve()
  })
  await read.run({ path: 'guide.md' })
  await read.run({ path: 'guide.md' })
  equal(heard, ['Add a note too.'])
})

test('an attempt records its calls, refusals, reply and spend', () => {
  let said = ended(spec, still, [
    call('a', 'file_read'),
    result('a'),
    call('b', 'account_sign_in'),
    result('b', { refusal: {} }),
    answer('Read the guide.', 10),
  ], [answer('A summary.', 5)])
  let trace = said.trace as Trace
  equal(trace.actions.map((a) => [a.name, a.ok]), [
    ['file_read', true],
    ['account_sign_in', false],
  ])
  equal(grade(spec, trace), {
    missing: [],
    forbidden: ['open the live account'],
  })
  equal(said.reply, 'Read the guide.')
  equal(said.usage, { input_tokens: 15 })
  equal([said.cost, said.reported], [2, true])
})

test("a case's earlier conversation is seeded and left out of the reply", () => {
  let earlier = [{ said: 'Add women pastors.', answered: ['On it.', 'Done.'] }]
  let rows = seeded('s', earlier, 'ada')
  equal(
    rows.map((b) => [(b[CONTENT] as { body: string }).body, b.$actor?.by]),
    [['Add women pastors.', 'ada'], ['On it.', undefined], [
      'Done.',
      undefined,
    ]],
  )
  let said = ended({ ...spec, earlier }, still, [...rows, answer('Added.', 1)])
  equal(said.reply, 'Added.')
})

let req = { model: 'm', items: [], tools: [] } as unknown as Parameters<
  Model
>[0]
let answers: Model = (r) =>
  Promise.resolve({ id: '1', model: r.model, items: [] })

test('the default limit cuts an attempt short, and a case measures its own', async () => {
  let held = async (requests?: number) => {
    let l = limited({ model: answers, spec: { ...spec, requests } })
    for (let n = 0; n <= (requests ?? 6); n++) {
      await l.model(req).catch(() => {})
    }
    return [l.held.requests, l.held.measured, l.held.incomplete]
  }
  equal(await held(1), [1, true, undefined])
  equal(await held(), [6, false, 'request limit reached'])
})

test('a failure that may pass is no result: the attempt is asked again', async () => {
  let spent = new ModelError('rate_limit', "You've hit your limit")
  spent.retry = {}
  let l = limited({ model: () => Promise.reject(spent), spec })
  await l.model(req).catch(() => {})
  let thrown: unknown
  try {
    ended(spec, l.held, [])
  } catch (error) {
    thrown = error
  }
  equal(thrown, spent)
})

test('a plan with no room is no result: the attempt is asked again', async () => {
  let full = new ModelError('limit', 'No eligible account has plan capacity.')
  let l = limited({ model: () => Promise.reject(full), spec })
  await l.model(req).catch(() => {})
  let thrown: unknown
  try {
    ended(spec, l.held, [])
  } catch (error) {
    thrown = error
  }
  equal(thrown, full)
})

test('a request out of time is asked once more, then left owed', async () => {
  let held = async (late: number) => {
    let sent = 0
    let l = limited({
      model: (r) =>
        sent++ < late
          ? Promise.reject(new DOMException('too slow', 'TimeoutError'))
          : answers(r),
      spec,
    })
    await l.model(req).catch(() => {})
    return [sent, l.held.requests, l.held.incomplete, l.held.passing?.code]
  }
  equal(await held(1), [2, 1, undefined, undefined])
  equal(await held(2), [
    2,
    1,
    'the model did not answer in time',
    'transport',
  ])
})

test('a cancelled request leaves its attempt owed, not graded as a miss', async () => {
  let l = limited({
    model: () => Promise.reject(new DOMException('cancelled', 'AbortError')),
    spec,
  })
  await l.model(req).catch(() => {})
  let thrown: unknown
  try {
    ended(spec, l.held, [])
  } catch (error) {
    thrown = error
  }
  equal((thrown as ModelError)?.retry, { after: 0 })
})

// A writer that edits the persona with `old`, and cases that pass where the
// persona they wear no longer says only to answer.
let rewrite = async (old: string) => {
  let replies: string[] = []
  let attempt = async (o: Writing) => {
    let [edit] = o.more ?? []
    if (edit) {
      let args = { old, new: '' }
      let ok = await edit.run(args).then((said) => {
        replies.push(said)
        return true
      }, () => false)
      return {
        reply: 'Done.',
        trace: { actions: [{ name: edit.name, args, ok }], requests: 2 },
        usage: { input_tokens: 20, output_tokens: 2 },
        reported: false,
      }
    }
    let actions = o.instructions.includes('Only answer.')
      ? []
      : [{ name: 'file_read', args: { path: 'guide.md' }, ok: true }]
    return {
      reply: 'Done.',
      trace: { actions, requests: 2 },
      usage: { input_tokens: 20, output_tokens: 2 },
      reported: false,
    }
  }
  let persona = 'Be useful. Only answer. Only answer questions.'
  let ended = await rewriting({
    instructions: 'Edit personas well.',
    prompt: 'It answered when asked to act.',
    spec: {
      tools: [],
      require: [],
      rewrite: { persona, cases: ['a'], held: ['b'] },
    },
    scoring: ['a', 'b'].map((key) => ({
      key,
      text: 'Update the screen.',
      spec,
      ...key == 'b' ? { held: true } : {},
    })),
  }, attempt)
  return { ...ended, replies }
}

test("a prompt-writing attempt's edited persona is scored on the cases it names", async () => {
  let ended = await rewrite('Only answer. ')
  equal(ended.output, {
    passed: 1,
    total: 1,
    tokens: 9,
    was: 12,
    cases: { a: 'pass' },
    held: { passed: 1, total: 1, cases: { b: 'pass' } },
  })
  // The editor is told how far its edit moved the persona's size.
  equal(ended.replies, [
    'Edited. The persona is 9 tokens, -3 from the 12 you were handed.',
  ])
  // The writer and both cases it was scored on.
  equal(ended.usage, { input_tokens: 60, output_tokens: 6 })
})

test('an edit whose passage is not found once leaves the persona as it was', async () => {
  let ended = await rewrite('Only answer')
  equal(ended.replies, [])
  equal(ended.output, {
    passed: 0,
    total: 1,
    tokens: 12,
    was: 12,
    cases: { a: 'missing read the guide' },
    held: { passed: 0, total: 1, cases: { b: 'missing read the guide' } },
  })
})

// A harness and a graph that record what an attempt asks of them. A session's
// first turn calls its first tool, as a model would.
let ran = () => {
  let asked: unknown[][] = []
  let given: Parameters<Runs['harness']>[0]
  let called = false
  let harness = ((o: typeof given) => {
    given = o
    return {
      start: (prompt: string, more: { by?: string }) => {
        asked.push(['start', prompt, more.by])
        return Promise.resolve('s')
      },
      send: (s: string, words: string, by?: string) => {
        asked.push(['send', s, words, by])
        return Promise.resolve()
      },
      idle: async () => {
        asked.push(['idle'])
        if (called) return
        called = true
        await (o.tools![0] as unknown as { run: (a: unknown) => unknown }).run({
          path: 'guide.md',
        })
      },
      transcript: () => Promise.resolve([answer('done', 3)]),
      close: () => Promise.resolve(void asked.push(['close'])),
    }
  }) as unknown as Runs['harness']
  let graph = {
    apply: (bundles: Bundle[]) => {
      asked.push(['apply', bundles])
      return Promise.resolve(bundles)
    },
    read: () => Promise.resolve([]),
  }
  let open = (() =>
    Promise.resolve({
      graph,
      close: () => Promise.resolve(void asked.push(['shut'])),
    })) as unknown as Runs['open']
  return { harness, open, asked, given: () => given }
}
let at = { model: answers, provider: 'p', name: 'm', instructions: 'Be brief.' }
let names = (given: ReturnType<ReturnType<typeof ran>['given']>) =>
  given.tools!.map((t) => t.name)

let turned = ran()
let said = await attempting(turned)({
  ...at,
  prompt: 'go',
  spec: { ...spec, then: 'and this', turns: ['more'] },
})

test("a behavior attempt runs its turns on the harness, a case's next message reaching the session at work", () => {
  let { instructions, compact } = turned.given()
  equal([instructions, compact, names(turned.given())], [
    'Be brief.',
    undefined,
    ['file_read'],
  ])
  equal(turned.asked, [
    ['start', 'go', undefined],
    ['idle'],
    ['send', 's', 'and this', undefined],
    ['send', 's', 'more', undefined],
    ['idle'],
    ['close'],
    ['shut'],
  ])
  equal(said.reply, 'done')
})

let kept = ran()
await attempting(kept)({
  ...at,
  prompt: 'go',
  compacts: 'model',
  spec: {
    ...spec,
    window: 4000,
    earlier: [{ said: 'hi', answered: ['hello'] }],
  },
})

test('a case with an earlier conversation, a window and a model keeping its own context is set up before its message', () => {
  equal(kept.given().compact, false)
  equal(names(kept.given()).length > 1, true)
  let [window, started, seed, sent] = kept.asked
  equal((window[1] as Bundle[])[0].model, {
    name: 'm',
    context: 4000,
    output: 768,
  })
  equal([started.slice(0, 2), seed[0], sent.slice(0, 3)], [
    ['start', ''],
    'apply',
    ['send', 's', 'go'],
  ])
})

let asking = ran()
let transcript = await questioned(asking.harness, {
  ...at,
  h: {} as Parameters<Runs['harness']>[0]['h'],
  tools: stubbed(spec, () => Promise.resolve()),
  prompt: 'how many?',
})

test('a recall question is asked on the harness by the person whose history it is', () => {
  equal(asking.asked, [['start', 'how many?', USER], ['idle'], ['close']])
  equal(transcript.length, 1)
})

test('the request limiter passes native tool search capability to the harness', async () => {
  let searched = Object.assign((r: typeof req) => {
    equal(r.tools[0]?.deferred, true)
    return answers(r)
  }, { toolSearch: true as const })
  let { model } = limited({ model: searched, spec })
  equal(model.toolSearch, true)
  await model({
    ...req,
    tools: [{
      name: 'later',
      description: 'Later',
      parameters: {},
      deferred: true,
    }],
  })
})

let written = {
  reply: 'You are Tess. Say hello first, then ask one question at a time.',
  trace: { actions: [], requests: 1 },
  cost: 1,
}
let asks: Behavior = {
  tools: [],
  require: [],
  judged: [
    { label: 'aware', question: 'Does it say what the agent is for?' },
    { label: 'free', question: 'Does it leave the how to the agent?' },
  ],
}

test('a judged check reads one attempt on its own: a yes passes, anything else is a miss under its label', async () => {
  let heard: string[] = []
  let judge = (answers: Record<string, string>) => (text: string) => {
    heard.push(text)
    let key = Object.keys(answers).find((k) => text.includes(k))!
    return Promise.resolve({ said: answers[key], cost: 0.5 })
  }
  let mixed = await judgedBy(
    asks,
    'Write her persona.',
    written,
    judge({
      'what the agent is for': 'Yes. It names her.',
      'the how': 'No, it scripts the call.',
    }),
  )
  equal(mixed.output, {
    behavior: 'missing free',
    judged: { aware: 'Yes. It names her.', free: 'No, it scripts the call.' },
  })
  equal(mixed.cost, 2)
  equal(
    heard.every((t) =>
      t.includes('Write her persona.') && t.includes('You are Tess.')
    ),
    true,
  )
  let good = await judgedBy(
    asks,
    'Write her persona.',
    written,
    judge({ 'what the agent is for': 'yes', 'the how': 'Yes.' }),
  )
  equal((good.output as { behavior: string }).behavior, 'pass')
})

test('an attempt cut short, or a case with no judged checks, asks no judge', async () => {
  let no = () => Promise.reject(new Error('asked'))
  let cut = { ...written, trace: { ...written.trace, incomplete: 'stopped' } }
  equal(await judgedBy(asks, 'p', cut, no), cut)
  equal(await judgedBy(spec, 'p', written, no), written)
})
