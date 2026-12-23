import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { claude, codex, codexRollout, type Event, subagent } from './readers.ts'

let say = (content: unknown, more: Event = {}) => ({
  type: 'user',
  message: { content },
  ...more,
})
let reply = (...content: Event[]) => ({
  type: 'assistant',
  message: { content },
})
let entries = (read: typeof claude, e: Event) => read(e).entries

test('Claude cancellation stops a transcript while literal human text stays input', () => {
  for (
    let body of [
      '[Request interrupted by user]',
      '[Request interrupted by user for tool use]',
    ]
  ) {
    assertEquals(entries(claude, say(body)), [{ content: { body }, stop: {} }])
    assertEquals(entries(subagent, say(body, { isSidechain: true })), [{
      content: { body },
      stop: {},
    }])
    assertEquals(entries(claude, say(body, { origin: { kind: 'human' } })), [{
      content: { body },
    }])
  }
})

test('claude: who said it — a person, the harness, or the model', () => {
  let human = { origin: { kind: 'human' } }
  let cases: [Event, unknown][] = [
    [say('fix it', human), [{ content: { body: 'fix it' } }]],
    // A slash command is recorded as its wrapper; the person typed the command.
    [
      say(
        '<command-name>/model</command-name><command-args>opus</command-args>',
        human,
      ),
      [{ content: { body: '/model opus' } }],
    ],
    [
      say('<task-notification>done</task-notification>', {
        origin: { kind: 'task-notification' },
      }),
      [{
        content: { body: '<task-notification>done</task-notification>' },
        notice: {},
      }],
    ],
    // Typed while a turn ran: it reaches the model as an attachment.
    [
      {
        type: 'attachment',
        attachment: { type: 'queued_command', prompt: 'and this', ...human },
      },
      [{ content: { body: 'and this' } }],
    ],
    [
      reply({ type: 'text', text: 'done' }, {
        type: 'thinking',
        thinking: 'hmm',
      }),
      [
        { content: { body: 'done' }, output: {} },
        { content: { body: 'hmm' }, reasoning: {}, output: {} },
      ],
    ],
    // A subagent's side conversation is not this session's.
    [{ ...say('hi', human), isSidechain: true }, []],
    [say('what was settled', { isCompactSummary: true }), [{
      content: { body: 'what was settled' },
      checkpoint: {},
      notice: {},
    }]],
    [{ type: 'attachment', attachment: { type: 'date' } }, []],
  ]
  for (let [e, want] of cases) assertEquals(entries(claude, e), want)
})

test('claude: a tool call and its result, a credential scrubbed from both', () => {
  let use = {
    type: 'tool_use',
    id: 'toolu_1',
    name: 'Bash',
    input: { command: 'curl -H "Authorization: Bearer abc.def" x' },
  }
  assertEquals(entries(claude, reply(use)), [{
    call: {
      to: 'Bash',
      id: 'toolu_1',
      args: { command: 'curl -H "Authorization: [redacted]" x' },
    },
  }])
  let result = (is_error: boolean) =>
    say([{
      type: 'tool_result',
      tool_use_id: 'toolu_1',
      content: [{ type: 'text', text: 'token=ghp_0123456789abcdef' }],
      is_error,
    }])
  assertEquals(entries(claude, result(false)), [{
    result: { call: 'toolu_1' },
    content: { body: 'token=[redacted]' },
    execution: {},
  }])
  assertEquals(
    entries(claude, result(true)),
    [{
      result: { call: 'toolu_1' },
      content: { body: 'token=[redacted]' },
      execution: {},
      refusal: { code: 'is_error' },
    }],
  )
})

test('claude: a managed run opens with its id, and each reply names its request', () => {
  assertEquals(
    claude({ type: 'system', subtype: 'init', session_id: 'abc' }).about,
    { session: { id: 'abc' } },
  )
  // A request's usage, its cache reads and writes counted as input; what the
  // run cost in all is the sum of its requests, so its ending says no more.
  assertEquals(
    entries(claude, {
      type: 'assistant',
      message: {
        id: 'msg_1',
        model: 'claude-opus-5-5',
        content: [{ type: 'text', text: 'hi' }],
        usage: {
          input_tokens: 10,
          cache_creation_input_tokens: 8476,
          cache_creation: { ephemeral_1h_input_tokens: 8476 },
          cache_read_input_tokens: 13724,
          output_tokens: 41,
          output_tokens_details: { thinking_tokens: 30 },
        },
      },
    }),
    [{ content: { body: 'hi' }, output: {} }, {
      ask: { id: 'msg_1', to: 'claude-opus-5-5' },
      usage: {
        input_tokens: 22210,
        output_tokens: 41,
        cached_tokens: 13724,
        cache_write_tokens: 8476,
        cache_write_1h_tokens: 8476,
        reasoning_tokens: 30,
      },
    }],
  )
  assertEquals(
    entries(claude, {
      type: 'result',
      total_cost_usd: 0.0185394,
      usage: { input_tokens: 12 },
    }),
    // A turn's end is not the run's: the process exiting says that.
    [],
  )
  // A refused turn says so, with the diagnosis it carried.
  assertEquals(
    entries(claude, {
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: 'over quota',
    }),
    [{
      refusal: { code: 'success' },
      content: { body: 'over quota' },
      output: {},
    }],
  )
  // One that failed before it began says why in `errors`.
  assertEquals(
    entries(claude, {
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      errors: ['No conversation found with session ID: x'],
    }),
    [{
      refusal: { code: 'error_during_execution' },
      content: { body: 'No conversation found with session ID: x' },
      output: {},
    }],
  )
  assertEquals(claude(say('hi', { timestamp: 'T1' })).at, 'T1')
})

test('codex: what it said, what it ran, and the turn it closed', () => {
  let run = (status: string, exit_code: number | null) => ({
    id: 'item_1',
    type: 'command_execution',
    command: 'ls',
    aggregated_output: status == 'in_progress' ? '' : 'a\nb',
    exit_code,
    status,
  })
  let cases: [Event, unknown][] = [
    [
      { type: 'item.completed', item: { type: 'agent_message', text: 'hi' } },
      [{ content: { body: 'hi' }, output: {} }],
    ],
    [
      { type: 'item.started', item: run('in_progress', null) },
      [{
        call: {
          to: 'command_execution',
          id: 'item_1',
          args: { command: 'ls' },
        },
      }],
    ],
    [
      { type: 'item.completed', item: run('completed', 1) },
      [
        {
          call: {
            to: 'command_execution',
            id: 'item_1',
            args: { command: 'ls' },
          },
        },
        {
          result: { call: 'item_1' },
          content: { body: 'a\nb' },
          execution: {},
          refusal: { code: 'is_error' },
        },
      ],
    ],
    [
      {
        type: 'item.started',
        item: {
          id: 'item_2',
          type: 'mcp_tool_call',
          server: 'yak',
          tool: 'task_new',
          arguments: { title: 't' },
          status: 'in_progress',
        },
      },
      [{
        call: { to: 'mcp__yak__task_new', id: 'item_2', args: { title: 't' } },
      }],
    ],
    [
      { type: 'turn.completed', usage: { cached_input_tokens: 7 } },
      [{ stop: {}, usage: { cached_tokens: 7 } }],
    ],
    [
      { type: 'turn.failed', error: { message: 'nope' } },
      [{
        refusal: { code: 'turn.failed' },
        content: { body: 'nope' },
        output: {},
        stop: {},
      }],
    ],
    [
      {
        type: 'turn.failed',
        error: {
          message: 'This content was flagged for possible cybersecurity risk.',
        },
      },
      [{
        refusal: { code: 'content_policy' },
        content: {
          body: 'This content was flagged for possible cybersecurity risk.',
        },
        output: {},
        stop: {},
      }],
    ],
  ]
  for (let [e, want] of cases) assertEquals(entries(codex, e), want)
  assertEquals(
    codex({ type: 'thread.started', thread_id: 't1' }).about,
    { session: { id: 't1' } },
  )
})

test('codex: imported tool outcomes mark refusals and leave external errors alone', () => {
  let error = { message: 'token=ghp_0123456789abcdef' }
  let event = (status: string): Event => ({
    type: 'item.completed',
    item: { id: 'mcp_1', type: 'mcp_tool_call', status, error },
  })
  assertEquals(entries(codex, event('failed'))[1], {
    result: { call: 'mcp_1' },
    content: { body: 'token=[redacted]' },
    execution: {},
    refusal: { code: 'is_error' },
  })
  assertEquals(entries(codex, event('completed'))[1], {
    result: { call: 'mcp_1' },
    content: { body: 'token=[redacted]' },
    execution: {},
  })
  assertEquals(error, { message: 'token=ghp_0123456789abcdef' })
})

test('a Codex rollout names the tools it sends, as a call names them', () => {
  let tool = (name: string) => ({ type: 'function', name })
  let said = codexRollout({
    type: 'response_item',
    payload: {
      type: 'additional_tools',
      tools: [
        { type: 'namespace', name: 'functions', tools: [tool('exec')] },
        { type: 'namespace', name: 'clock', tools: [tool('sleep')] },
      ],
    },
  })
  assertEquals(said.fixed?.map((f) => [f.source, f.parts.map(([k]) => k)]), [
    ['tools', ['tool exec', 'tool clock.sleep']],
  ])
})
