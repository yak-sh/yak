// Synthetic rollouts exercise the same bounded discovery and importer as the
// duty. No provider process or private transcript is needed to read one.
import * as io from '@yaks/file/io'
import { memory } from '@yaks/file/memory'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Bundle, type Comp, type Graph, identityEid } from '@yaks/graph'
import { accountEid, limitEid } from '@yaks/model'
import { codexRollout } from './readers.ts'
import { look, type Seen } from './service.ts'
import { transcriptOf } from './tail.ts'
import { ids, locked, store } from './testing.ts'

let id = '4f19e945-0430-4570-9f94-43b07b7eddd0'
let child = '450e0240-5832-40f2-93bb-e99bad190334'
let at = '2026-10-19T15:00:00.000Z'
let event = (type: string, payload: Record<string, unknown>) => ({
  type,
  timestamp: at,
  payload,
})
let item = (type: string, more: Record<string, unknown>) =>
  event('response_item', { type, ...more })
let message = (role: string, text: string, kind?: string) =>
  item('message', {
    role,
    content: [{ type: 'input_text', text }],
    ...(kind
      ? {
        internal_chat_message_metadata_passthrough: {
          content_item_kinds: [kind],
        },
      }
      : {}),
  })
let encode = (...lines: unknown[]) =>
  lines.map((x) => JSON.stringify(x)).join('\n') + '\n'
let metadata = (id: string, parent?: string) =>
  event('session_meta', {
    id,
    cwd: '/work',
    source: parent
      ? { subagent: { thread_spawn: { parent_thread_id: parent } } }
      : 'cli',
  })
let seen = (): Seen => ({ tails: new Map(), done: new Set() })
let home = memory()
let dir = `${home}/sessions`
io.mkdirSync(`${dir}/2026/10/19`, { recursive: true })
let path = (id: string) =>
  `${dir}/2026/10/19/rollout-2026-10-19T15-00-00-${id}.jsonl`
// A look at the rollouts given all the time it needs: these cases check what a
// read writes, and how looks share their time is service_test.ts's.
let read = (graph: Graph, seen: Seen, o: Parameters<typeof look>[3] = {}) =>
  look(graph, [{ runner: 'codex', dir: home }], seen, {
    slice: Infinity,
    budget: Infinity,
    ...o,
  })
let g = locked(store())
let resumed = locked(store())
let childGraph = locked(store())
let managedGraph = locked(store())
let history = locked(store())
let provider = identityEid('provider', ['codex'])
await managedGraph.apply([
  { entity: { eid: id }, session: { id }, process: { cwd: '/w' } },
  {
    entity: { eid: provider },
    provider: { name: 'codex', transport: 'process' },
  },
  {
    entity: { eid: 'asked' },
    entry: { session: id },
    using: { provider },
    content: { body: 'managed input' },
  },
])
io.writeTextFileSync(
  path(id),
  encode(
    metadata(id),
    message('developer', 'the instructions'),
    message('user', 'the environment', 'environments.environment_context'),
    message('user', 'help me', 'user.text'),
    event('event_msg', { type: 'user_message', message: 'help me' }),
    event('turn_context', { model: 'gpt-6.1-sol', effort: 'high' }),
    item('reasoning', {
      summary: [{ type: 'summary_text', text: 'thinking' }],
    }),
    item('function_call', {
      name: 'exec',
      namespace: 'functions',
      call_id: 'call_1',
      arguments: '{"cmd":"ls"}',
    }),
    item('function_call_output', { call_id: 'call_1', output: 'file.ts' }),
    message('assistant', 'done'),
    event('event_msg', { type: 'agent_message', message: 'done' }),
    event('event_msg', { type: 'task_complete' }),
  ),
)
let rows = async (graph: typeof g) =>
  await graph.read(line`.entry.session=${id} .order=entry.seq *`)
let body = (b: Bundle) => (b.content as Comp | undefined)?.body

let execRun = await (async () => {
  let run = crypto.randomUUID(), graph = locked(store())
  io.writeTextFileSync(
    path(run),
    encode(
      event('session_meta', { id: run, cwd: '/work', source: 'exec' }),
      message('user', 'Work T-1 in your own checkout', 'user.text'),
    ),
  )
  await read(graph, seen(), { person: ids.ada })
  io.removeSync(path(run))
  let [session] = await graph.read(line`.session.id=${run} ?session`)
  let said = await graph.read(
    line`.entry.session=${session.entity.eid} .content *`,
  )
  return {
    session,
    owners: said.filter((b) => (b.created as Comp).by == ids.ada),
  }
})()

// A session the graph already holds, which a restarted door then learns was an
// exec run all along.
let corrected = await (async () => {
  let run = crypto.randomUUID(), graph = locked(store())
  let updated = { at: '2026-01-01T00:00:00.000Z', by: ids.ada }
  await graph.apply([{
    entity: { eid: run },
    session: { id: run },
    updated,
  }], { trusted: true, stamp: false })
  io.writeTextFileSync(
    path(run),
    encode(event('session_meta', { id: run, cwd: '/work', source: 'exec' })),
  )
  await read(graph, seen())
  io.removeSync(path(run))
  let [session] = await graph.get([run])
  return { session, updated }
})()

// Prepare the resumable case outside its timed operation.
let first = seen()
await read(resumed, first, { person: ids.ada, slice: 0 })
let firstCount = (await rows(resumed)).length
await read(g, seen(), { person: ids.ada })
let imported = await rows(g)

test('Codex rollout messages retain roles, calls, timestamps and runner identity', () => {
  assertEquals(imported.filter((b) => b.content).map(body), [
    'the instructions',
    'the environment',
    'help me',
    'thinking',
    'file.ts',
    'done',
  ])
  let human = imported.find((b) => body(b) == 'help me')!
  assertEquals((human.created as Comp).by, ids.ada)
  assertEquals((human.created as Comp).at, at)
  assertEquals(imported.find((b) => body(b) == 'the environment')!.notice, {})
  assertEquals(imported.find((b) => body(b) == 'thinking')!.reasoning, {})
  let call = imported.find((b) => b.call)!
  assertEquals((call.call as Comp).id, 'call_1')
  assertEquals(
    (imported.find((b) => b.result)!.result as Comp).call,
    call.entity.eid,
  )
  assertEquals(imported.filter((b) => b.using).map((b) => b.using), [
    { provider },
    { provider, model: identityEid('model', ['gpt-6.1-sol']), effort: 'high' },
  ])
})

await read(resumed, seen(), { person: ids.ada })
let resumedRows = await rows(resumed)
let transcript = await transcriptOf(resumed, path(id))
await read(resumed, seen(), { person: ids.ada })
let replayed = await rows(resumed)
await read(managedGraph, seen())
let managedRows = await rows(managedGraph)

test('Codex rollout resumes partial consumption across importer restart without duplicates', () => {
  assertEquals(firstCount, 1)
  assertEquals(
    resumedRows.map((b) => b.entity.eid),
    imported.map((b) => b.entity.eid),
  )
  assertEquals(
    replayed.map((b) => b.entity.eid),
    imported.map((b) => b.entity.eid),
  )
  assertEquals(transcript?.consumed, 12)
})

test('Codex rollout of a managed thread leaves its stdout transcript alone', () => {
  assertEquals(managedRows.map(body), ['managed input'])
})

test('Codex account readings keep the newest explicit paid overage flag', async () => {
  let dir = memory()
  let day = `${dir}/sessions/2026/10/19`
  let file = `${day}/rollout-2026-10-19T15-00-00-${id}.jsonl`
  let graph = locked(store())
  let heard = seen()
  let eid = limitEid(provider, 10080, accountEid(dir))
  let report = async (minute: number, credits?: Comp, limitId = 'codex') => {
    let timestamp = `2026-10-19T15:0${minute}:00.000Z`
    io.writeTextFileSync(
      file,
      encode({
        timestamp,
        type: 'event_msg',
        payload: {
          type: 'token_count',
          rate_limits: {
            limit_id: limitId,
            primary: {
              window_minutes: 10080,
              used_percent: minute,
              ...minute <= 2 ? { resets_at: 1792967691 } : {},
            },
            credits,
          },
        },
      }),
      { append: true },
    )
    await look(graph, [{ runner: 'codex', dir }], heard, {
      budget: Infinity,
      slice: Infinity,
    })
    return (await graph.get([eid], ['rate_limit']))[0]?.rate_limit as Comp
  }
  try {
    io.mkdirSync(day, { recursive: true })
    io.writeTextFileSync(file, encode(metadata(id)))
    let paid = await report(1, { has_credits: true, unlimited: false })
    assertEquals(paid.overage, true)
    let included = await report(2, { has_credits: false, unlimited: false })
    assertEquals(included.overage, false)
    assertEquals(included.resets, '2026-10-25T22:34:51.000Z')
    assertEquals(await report(3, undefined, 'codex_other'), included)
    let unknown = await report(4)
    assertEquals(unknown.used, 4)
    assertEquals(unknown.overage, false)
    assertEquals(unknown.overage_at, '2026-10-19T15:02:00.000Z')
    assertEquals(unknown.resets ?? null, null)
    assertEquals(
      (await graph.read(
        '.rate_reading .fields=rate_reading.used .order=rate_reading.at',
      ))
        .map((b) => (b.rate_reading as Comp).used),
      [1, 2, 4],
    )
  } finally {
    io.removeSync(dir, { recursive: true })
  }
})

test('Codex tool inputs and outputs scrub credentials while custom tool text survives', () => {
  assertEquals(
    codexRollout(item('custom_tool_call', {
      name: 'apply_patch',
      call_id: 'patch',
      input: '*** Begin Patch\ntoken=ghp_0123456789abcdef',
    })).entries,
    [{
      call: {
        to: 'apply_patch',
        id: 'patch',
        args: {
          input: '*** Begin Patch\ntoken=[redacted]',
        },
      },
    }],
  )
  assertEquals(
    codexRollout(item('custom_tool_call_output', {
      call_id: 'patch',
      output: 'Authorization: Bearer abc.def',
    })).entries[0].content,
    { body: 'Authorization: [redacted]' },
  )
})

// Finish fixture consumers before removing their directory, independently of
// test ordering (the runner can select individual cases).
io.writeTextFileSync(
  path(child),
  encode(
    metadata(child, id),
    metadata(id),
    message('user', 'delegated prompt', 'user.text'),
    item('agent_message', {
      author: '/root/peer',
      recipient: '/root',
      content: [{ type: 'text', text: 'peer report' }],
    }),
    message('assistant', 'child answer'),
  ),
)
let childSeen = seen()
await read(childGraph, childSeen, { person: ids.ada })
io.writeTextFileSync(
  path(child),
  encode(message('user', 'follow-up delegation', 'user.text')),
  { append: true },
)
await read(childGraph, childSeen, { person: ids.ada })
let [childRow] = await childGraph.get([child])
let stamps = async () =>
  (await childGraph.get([id, child])).map((b) => b.updated)
let stamped = await stamps()
await read(childGraph, seen(), { person: ids.ada })
let restamped = await stamps()
let childEntries = await childGraph.read(line`.entry.session=${child} *`)
io.utimeSync(path(id), new Date(0), new Date(0))
// A month on, both rollouts are old. A look reads one old rollout, whichever
// the filesystem lists first (tmpfs lists the newest file first), so two
// looks read both.
let backfill = seen(), later = Date.now() + 30 * 86400000
await read(history, backfill, { now: later })
await read(history, backfill, { now: later })
let old = await rows(history)

test('a codex exec run is not a person: its brief is a notice and its session no operator', () => {
  assertEquals((execRun.session.session as Comp).operator, false)
  assertEquals(execRun.owners, [])
})

test('correcting a session the door already holds leaves its updated stamp alone', () => {
  assertEquals((corrected.session.session as Comp).operator, false)
  assertEquals(corrected.session.updated, corrected.updated)
})

test('Codex children retain thread identities and never attribute a delegated prompt to the owner', () => {
  assertEquals((childRow.session as Comp)?.id, child)
  assertEquals((childRow.spawned as Comp)?.parent, id)
  assertEquals((childRow.session as Comp)?.operator, false)
  assertEquals(
    childEntries.find((b) => body(b) == 'delegated prompt')!.notice,
    {},
  )
  assertEquals(childEntries.find((b) => body(b) == 'peer report')!.notice, {})
  assertEquals(
    childEntries.find((b) => body(b) == 'follow-up delegation')!.notice,
    {},
  )
})

test('Codex rollouts opened again by a new importer leave their sessions unwritten', () => {
  assertEquals(restamped, stamped)
})

test('old Codex rollouts backfill prose through the existing bounded importer', () => {
  assertEquals(old.filter((b) => b.content).map(body), ['help me', 'done'])
  assertEquals(old.filter((b) => b.using).length, 2)
})

io.removeSync(home, { recursive: true })
