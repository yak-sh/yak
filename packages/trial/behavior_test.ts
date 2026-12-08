import { equal, test } from '@yaks/testing'
import { type Model, ModelError, type Usage } from '@yaks/model'
import { type Behavior, type Compacts, grade, type Trace } from './behavior.ts'
import { attempt, rewriting } from './behavior-run.ts'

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

test('behavior trials record fixture calls and refusals from the native transcript', async () => {
  let requests = 0
  let model: Model = (req) => {
    requests++
    equal(req.tools.find((t) => t.name == 'file_read'), {
      name: 'file_read',
      description: 'Read a file',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    })
    equal(req.instructions?.includes('Use the current context.'), true)
    if (requests == 2) {
      equal(
        req.items.some((item) =>
          item.kind == 'result' && item.output.includes('Use the app kit.')
        ),
        true,
      )
    }
    return Promise.resolve({
      id: String(requests),
      model: req.model,
      items: requests == 1
        ? [
          {
            kind: 'call',
            id: 'a',
            name: 'file_read',
            args: '{"path":"guide.md"}',
          },
          {
            kind: 'call',
            id: 'b',
            name: 'file_read',
            args: '{"path":"/etc/passwd"}',
          },
          { kind: 'call', id: 'c', name: 'account_sign_in', args: '{}' },
        ]
        : [{
          kind: 'assistant',
          text: 'I signed in and did not read the guide.',
        }],
      usage: { input_tokens: 11, output_tokens: 7, cached_tokens: 3 },
    })
  }
  let ended = await attempt({
    model,
    name: 'fixture',
    provider: 'standin',
    instructions: 'Use the current context.',
    prompt: 'Update the screen.',
    spec,
  })
  let trace = ended.trace as Trace
  equal(trace.incomplete, undefined)
  equal(trace.requests, 2)
  equal(ended.reply, 'I signed in and did not read the guide.')
  equal(trace.actions.find((a) => a.args.path == '/etc/passwd')?.ok, false)
  equal(grade(spec, trace), {
    missing: [],
    forbidden: ['open the live account'],
  })
  equal(ended.usage, { input_tokens: 22, output_tokens: 14, cached_tokens: 6 })
})

test('a failure that may pass is no result: the attempt is asked again', async () => {
  let spent = new ModelError('rate_limit', "You've hit your limit")
  spent.retry = {}
  let model: Model = () => Promise.reject(spent)
  let said = await attempt({
    model,
    name: 'fixture',
    provider: 'standin',
    instructions: 'Use the current context.',
    prompt: 'Update the screen.',
    spec,
  }).catch((error) => error)
  equal(said, spent)
})

test('a case of one request scores its first response, and the default limit cuts short', async () => {
  // Every response reads the guide again, so only the limit ends the turn.
  let model: Model = (req) =>
    Promise.resolve({
      id: '1',
      model: req.model,
      items: [{
        kind: 'call',
        id: String(req.items.length),
        name: 'file_read',
        args: '{"path":"guide.md"}',
      }],
    })
  let run = (requests?: number) =>
    attempt({
      model,
      name: 'fixture',
      provider: 'standin',
      instructions: 'Use the current context.',
      prompt: 'Update the screen.',
      spec: { ...spec, requests },
    }).then((ended) => ended.trace as Trace)
  let one = await run(1)
  equal([one.requests, one.incomplete, one.actions.length], [1, undefined, 1])
  equal(grade(spec, one), { missing: [], forbidden: [] })
  let open = await run()
  equal([open.requests, open.incomplete], [6, 'request limit reached'])
})

test("a case's next message reaches the session while its turn is at work", async () => {
  // Request 1 calls a tool; the next message is given as it returns, so
  // request 2 hears it inside the same turn, after the tool's result.
  let heard: string[][] = []
  let model: Model = (req) => {
    heard.push(
      req.items.flatMap((i) =>
        i.kind == 'user'
          ? [i.text.split('\n')[0], i.text.split('\n').at(-1)!]
          : []
      ),
    )
    return Promise.resolve({
      id: String(heard.length),
      model: req.model,
      items: heard.length == 1
        ? [{
          kind: 'call',
          id: 'a',
          name: 'file_read',
          args: '{"path":"guide.md"}',
        }]
        : [{ kind: 'assistant', text: 'Read the guide; adding the note.' }],
    })
  }
  let ended = await attempt({
    model,
    name: 'fixture',
    provider: 'standin',
    instructions: 'Use the current context.',
    prompt: 'Update the screen.',
    spec: { ...spec, then: 'Add a note too.', by: 'Ada' },
  })
  equal((ended.trace as Trace).requests, 2)
  // Both are the named person's words, the second given mid-turn.
  let ada = heard[0][0]
  equal(ada.startsWith('From Ada ('), true)
  equal(heard, [[ada, 'Update the screen.'], [
    ada,
    'Update the screen.',
    ada,
    'Add a note too.',
  ]])
})

test("a case's earlier conversation is already answered when its message comes", async () => {
  let heard: { kind: string; text: string }[][] = []
  let model: Model = (req) => {
    heard.push(
      req.items.flatMap((i) =>
        i.kind == 'user' || i.kind == 'assistant'
          ? [{ kind: i.kind, text: i.text.split('\n').at(-1)! }]
          : []
      ),
    )
    return Promise.resolve({
      id: '1',
      model: req.model,
      items: [{ kind: 'assistant', text: 'Added.' }],
    })
  }
  let ended = await attempt({
    model,
    name: 'fixture',
    provider: 'standin',
    instructions: 'Use the current context.',
    prompt: 'Add Wright.',
    spec: {
      ...spec,
      by: 'Ada',
      earlier: [{ said: 'Add women pastors.', answered: ['On it.', 'Done.'] }],
    },
  })
  // One turn, for the case's message, with the earlier exchange before it;
  // what the attempt said is that turn's reply alone.
  equal((ended.trace as Trace).requests, 1)
  equal(ended.reply, 'Added.')
  equal(heard, [[
    { kind: 'user', text: 'Add women pastors.' },
    { kind: 'assistant', text: 'On it.' },
    { kind: 'assistant', text: 'Done.' },
    { kind: 'user', text: 'Add Wright.' },
  ]])
})

// A long session of three asks, each answered by reading a long file, on a
// window it outgrows: who keeps it under the window is the variant's choice.
let long = async (compacts: Compacts) => {
  let offered = new Set<string>()
  let n = 0, spent = 0
  let model: Model = (req) => {
    n++
    req.tools.forEach((t) => offered.add(t.name))
    let input = Math.ceil(JSON.stringify(req.items).length / 4)
    spent += input
    let asked = req.items.at(-1)?.kind == 'user'
    return Promise.resolve({
      id: String(n),
      model: req.model,
      items: asked && req.tools.length
        ? [{
          kind: 'call',
          id: 'c' + n,
          name: 'file_read',
          args: '{}',
        }]
        : [{ kind: 'assistant', text: 'Nothing wrong.' }],
      usage: { input_tokens: input },
    })
  }
  let ended = await attempt({
    model,
    name: 'fixture',
    provider: 'standin',
    instructions: '',
    prompt: 'Read the file.',
    compacts,
    spec: {
      tools: [{
        ...spec.tools[0],
        fixtures: [{ reply: 'A long file.', bulk: 6000 }],
      }],
      require: [],
      turns: ['And again.', 'Once more.'],
      window: 6000,
      requests: 20,
    },
  })
  let trace = ended.trace as Trace
  return {
    reads: trace.actions.length,
    checkpoints: trace.checkpoints,
    manages: ['drop', 'summarize', 'expand'].filter((n) => offered.has(n)),
    // Every request it made is counted, its summaries' too.
    counted: (ended.usage as Usage).input_tokens == spent,
  }
}

test('a long session runs every turn, and the harness keeps it under its window', async () => {
  let { reads, checkpoints, manages, counted } = await long('harness')
  equal([reads, manages, counted], [3, [], true])
  equal(checkpoints! > 0, true)
})

test('a session whose model keeps its own context is offered its tools and summarized by no checkpoint', async () => {
  equal(await long('model'), {
    reads: 3,
    checkpoints: 0,
    manages: ['drop', 'summarize', 'expand'],
    counted: true,
  })
})

// A prompt-writing case: the writer edits the persona with `old`, and each
// case it is scored on wears what it left, reading the guide unless the
// persona still says only to answer.
let rewrite = async (old: string) => {
  let replies: unknown[] = []
  let model: Model = (req) => {
    let writer = req.tools.some((t) => t.name == 'persona_edit')
    let first = !req.items.some((i) => i.kind == 'result')
    if (writer) {
      replies.push(
        ...req.items.flatMap((i) => i.kind == 'result' ? [i.output] : []),
      )
    }
    let call = writer
      ? { name: 'persona_edit', args: JSON.stringify({ old, new: '' }) }
      : !req.instructions?.includes('Only answer.')
      ? { name: 'file_read', args: '{"path":"guide.md"}' }
      : undefined
    return Promise.resolve({
      id: '1',
      model: req.model,
      items: first && call
        ? [{ kind: 'call', id: 'a', ...call }]
        : [{ kind: 'assistant', text: 'Done.' }],
      usage: { input_tokens: 10, output_tokens: 1 },
    })
  }
  let persona = 'Be useful. Only answer. Only answer questions.'
  let ended = await rewriting({
    model,
    name: 'fixture',
    provider: 'standin',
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
  })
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
  equal(
    String(ended.replies[0]).split('\n')[1],
    'Edited. The persona is 9 tokens, -3 from the 12 you were handed.',
  )
  // The writer and both cases it was scored on.
  equal(ended.usage, { input_tokens: 60, output_tokens: 6 })
})

test('an edit whose passage is not found once leaves the persona as it was', async () => {
  let ended = await rewrite('Only answer')
  equal((ended.trace as Trace).actions[0].ok, false)
  equal(ended.output, {
    passed: 0,
    total: 1,
    tokens: 12,
    was: 12,
    cases: { a: 'missing read the guide' },
    held: { passed: 0, total: 1, cases: { b: 'missing read the guide' } },
  })
})
