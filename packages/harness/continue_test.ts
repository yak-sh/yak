// A conversation another harness ran, taken over here by another provider:
// its transcript is imported as Claude Code's, Codex's, Grok's and
// Antigravity's are, and a message naming a model asks that model with the
// whole conversation, its calls and results in order, after a note saying
// where it ran until now.
import * as fs from '@yaks/file/io'
import { memory as files } from '@yaks/file/memory'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import type { Item, Request } from '@yaks/model'
import { identityEid } from '@yaks/graph/identity'
import { start } from '@yaks/spawn'
import { codex } from '../spawn/adapters.ts'
import { seed } from './agent.ts'
import { line } from '@yaks/query'
import { look } from '@yaks/session/service'
import { textOf } from '@yaks/session'
import { memory } from './memory.ts'
import { local } from './local.ts'
import { send } from '@yaks/session/send'

let mint = () => crypto.randomUUID()
let dir = files()
let id = '0f4a52e1-6c1e-4c55-9a1b-1e7f3c0f5b10'
let path = `${dir}/sessions/%2FUsers%2Ferik%2Fapp/${id}/chat_history.jsonl`
fs.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true })
fs.writeTextFileSync(
  path,
  [
    { type: 'system', content: 'You are Grok.' },
    { type: 'user', content: 'Why does the build fail?' },
    {
      type: 'assistant',
      content: 'Reading the config.',
      model_id: 'grok-4.6-build',
      tool_calls: [{
        id: 'call_7',
        name: 'edit_file',
        arguments: '{"path":"deno.json","text":"{}"}',
      }],
    },
    { type: 'tool_result', tool_call_id: 'call_7', content: 'written' },
    { type: 'assistant', content: 'I added a build task.' },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n',
)

type Agent = Awaited<ReturnType<typeof local>>

// A harness that has read the Grok session, answered by a fake model.
let taken = async (go: (a: Agent, grok: string) => Promise<string>) => {
  let h = memory()
  await h.g.apply(seed({ provider: 'openai', model: 'gpt-6-astra' }))
  await look(h.g, [{ runner: 'grok', dir }], {
    tails: new Map(),
    done: new Set(),
  }, { slice: Infinity, budget: Infinity })
  let [grok] = await h.g.read(line`.session.id=${id} ?session`)
  let asked: Request[] = []
  let a = await local({
    h,
    providers: {
      openai: (req) => {
        asked.push(req)
        return Promise.resolve({
          id: mint(),
          model: req.model,
          items: [{ kind: 'assistant', text: 'Carrying on.' }],
        })
      },
    },
  })
  try {
    return { reply: await go(a, grok.entity.eid), asked }
  } finally {
    await a.close()
    await h.close()
  }
}

let said = (i: Item) =>
  i.kind == 'call'
    ? `call ${i.name} ${i.id}`
    : i.kind == 'result'
    ? `result ${i.id} ${i.output}`
    : `${i.kind} ${'text' in i ? i.text : ''}`

let sent = await taken(async (a, grok) => {
  let [reply] = await send({
    entity: { eid: mint() },
    call: {
      args: {
        session: grok,
        text: 'Now run it',
        provider: 'openai',
        model: 'gpt-6-astra',
      },
    },
  }, a.h.g)
  return textOf(reply)
})

test('a message naming a model takes over an imported conversation in place', () => {
  assertEquals(sent.reply, 'Carrying on.')
  assertEquals(sent.asked.length, 1)
  let items = sent.asked[0].items.map(said)
  assertStringIncludes(items[0], 'Why does the build fail?')
  assertEquals(items.slice(1, 5), [
    'assistant Reading the config.',
    'call edit_file call_7',
    'result call_7 From the edit_file tool (call call_7):\nwritten',
    'assistant I added a build task.',
  ])
  assertStringIncludes(items[5], 'Until here this conversation ran on grok')
  assertStringIncludes(items[5], '- deno.json')
  assertStringIncludes(items[6], 'Now run it')
})

let chosen = await taken(async (a, grok) => {
  let [offer] = await a.h.g.read('.serves.name=gpt-6-astra *')
  await a.selectModel(grok, offer.entity.eid)
  await a.send(grok, 'Go on')
  await a.idle(grok)
  return ''
})

test("choosing a model in the TUI for another harness's session takes it over", () => {
  assertEquals(chosen.asked.map((r) => r.model), ['gpt-6-astra'])
  assertStringIncludes(
    chosen.asked[0].items.map(said).join('\n'),
    'Until here this conversation ran on grok',
  )
})

test('an explicit Codex send waits for the Claude process and starts a fresh thread', async () => {
  let h = memory()
  let dir = files()
  let session = mint(), original = mint()
  let claude = identityEid('provider', ['claude'])
  let model = identityEid('model', ['claude-opus'])
  let command: string | undefined,
    argv: string[] | undefined,
    stdin: string | undefined
  try {
    await h.g.apply([
      ...seed({ provider: 'claude', model: 'claude-opus' }),
      { entity: { eid: claude }, provider: { transport: 'process' } },
      {
        entity: { eid: identityEid('provider', ['codex']) },
        provider: { name: 'codex', transport: 'process' },
      },
      {
        entity: { eid: session },
        session: { id: 'claude-thread' },
        process: { pid: 1, command: 'claude', request: original },
      },
      {
        entity: { eid: original },
        entry: { session },
        using: { provider: claude, model },
        content: { body: 'Remember the release is ready.' },
      },
    ])
    await send({
      entity: { eid: mint() },
      call: {
        args: {
          session,
          text: 'Report the release state.',
          provider: 'codex',
          model: 'gpt-6.2-sol',
          wait: false,
        },
      },
    }, h.g)
    let opts = {
      dir,
      cwd: dir,
      env: { HOME: dir },
      adapters: { codex },
      signal: AbortSignal.abort(),
      launch: (_store, spec, o) => {
        command = spec.command
        argv = spec.args
        stdin = spec.stdin
        return Promise.resolve({
          eid: o?.eid ?? session,
          pid: 2,
          done: Promise.resolve(0),
          elapsed: () => 0,
        })
      },
    } satisfies NonNullable<Parameters<typeof start>[2]>
    assertEquals(await start(h.g, session, opts), null)
    await h.g.apply([
      { entity: { eid: session }, exit: { code: 0 } },
      {
        entity: { eid: mint() },
        entry: { session },
        ask: { through: original },
        stop: {},
      },
    ])
    await start(h.g, session, opts)
    assertEquals(command, 'codex')
    assertEquals(argv?.slice(0, 2), ['exec', '--json'])
    assertStringIncludes(argv?.join(' ') ?? '', '-m gpt-6.2-sol')
    assertStringIncludes(stdin ?? '', 'Remember the release is ready.')
    assertStringIncludes(stdin ?? '', 'Report the release state.')
  } finally {
    fs.removeSync(dir, { recursive: true })
    await h.close()
  }
})
