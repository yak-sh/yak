import { assertEquals, assertRejects } from '@std/assert'
import { clock, test, until } from '@yaks/testing'
import { ModelError, modelReads } from '@yaks/model'
import type { Reply, Request, TextDelta } from '@yaks/model'
import { execPath } from 'node:process'
import type { Observation } from '@yaks/outside'
import {
  argv,
  claude,
  type Frame,
  input,
  items,
  listing,
  type Options,
  read,
} from './mod.ts'
let tool = {
  name: 'graph_query',
  description: 'Read graph',
  parameters: { type: 'object', properties: { q: { type: 'string' } } },
}
let req = {
  model: 'haiku',
  items: [{ kind: 'user' as const, text: 'hello' }],
  tools: [tool],
}
test('assistant frames expose text and offered harness calls', () => {
  assertEquals(
    items({
      id: 'message-1',
      content: [
        { type: 'thinking', thinking: 'private' },
        { type: 'text', text: 'checking' },
        {
          type: 'tool_use',
          name: 'mcp__harness__graph_query',
          id: 'call-1',
          input: { q: 'hello' },
        },
      ],
    }),
    [{
      kind: 'assistant',
      text: 'checking',
      id: 'message-1',
    }, {
      kind: 'call',
      id: 'call-1',
      name: 'graph_query',
      args: '{"q":"hello"}',
    }],
  )
})

test('input replays the complete transcript including tool results', () => {
  let transcript = [...req.items, {
    kind: 'result' as const,
    id: 'call-1',
    output: 'found',
  }]
  let message = JSON.parse(input({ ...req, items: transcript }))
  assertEquals(message.type, 'user')
  assertEquals(message.message.role, 'user')
  assertEquals(
    message.message.content.map((b: { text: string }) => JSON.parse(b.text)),
    transcript,
  )
})

test("a step's message begins with the last step's, which the cache holds", () => {
  let blocks = (r: Request) => JSON.parse(input(r)).message.content
  let later = [...req.items, { kind: 'assistant' as const, text: 'hi' }, {
    kind: 'user' as const,
    text: 'again',
  }]
  let before = blocks(req)
  assertEquals(blocks({ ...req, items: later }).slice(0, before.length), before)
})

test("a request's turn context follows its transcript", () => {
  let meter = { kind: 'instruction' as const, text: 'Meter: 1%.' }
  let blocks = JSON.parse(input({ ...req, turnContext: [meter] })).message
    .content.map((b: { text: string }) => JSON.parse(b.text))
  assertEquals(blocks, [...req.items, meter])
})

test("the cache keeps a step's transcript without the turn context after it", () => {
  let marks = (r: Request) =>
    JSON.parse(input(r)).message.content.map((b: { cache_control?: unknown }) =>
      b.cache_control
    )
  let meter = { kind: 'instruction' as const, text: 'Meter: 1%.' }
  let hour = { type: 'ephemeral', ttl: '1h' }
  assertEquals(marks({ ...req, turnContext: [meter] }), [hour, undefined])
  assertEquals(marks(req), [undefined])
})

test('a step of many parallel calls adds few enough blocks for the cache to look back over', () => {
  let ids = Array.from({ length: 30 }, (_, i) => `c${i}`)
  let calls = ids.map((id) => ({
    kind: 'call' as const,
    id,
    name: 'graph_query',
    args: '{}',
  }))
  let results = ids.map((id) => ({ kind: 'result' as const, id, output: id }))
  let sent = [...req.items, ...calls, ...results]
  let blocks = JSON.parse(input({ ...req, items: sent })).message.content
  assertEquals(blocks.length, 3)
  assertEquals(
    blocks.flatMap((b: { text: string }) =>
      b.text.split('\n').map((line) => JSON.parse(line))
    ),
    sent,
  )
})

test("a step's pictures follow its results' one block, which carries the mark the CLI keeps", () => {
  let ids = Array.from({ length: 8 }, (_, i) => `c${i}`)
  let answers = ids.flatMap((id) => [
    { kind: 'result' as const, id, output: id },
    {
      kind: 'image' as const,
      bytes: new Uint8Array([1]),
      mediaType: 'image/png',
      label: id,
    },
  ])
  let blocks = JSON.parse(input({
    ...req,
    items: [...req.items, ...answers],
    turnContext: [{ kind: 'instruction', text: 'Meter: 1%.' }],
  })).message.content.slice(req.items.length)
  assertEquals(
    blocks.map((b: { type: string; cache_control?: unknown }) =>
      b.cache_control ? `${b.type}, marked` : b.type
    ),
    ['text, marked', ...ids.map(() => 'image'), 'text'],
  )
})

test('a call names its tool bare or as the CLI lists it, and an unoffered one goes to the harness as asked', () => {
  let called = (name: string) =>
    items({ content: [{ type: 'tool_use', name, id: 'x', input: {} }] })
  for (
    let [asked, name] of [
      ['mcp__harness__graph_query', 'graph_query'],
      ['graph_query', 'graph_query'],
      ['app_files', 'app_files'],
      ['Bash', 'Bash'],
      ['mcp__harness__WebFetch', 'WebFetch'],
    ]
  ) {
    assertEquals(called(asked), [{ kind: 'call', id: 'x', name, args: '{}' }])
  }
})

test('unsupported requests never submit', async () => {
  let submitted = false
  await assertRejects(
    () =>
      claude()({
        ...req,
        questions: {},
        onSubmit: () => {
          submitted = true
          return Promise.resolve()
        },
      }),
    ModelError,
  )
  assertEquals(submitted, false)
  assertEquals(JSON.parse(input(req)).message.role, 'user')
  assertEquals(listing().map((m) => m.name), ['haiku', 'sonnet', 'opus'])
})

test('an already cancelled request never submits', async () => {
  let submitted = false
  await assertRejects(
    () =>
      claude()({
        ...req,
        signal: AbortSignal.abort(),
        onSubmit: () => {
          submitted = true
          return Promise.resolve()
        },
      }),
    DOMException,
  )
  assertEquals(submitted, false)
})

test('a failed Claude startup is observed once and keeps the missing-CLI error', async () => {
  let missing = Object.assign(new Error('not installed'), { code: 'ENOENT' })
  let events: Observation[] = []
  let launches = 0
  await using model = claude({
    command: '/private/claude',
    observe: (event) => {
      events.push(event)
    },
    spawn: () => {
      launches++
      throw missing
    },
  })
  let error = await assertRejects(() => model(req), ModelError)
  assertEquals(error.code, 'claude_missing')
  assertEquals(launches, 1)
  assertEquals(events.map(({ service, kind }) => [service, kind]), [
    ['claude-code', 'attempt-failed'],
  ])
})

test('a quiet Claude pipe ends its request and child at the stall deadline', async () => {
  let time = clock()
  let sent = Promise.withResolvers<void>()
  let killed = 0
  await using model = claude({
    clock: time,
    spawn: () => {
      let status = Promise.withResolvers<{
        success: boolean
        code: number
        signal: 'SIGKILL'
      }>()
      return {
        started: Promise.resolve(),
        status: status.promise,
        stdin: new WritableStream({ write: () => sent.resolve() }),
        stdout: new ReadableStream({}),
        stderr: new ReadableStream({}),
        ref: () => {},
        unref: () => {},
        kill: () => {
          killed++
          status.resolve({ success: false, code: 137, signal: 'SIGKILL' })
        },
      }
    },
  })
  let stop = new AbortController()
  let reading = model({ ...req, signal: stop.signal, stallTimeout: 2 })
  reading.catch(() => {})
  try {
    await sent.promise
    await time.advance(1999)
    assertEquals(killed, 0)
    await time.advance(1)
    assertEquals(killed > 0, true)
    let error = await assertRejects(
      () => reading,
      ModelError,
      'Claude Code stalled',
    )
    assertEquals(error.code, 'stalled')
  } finally {
    stop.abort()
    await reading.catch(() => {})
  }
})

/** A model answered by cli_fixture.ts, and the pids of the processes it has
 * started, in the order they booted, which need not be the order they were
 * started. */
let faked = async (signIn?: Options['signIn']) => {
  let log = await Deno.makeTempFile()
  let fixture = new URL('./cli_fixture.ts', import.meta.url).pathname
  let booted = async () =>
    (await Deno.readTextFile(log)).split('\n').filter(Boolean)
      .map((line) => Number(line.split(' ')[1]))
  return {
    model: claude({
      command: execPath,
      args: ['run', '-A', fixture, log],
      env: (name) => Deno.env.get(name),
      signIn,
    }),
    booted,
    /** Until `n` processes have booted. */
    until: (n: number) =>
      until(async () => {
        let pids = await booted()
        return pids.length >= n ? pids : undefined
      }, { timeout: 10_000, label: `${n} processes booted` }),
    [Symbol.asyncDispose]: () => Deno.remove(log),
  }
}
/** What the process that answered `reply` had seen. */
let seen = (reply: Reply) =>
  JSON.parse((reply.items[0] as { text: string }).text)
let asking = (text: string) => ({
  ...req,
  instructions: 'be brief',
  items: [{ kind: 'user' as const, text }],
})

test('a step is answered by a process started before it, which saw only that step', async () => {
  await using cli = await faked()
  await using model = cli.model
  let first = seen(await model(asking('first')))
  // The process started for the next step, whichever of the two booted first.
  let held = (await cli.until(2)).find((pid) => pid != first.pid)
  let second = seen(await model(asking('second')))
  assertEquals(second.pid, held)
  assertEquals(
    [first.users, second.users],
    [[JSON.stringify(asking('first').items[0])], [
      JSON.stringify(asking('second').items[0]),
    ]],
  )
  assertEquals([first.tools, second.tools], [['graph_query'], ['graph_query']])
  assertEquals(second.prompt.endsWith('be brief'), true)
})

test('a CLI ended by a signal partway through its turn is asked again', async () => {
  await using cli = await faked()
  await using model = cli.model
  let error = await assertRejects(
    () => model(asking('please die')),
    ModelError,
    'SIGTERM',
  )
  assertEquals([error.code, error.retry], ['claude_exit', { continues: true }])
})

test("a signal to the host's process group does not reach the CLI", async () => {
  await using cli = await faked()
  await using model = cli.model
  let { pid } = seen(await model(asking('first')))
  let held = (await cli.until(2)).find((p) => p != pid)!
  let { stdout } = await new Deno.Command('ps', {
    args: ['-o', 'pgid=', '-p', String(held)],
  }).output()
  assertEquals(Number(new TextDecoder().decode(stdout)), held)
})

test("a step signs in with its request's account, the CLI's own one without the variable", async () => {
  await using cli = await faked()
  await using model = cli.model
  let home = Deno.env.get('HOME')
  let on = async (account?: string) =>
    seen(await model({ ...asking('hi'), ...account ? { account } : {} }))
      .account
  assertEquals(await on('/u/.claude-teams'), '/u/.claude-teams')
  assertEquals(await on(`${home}/.claude`), Deno.env.get('CLAUDE_CONFIG_DIR'))
})

test("a step naming no account signs in with the host's choice, and starts nothing where it refuses", async () => {
  let chosen: string | undefined = '/u/.claude-teams'
  await using cli = await faked(() =>
    chosen
      ? Promise.resolve(chosen)
      : Promise.reject(new ModelError('limit', 'No account has room.'))
  )
  await using model = cli.model
  assertEquals(seen(await model(asking('hi'))).account, '/u/.claude-teams')
  chosen = undefined
  await assertRejects(
    () => model(asking('hi')),
    ModelError,
    'No account has room.',
  )
})

test('a subscription step starts Claude with only the selected login environment', async () => {
  let started = false
  let env: Record<string, string> = {
    HOME: '/u',
    PATH: '/usr/bin',
    ANTHROPIC_API_KEY: 'unavailable to this step',
  }
  await using model = claude({
    subscriptionOnly: true,
    env: (name) => env[name],
    spawn: (_program, opts) => {
      started = true
      assertEquals(opts.clearEnv, true)
      assertEquals(opts.env?.CLAUDE_CONFIG_DIR, '/u/seat')
      assertEquals(opts.env?.YAK_MODEL_STEP, '1')
      assertEquals(opts.env?.ANTHROPIC_API_KEY, undefined)
      throw new Error('checked launch')
    },
  })
  await assertRejects(
    () => model(req),
    ModelError,
    'Choose a Claude subscription',
  )
  assertEquals(started, false)
  await assertRejects(
    () => model({ ...req, account: '/u/seat' }),
    Error,
    'checked launch',
  )
})

test("a step signs in with its account's own token, and blanks one its host holds", async () => {
  let tokens: Record<string, string> = { '/u/seat': 'seat-token' }
  let given = async (account: string | undefined, subscriptionOnly = false) => {
    let env: Record<string, string> | undefined
    await using model = claude({
      subscriptionOnly,
      env: (name) => name == 'HOME' ? '/u' : undefined,
      accountToken: (dir) => Promise.resolve(tokens[dir]),
      spawn: (_program, opts) => {
        env = opts.env
        throw new Error('checked launch')
      },
    })
    await assertRejects(
      () => model({ ...req, ...account ? { account } : {} }),
      Error,
      'checked launch',
    )
    return env!.CLAUDE_CODE_OAUTH_TOKEN
  }
  assertEquals(await given('/u/seat'), 'seat-token')
  assertEquals(await given('/u/seat', true), 'seat-token')
  // An inherited environment is overridden; a cleared one holds none.
  assertEquals(await given('/u/other'), '')
  assertEquals(await given(undefined), '')
  assertEquals(await given('/u/other', true), undefined)
})

test('a call ends the step with the call, never answered', async () => {
  await using cli = await faked()
  await using model = cli.model
  let reply = await model(asking('please call'))
  assertEquals(reply.items, [{
    kind: 'call',
    id: 'call-1',
    name: 'graph_query',
    args: '{}',
  }])
})

test('a host without the CLI is told to install it', async () => {
  await using model = claude({ command: '/nonexistent/claude' })
  await assertRejects(() => model(req), ModelError, 'Install and sign in')
})

let event = (event: Frame): Frame => ({ type: 'stream_event', event })
let piece = (index: number, text: string) =>
  event({
    type: 'content_block_delta',
    index,
    delta: { type: 'text_delta', text },
  })
let begin = (index: number, type: string) =>
  event({ type: 'content_block_start', index, content_block: { type } })
let said = (...content: Frame[]): Frame => ({
  type: 'assistant',
  message: { id: 'm', content },
})
/** The text told while reading the frames, and the text the reply holds. */
let heard = async (frames: Frame[]) => {
  let deltas: TextDelta[] = []
  let { reply } = await read(
    { ...req, onText: (d) => deltas.push(d) },
    frames,
  )
  return {
    deltas: deltas.map((d) => [d.index, d.text]),
    texts: reply!.items.flatMap((i) => i.kind == 'assistant' ? [i.text] : []),
  }
}

test('text arriving in pieces is told piece by piece, and the reply holds the whole', async () => {
  let got = await heard([
    event({ type: 'message_start', message: { id: 'm' } }),
    begin(0, 'thinking'),
    event({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: 'private' },
    }),
    said({ type: 'thinking', thinking: 'private' }),
    begin(1, 'text'),
    piece(1, 'Hel'),
    piece(1, 'lo '),
    piece(1, 'there'),
    said({ type: 'text', text: 'Hello there' }),
    begin(2, 'text'),
    piece(2, 'Bye'),
    said({ type: 'text', text: 'Bye' }),
  ])
  assertEquals(got.deltas, [[0, 'Hel'], [0, 'lo '], [0, 'there'], [1, 'Bye']])
  assertEquals(got.texts, ['Hello there', 'Bye'])
})

test('text no piece carried is told when its message completes', async () => {
  assertEquals(
    (await heard([said({ type: 'text', text: 'Hello' })])).deltas,
    [[0, 'Hello']],
  )
  let cut = await heard([
    begin(0, 'text'),
    piece(0, 'Hel'),
    said({ type: 'text', text: 'Hello' }),
  ])
  assertEquals(cut.deltas, [[0, 'Hel'], [0, 'lo']])
})

test('the first block of a reply is its first output, and a call ends the reading', async () => {
  let first = 0
  let frames = [
    begin(0, 'text'),
    said({ type: 'text', text: 'checking' }),
    said({
      type: 'tool_use',
      name: 'mcp__harness__graph_query',
      id: 'call-1',
      input: {},
    }),
    event({ type: 'message_delta', usage: { output_tokens: 9 } }),
    said({ type: 'text', text: 'never read' }),
  ]
  let seen = 0
  let { reply } = await read({ ...req, onFirst: () => first = seen }, {
    *[Symbol.iterator]() {
      for (let f of frames) (seen++, yield f)
    },
  })
  assertEquals(first, 1)
  assertEquals(seen, 4)
  assertEquals(reply!.items.map((i) => i.kind), ['assistant', 'call'])
})

test('usage is the count the message ended with, for text and for a call', async () => {
  let ended = async (...content: Frame[]) => {
    let usage = {
      input_tokens: 5,
      cache_read_input_tokens: 2,
      cache_creation_input_tokens: 4,
      cache_creation: {
        ephemeral_5m_input_tokens: 1,
        ephemeral_1h_input_tokens: 3,
      },
      output_tokens: 8,
    }
    let { reply } = await read(req, [
      event({ type: 'message_start', message: { id: 'm', usage } }),
      ...content.map((c) => ({
        ...said(c),
        message: { id: 'm', content: [c], usage },
      })),
      event({ type: 'message_delta', usage: { output_tokens: 63 } }),
      event({ type: 'message_stop' }),
      { type: 'result', subtype: 'success' },
    ])
    return reply!.usage
  }
  let usage = {
    input_tokens: 11,
    output_tokens: 63,
    total_tokens: 74,
    cached_tokens: 2,
    cache_write_tokens: 4,
    cache_write_1h_tokens: 3,
  }
  assertEquals(await ended({ type: 'text', text: '1…30, done' }), usage)
  assertEquals(
    await ended(
      { type: 'text', text: 'checking' },
      {
        type: 'tool_use',
        name: 'mcp__harness__graph_query',
        id: 'c',
        input: {},
      },
    ),
    usage,
  )
})

test('a message with two calls is a reply holding both, in order', async () => {
  // The CLI writes one assistant frame per call, each with the message's id.
  let call = (id: string, q: string) => ({
    type: 'tool_use',
    name: 'mcp__harness__graph_query',
    id,
    input: { q },
  })
  let { reply } = await read(req, [
    event({ type: 'message_start', message: { id: 'm' } }),
    begin(0, 'tool_use'),
    said(call('call-1', 'alpha')),
    event({ type: 'content_block_stop', index: 0 }),
    begin(1, 'tool_use'),
    said(call('call-2', 'beta')),
    event({ type: 'content_block_stop', index: 1 }),
    event({ type: 'message_delta', usage: { output_tokens: 110 } }),
    event({ type: 'message_stop' }),
  ])
  assertEquals(reply!.items, [
    { kind: 'call', id: 'call-1', name: 'graph_query', args: '{"q":"alpha"}' },
    { kind: 'call', id: 'call-2', name: 'graph_query', args: '{"q":"beta"}' },
  ])
})

test('a turn keeps the newest reading of each plan window the stream gave, a failed one too', async () => {
  let metered = (seven_day: number, five_hour?: number): Frame => ({
    type: 'rate_limit_event',
    rate_limit_info: {
      status: 'allowed',
      unifiedWindows: {
        seven_day: { utilization: seven_day, resetsAt: 1794913200 },
        ...five_hour == null ? {} : { five_hour: { utilization: five_hour } },
      },
    },
  })
  let week = (used: number) => ({
    provider: 'claude',
    window: 10080,
    used,
    resets: '2026-11-17T11:00:00.000Z',
  })
  let { limits } = await read(req, [
    metered(0.84, 0.1),
    said({ type: 'text', text: 'hi' }),
    metered(0.85),
    { type: 'result', subtype: 'success' },
  ])
  assertEquals(limits, [
    { provider: 'claude', window: 300, used: 10 },
    week(85),
  ])
  let e = await assertRejects(
    () => read(req, [metered(1), { type: 'result', is_error: true }]),
    ModelError,
  )
  assertEquals(e.limits, [week(100)])
})

test('a rate limit or server error passes, deferred until a spent window resets; any other error is the CLI no', async () => {
  let failed = async (error: string, ...before: Frame[]) =>
    await assertRejects(
      () => read(req, [...before, { type: 'assistant', error, message: {} }]),
      ModelError,
    )
  let soon = Math.floor(Date.now() / 1000) + 600
  let spent = {
    type: 'rate_limit_event',
    rate_limit_info: {
      status: 'rejected',
      unifiedWindows: { five_hour: { utilization: 1, resetsAt: soon } },
    },
  }
  let deferred = await failed('rate_limit', spent)
  assertEquals([deferred.code, deferred.retry?.defer], ['busy', true])
  let after = deferred.retry!.after!
  assertEquals(after > 590_000 && after <= 600_000, true)
  assertEquals((await failed('server_error')).retry, {})
  assertEquals((await failed('billing_error', spent)).retry, undefined)
  let signedOut = await failed('authentication_failed')
  assertEquals([signedOut.code, signedOut.retry], ['no_credential', undefined])
})

test('a fetch written ahead of a call is read before reading stops, and one written after it is not waited on', async () => {
  let fetch = {
    type: 'tool_use',
    name: 'WebFetch',
    id: 'w',
    input: { url: 'https://yak.example/' },
  }
  let call = { type: 'tool_use', name: 'mcp__harness__echo', id: 'c' }
  let delta = event({ type: 'message_delta', usage: {} })
  let answer = {
    type: 'user',
    message: {
      content: [{ type: 'tool_result', tool_use_id: 'w', content: 'Yaks.' }],
    },
  }
  let after = () => {
    throw new Error('read on')
  }
  let got = async (frames: Frame[]) => {
    let { reply } = await read(
      req,
      (function* () {
        yield* frames
        after()
      })(),
    )
    return reply!.web![0].got
  }
  assertEquals(await got([said(fetch), said(call), delta, answer]), 'Yaks.')
  assertEquals(await got([said(call), said(fetch), delta]), undefined)
})

test('a step reading the web is one reply: the CLI runs its web tools, and the reply holds what the model wrote around them', async () => {
  let start = (id: string) =>
    event({
      type: 'message_start',
      message: { id, usage: { input_tokens: 10, output_tokens: 1 } },
    })
  let of = (id: string, ...content: Frame[]) => ({
    type: 'assistant',
    message: { id, content },
  })
  let use = (name: string) => ({ type: 'tool_use', name, id: name, input: {} })
  let deltas: TextDelta[] = []
  let attempts: import('@yaks/model').PrefixAttempt[] = []
  let { reply } = await read({ ...req, onText: (d) => deltas.push(d) }, [
    start('m1'),
    begin(0, 'text'),
    piece(0, 'reading'),
    of('m1', { type: 'text', text: 'reading' }),
    of('m1', { ...use('WebFetch'), input: { url: 'https://yak.example/' } }),
    event({ type: 'message_delta', usage: { output_tokens: 4 } }),
    {
      type: 'user',
      message: {
        content: [{
          type: 'tool_result',
          tool_use_id: 'WebFetch',
          content: [{ type: 'text', text: 'Yaks are bovines.' }],
        }],
      },
    },
    start('m2'),
    begin(0, 'text'),
    piece(0, 'found it'),
    of('m2', { type: 'text', text: 'found it' }),
    of('m2', { type: 'text', text: 'more' }),
    of('m2', use('mcp__harness__graph_query')),
    event({ type: 'message_delta', usage: { output_tokens: 6 } }),
  ], attempts)
  assertEquals(attempts.map((a) => [a.message, a.usage?.output_tokens]), [[
    'm1',
    4,
  ], ['m2', 6]])
  assertEquals(deltas.map((d) => [d.index, d.text]), [
    [0, 'reading'],
    [1, 'found it'],
    [2, 'more'],
  ])
  assertEquals(deltas.map((d) => d.id), ['m1', 'm2', 'm2:1'])
  assertEquals(
    reply!.items.map((i) => 'name' in i ? i.name : 'text' in i && i.text),
    ['reading', 'found it', 'more', 'graph_query'],
  )
  assertEquals(reply!.web, [{
    tool: 'WebFetch',
    asked: 'https://yak.example/',
    got: 'Yaks are bovines.',
  }])
  assertEquals(
    [
      reply!.usage?.input_tokens,
      reply!.usage?.output_tokens,
      reply!.usage?.context_tokens,
    ],
    [20, 10, 16],
  )
  await assertRejects(
    () => read(req, [said({ type: 'text', text: 'one' }), of('n')]),
    ModelError,
    'More than one model turn',
  )
})

test('a tool search is no harness call, and the reply says what it loaded', async () => {
  let of = (id: string, name: string) => ({
    type: 'assistant',
    message: { id, content: [{ type: 'tool_use', name, id, input: {} }] },
  })
  let { reply } = await read(req, [
    of('search', 'ToolSearch'),
    event({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
    {
      type: 'user',
      message: {
        content: [{
          type: 'tool_result',
          tool_use_id: 'search',
          content: [{
            type: 'tool_reference',
            tool_name: 'mcp__harness__graph_query',
          }],
        }],
      },
    },
    of('call', 'mcp__harness__graph_query'),
    event({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
  ])
  assertEquals(reply?.items, [{
    kind: 'call',
    name: 'graph_query',
    id: 'call',
    args: '{}',
  }])
  let [search] = reply!.web!
  assertEquals([search.tool, search.own], ['ToolSearch', true])
  assertEquals(search.got!.startsWith('Loaded graph_query for that turn'), true)
})

test("a tool search asked for as a harness tool is the CLI's to answer, and the turn goes on", async () => {
  let of = (id: string, name: string) => ({
    type: 'assistant',
    message: { id, content: [{ type: 'tool_use', name, id, input: {} }] },
  })
  let { reply } = await read(req, [
    of('search', 'mcp__harness__ToolSearch'),
    event({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
    {
      type: 'user',
      message: {
        content: [{
          type: 'tool_result',
          tool_use_id: 'search',
          is_error: true,
          content: 'No such tool available',
        }],
      },
    },
    of('call', 'mcp__harness__graph_query'),
    event({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
  ])
  assertEquals(
    reply!.items.map((i) => i.kind == 'call' && i.name),
    ['graph_query'],
  )
  let [search] = reply!.web!
  assertEquals([search.tool, search.got], [
    'ToolSearch',
    'No such tool available',
  ])
})

test('a tool search written after a harness call is kept as not run', async () => {
  let { reply } = await read(req, [
    said(
      { type: 'text', text: 'Loading the landing tools.' },
      { type: 'tool_use', name: 'mcp__harness__shell', id: 'c', input: {} },
      {
        type: 'tool_use',
        name: 'ToolSearch',
        id: 's',
        input: { query: 'select:land' },
      },
    ),
    event({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
  ])
  assertEquals(reply!.items.map((i) => i.kind), ['assistant', 'call'])
  let [search] = reply!.web!
  assertEquals([search.asked, search.own], ['select:land', true])
  assertEquals(search.got!.startsWith('Not run'), true)
})

test('a message cut at its output limit goes on in the next, as one reply', async () => {
  let message = (id: string, stop: string, ...content: Frame[]) => [
    event({
      type: 'message_start',
      message: { id, usage: { input_tokens: 10, output_tokens: 1 } },
    }),
    ...content.map((c) => ({
      type: 'assistant',
      message: { id, content: [c] },
    })),
    event({
      type: 'message_delta',
      delta: { stop_reason: stop },
      usage: { output_tokens: 5 },
    }),
  ]
  let { reply } = await read(req, [
    ...message('m1', 'max_tokens', { type: 'thinking', thinking: '' }),
    { type: 'user', message: { content: [{ type: 'text', text: 'Resume' }] } },
    ...message('m2', 'max_tokens', { type: 'text', text: 'one, ' }),
    ...message(
      'm3',
      'tool_use',
      { type: 'text', text: 'two' },
      {
        type: 'tool_use',
        id: 'c',
        name: 'mcp__harness__graph_query',
        input: {},
      },
    ),
  ])
  assertEquals(
    reply!.items.map((i) => i.kind == 'assistant' ? i.text : i.kind),
    ['one, ', 'two', 'call'],
  )
  assertEquals(
    [
      reply!.usage?.input_tokens,
      reply!.usage?.output_tokens,
      reply!.usage?.context_tokens,
    ],
    [30, 15, 15],
  )
})

test('a message whose stream broke after its thinking is asked again', async () => {
  let { reply } = await read(req, [
    event({ type: 'message_start', message: { id: 'm1' } }),
    {
      type: 'assistant',
      message: { id: 'm1', content: [{ type: 'thinking', thinking: '' }] },
    },
    event({ type: 'message_stop' }),
    event({ type: 'message_start', message: { id: 'm2' } }),
    {
      type: 'assistant',
      message: { id: 'm2', content: [{ type: 'text', text: 'done' }] },
    },
    { type: 'result', subtype: 'success' },
  ])
  assertEquals(reply!.items.map((i) => 'text' in i && i.text), ['done'])
})

test('the CLI offers its web tools only to a step that reads the web', () => {
  let after = (args: string[], flag: string) =>
    args.flatMap((a, i) => a == flag ? [args[i + 1]] : [])
  assertEquals(after(argv('haiku'), '--tools'), ['ToolSearch'])
  let web = argv('haiku', undefined, true)
  assertEquals(after(web, '--tools'), ['ToolSearch,WebSearch,WebFetch'])
  assertEquals(after(web, '--allowedTools'), [
    'mcp__harness__*,ToolSearch,WebSearch,WebFetch',
  ])
})

test('a request without web access cannot enable the CLI web tools', async () => {
  for (let policy of [{ web: false as const }, { sites: ['example.com'] }]) {
    await using model = claude({
      web: true,
      spawn: (_program, options) => {
        assertEquals(
          options.args?.[options.args.indexOf('--tools') + 1],
          'ToolSearch',
        )
        throw new Error('checked arguments')
      },
    })
    await assertRejects(
      () => model({ ...req, ...policy }),
      Error,
      'checked arguments',
    )
  }
})

test('an image or document is shown as itself after the text naming it', async () => {
  let png = new Uint8Array([137, 80, 78, 71])
  let content = JSON.parse(input({
    ...req,
    items: [
      ...req.items,
      { kind: 'image', bytes: png, mediaType: 'image/png', label: 'Shot' },
      {
        kind: 'document',
        bytes: new TextEncoder().encode('notes'),
        mediaType: 'text/plain',
        label: 'Notes',
        filename: 'notes.txt',
      },
    ],
  })).message.content
  assertEquals(content.slice(1), [
    {
      type: 'text',
      text: [
        { kind: 'image', mediaType: 'image/png', label: 'Shot' },
        {
          kind: 'document',
          mediaType: 'text/plain',
          label: 'Notes',
          filename: 'notes.txt',
        },
      ].map((item) => JSON.stringify(item)).join('\n'),
    },
    {
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'iVBORw==' },
    },
    {
      type: 'document',
      title: 'notes.txt',
      source: { type: 'text', media_type: 'text/plain', data: 'notes' },
    },
  ])
  assertEquals(
    (await modelReads(claude(), 'opus'))['image/png'] > 0,
    true,
  )
})
