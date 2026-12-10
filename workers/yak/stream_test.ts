// The Wire object's release news (T-33005, T-33013), held in memory: a platform
// deploy restarts the object and every stream resumes transparently, so the
// object remembers per session which deploy it last spoke for — Cloudflare's
// per-deploy version id (CF_VERSION_METADATA.id), or the human VERSION when
// that binding is absent — and tells a stream that crossed a release its three
// lists moved, once per session, directly, off the log. The object is a plain
// subclass of @yaks/durable-object's `Durable` over a stand-in state, so a
// test constructs it with a Map for its keys and an injected env, and reads the SSE frames straight off the attach
// Response. Passing env {} exercises the VERSION fallback the workerd probes
// take, since they have no version-metadata binding either.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { VERSION } from '@yaks/platform/running'
import { resumable, Wire } from './stream.ts'
import { state } from './testing.ts'

let attached = async (wire: Wire, session: string) => {
  let res = await wire.attach(
    new Request('http://wire/open', {
      headers: { 'mcp-session-id': session },
    }),
  )
  let reader = res.body!.getReader()
  let bytes = new TextDecoder()
  return {
    // One frame, in arrival order: every send is its own chunk.
    read: async () => bytes.decode((await reader.read()).value),
  }
}

let drained = (wire: Wire) => {
  for (let held of [...wire.streams]) wire.drop(held)
}

test('a retained owner notice survives eviction and rides one reply after reconnecting', async () => {
  let ctx = state('', false)
  let wire = new Wire(ctx, {})
  await wire.fetch(
    new Request('http://wire/tell', {
      method: 'POST',
      body: JSON.stringify({
        method: 'notifications/message',
        params: { data: 'rolled back' },
        reply: 'rolled back',
      }),
    }),
  )
  wire = new Wire(ctx, {})
  let held = { session: 'fresh', version: 'same', names: [] }
  let ask = (init = false) => wire.roster({ ...held, init })
  assertEquals(await ask(true), {})
  let heard = { line: 'rolled back', notices: ['rolled back'] }
  // A reply that left before the answer came carried nothing, so the notice
  // waits for the one that does.
  assertEquals(await ask(), heard)
  assertEquals(await ask(), heard)
  await wire.said({ ...held, notices: heard.notices })
  assertEquals(await ask(), {})
})

test('a support reply waits for its own agent across reconnects, until a reply carries it', async () => {
  let ctx = state('', false)
  let wire = new Wire(ctx, {})
  let owe = (id: string, agent = 'claude-ai') =>
    wire.fetch(
      new Request('http://wire/owe', {
        method: 'POST',
        body: JSON.stringify({ agent, id, line: `answered ${id}` }),
      }),
    )
  await owe('m1')
  await owe('m1')
  // Evicted, and asked by a new session of the same client.
  wire = new Wire(ctx, {})
  let ask = (agent: string, session = 'fresh') =>
    wire.roster({ session, version: 'same', names: [], agent })
  let heard = { line: 'answered m1', replies: ['m1'] }
  assertEquals(await ask('claude-ai'), heard)
  assertEquals(await ask('chatgpt'), {}, 'another client hears nothing')
  // A reply the answer outran carried nothing, so it is still owed.
  assertEquals(await ask('claude-ai', 'again'), heard)
  await wire.said({
    session: 'again',
    version: 'same',
    names: [],
    agent: 'chatgpt',
    replies: ['m1'],
  })
  assertEquals(await ask('claude-ai'), heard, 'nobody else pays it')
  await wire.said({
    session: 'fresh',
    version: 'same',
    names: [],
    agent: 'claude-ai',
    replies: heard.replies,
  })
  assertEquals(await ask('claude-ai'), {})
})

test('a stream resuming across a release hears the lists moved', async () => {
  let ctx = state('', false), storage = ctx.storage
  let wire = new Wire(ctx, {})
  // The session last spoke under another release.
  await storage.put('spoke', { abc: '0.0.0-before' })
  try {
    let ear = await attached(wire, 'abc')
    assertStringIncludes(await ear.read(), ': open')
    for (let list of ['tools', 'resources', 'prompts']) {
      let frame = await ear.read()
      assertStringIncludes(frame, `notifications/${list}/list_changed`)
      // Off the log: no id, so the session's cursor stays where it was.
      assertEquals(frame.includes('id:'), false)
    }
    assertEquals(
      (await storage.get<Record<string, string>>('spoke'))?.abc,
      VERSION,
    )
    // Once per session: the next attach is quiet — the probe line sent
    // through the log is the very next frame it hears.
    let again = await attached(wire, 'abc')
    assertStringIncludes(await again.read(), ': open')
    await wire.tell({ method: 'probe' })
    assertStringIncludes(await again.read(), 'probe')
  } finally {
    drained(wire)
  }
})

test('a session never spoken for is remembered silently', async () => {
  let ctx = state('', false), storage = ctx.storage
  let wire = new Wire(ctx, {})
  try {
    let ear = await attached(wire, 'fresh')
    assertStringIncludes(await ear.read(), ': open')
    await wire.tell({ method: 'probe' })
    // No release news intervened: it just initialized and listed fresh.
    assertStringIncludes(await ear.read(), 'probe')
    assertEquals(
      (await storage.get<Record<string, string>>('spoke'))?.fresh,
      VERSION,
    )
  } finally {
    drained(wire)
  }
})

test('the deploy id drives the marker, not the human VERSION', async () => {
  let ctx = state('', false), storage = ctx.storage
  // Last spoke under an earlier deploy; VERSION never moved between them.
  await storage.put('spoke', { abc: 'deploy-1' })
  let wire = new Wire(ctx, { CF_VERSION_METADATA: { id: 'deploy-2' } })
  try {
    let ear = await attached(wire, 'abc')
    assertStringIncludes(await ear.read(), ': open')
    for (let list of ['tools', 'resources', 'prompts']) {
      let frame = await ear.read()
      assertStringIncludes(frame, `notifications/${list}/list_changed`)
      assertEquals(frame.includes('id:'), false)
    }
    // The marker is the deploy id, not VERSION.
    assertEquals(
      (await storage.get<Record<string, string>>('spoke'))?.abc,
      'deploy-2',
    )
  } finally {
    drained(wire)
  }
})

// The roster a session connected against (T-34277): recorded at initialize,
// compared on every later call, and the line said once per changed set — for
// the client that holds no stream, or whose host ignores the notification.
test('a session is told which tools moved, once per changed set', async () => {
  let wire = new Wire(state('', false), {})
  let listed = (names: string[]) => ({
    session: 'abc',
    version: names.join(','),
    names,
  })
  // What it cached at connect: recorded, never answered.
  assertEquals(
    await wire.roster({ ...listed(['about', 'vocab']), init: true }),
    {},
  )
  // The same list is no news.
  assertEquals(await wire.roster(listed(['about', 'vocab'])), {})
  let moved = listed(['about', 'mail_list', 'mail_send'])
  let line = 'The tool list changed since you connected ' +
    '(new: mail_list, mail_send; gone: vocab). Reconnect to see them, or ask `about`.'
  assertEquals(await wire.roster(moved), { line })
  // Until a reply has carried it, asking again still has it to say.
  assertEquals(await wire.roster(moved), { line })
  // Once said: the roster it was told about is the one it is holding now.
  await wire.said(moved)
  assertEquals(await wire.roster(moved), {})
  // A release that moved the version and no name has nothing to tell.
  assertEquals(
    await wire.roster({ ...moved, version: 'again' }),
    {},
  )
  // A session nobody recorded just listed, or cannot be told from any other
  // client: remembered silently.
  assertEquals(
    await wire.roster({ session: 'fresh', version: 'v', names: ['about'] }),
    {},
  )
})

test('the same deploy id stays quiet', async () => {
  let ctx = state('', false), storage = ctx.storage
  await storage.put('spoke', { abc: 'deploy-2' })
  let wire = new Wire(ctx, { CF_VERSION_METADATA: { id: 'deploy-2' } })
  try {
    let ear = await attached(wire, 'abc')
    assertStringIncludes(await ear.read(), ': open')
    // No release crossed: the probe line is the very next frame.
    await wire.tell({ method: 'probe' })
    assertStringIncludes(await ear.read(), 'probe')
  } finally {
    drained(wire)
  }
})

// A held stream over a body that breaks after one frame, as a reset leaves it:
// what the client reads, and what was reported.
let broken = async (why: Error) => {
  let body = new ReadableStream<Uint8Array>({
    start: (c) => c.enqueue(new TextEncoder().encode('id: 1\n\n')),
    pull: (c) => c.error(why),
  })
  let told: unknown[] = []
  let text = await new Response(resumable(body, (e) => told.push(e))).text()
  return { text, told }
}

test('a stream its object was reset under ends cleanly, unreported', async () => {
  for (
    let why of [
      new Error('Network connection lost.'),
      new Error('Durable Object reset because its code was updated.'),
      Object.assign(new Error('anything'), { retryable: true }),
    ]
  ) assertEquals(await broken(why), { text: 'id: 1\n\n', told: [] })
})

test('a stream broken any other way ends cleanly and is reported', async () => {
  let why = new Error('boom')
  assertEquals(await broken(why), { text: 'id: 1\n\n', told: [why] })
})
