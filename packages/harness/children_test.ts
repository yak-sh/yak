import { line } from '@yaks/query'
import { derivedEid } from '@yaks/graph/identity'
// SQLite/runner integration tests; the fast-tier runner does not collect
// packages. Deferred fake replies exercise concurrency without network calls.
import { test, until } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import type { Bundle, Comp } from '@yaks/graph'
import type { Model, Reply, Request } from '@yaks/model'
import {
  deliverChild,
  PENDING,
  seqOf,
  sessionTools,
  statusOf,
  textOf,
} from '@yaks/session'
import { seed } from './agent.ts'
import { type Local, local } from './local.ts'
import { attachedWorkspace, harness } from './testing.ts'

let reply = (text: string): Reply => ({
  id: 'r',
  model: 'fake',
  items: [{ kind: 'assistant', text }],
})
let call = (name: string, args: Record<string, unknown>, id = name): Reply => ({
  id: 'r',
  model: 'fake',
  items: [{ kind: 'call', name, args: JSON.stringify(args), id }],
})
let deferred = <T>() => Promise.withResolvers<T>()
let finish = async (a: Local, parent: string) => {
  for (let c of await a.children(parent)) await a.idle(c.entity.eid)
  await a.idle(parent)
}

for (let kind of ['fork', 'spawn']) {
  test(`${kind}: concurrent child, lineage, prefix, settings, delivery and parent reaction`, async () => {
    let directory = Deno.makeTempDirSync()
    Deno.writeTextFileSync(directory + '/AGENTS.md', 'shared snapshot')
    let childAsked = deferred<Request>()
    let childReply = deferred<Reply>()
    let calls = 0
    let model: Model = (req) => {
      if (
        req.items.at(-1)?.kind == 'user' &&
        (req.items.at(-1) as { text: string }).text.includes('child work')
      ) {
        childAsked.resolve(req)
        return childReply.promise
      }
      if (calls++ == 0) {
        Deno.writeTextFileSync(
          directory + '/AGENTS.md',
          'changed after parent ask',
        )
        return Promise.resolve(call(kind, {
          prompt: 'child work',
          instructions: 'child instructions',
          model: 'alternate',
          effort: 'high',
        }))
      }
      return Promise.resolve(reply('parent reacted'))
    }
    let h = await harness()
    h.g.apply([{ entity: { eid: '$other' }, model: { name: 'alternate' } }])
    let a = await local({
      h,
      model,
      ...await attachedWorkspace(h, directory),
      cwd: directory,
      tools: sessionTools(h.g),
    })
    let parent = await a.start('parent context')
    let req = await childAsked.promise
    await a.idle(parent) // parent progresses before child has answered
    let [child] = await a.children(parent)
    assertEquals((child.spawned as Comp).parent, parent)
    assertEquals('fork' in child, kind == 'fork')
    assertEquals(req.items[0], {
      kind: 'instruction',
      text: 'From the system:\nshared snapshot',
    })
    assertEquals(
      req.items.some((i) =>
        i.kind == 'instruction' &&
        i.text.includes('You are a fork of the conversation above')
      ),
      kind == 'fork',
    )
    assertEquals(req.model, 'alternate')
    assertEquals(req.effort, 'high')
    let users = req.items.filter((i) => i.kind == 'user').map((i) =>
      i.text.replace(/^From [^\n]*:\n\[Sent [^\n]*\]\n/, '')
    )
    if (kind == 'fork') {
      assert(
        req.items.some((i) =>
          i.kind == 'instruction' &&
          i.text == 'From your parent session:\nchild instructions'
        ),
      )
      assertEquals(users, ['parent context', 'child work'])
    } else {
      // Words sent with a helper are kept as the body of the task it holds.
      let [task] = await h.g.read('.task&*')
      assertEquals((task.claim as Comp).session, child.entity.eid)
      assertEquals(
        (task.doc as Comp).body,
        'child work\n\nchild instructions',
      )
      assertEquals(users.length, 1)
      assert(users[0].endsWith('child work\n\nchild instructions'))
    }
    // No inherited unanswered delegation call can fork recursively.
    assert(!req.items.some((i) => i.kind == 'call'))
    childReply.resolve(reply('child final'))
    await finish(a, parent)
    await Deno.remove(directory, { recursive: true })
    let entries = await a.transcript(parent)
    assertEquals(statusOf(entries), 'settled')
    assertEquals(textOf(entries.at(-1)!), 'parent reacted')
    assertEquals(
      entries.filter((b) => textOf(b).includes('child final')).length,
      1,
    )
    assertEquals(new Set(entries.map(seqOf)).size, entries.length)
    // Replaying the settle/restart is idempotent.
    await a.resume()
    await finish(a, parent)
    assertEquals((await a.transcript(parent)).length, entries.length)
    await a.close()
  })
}

test('wait resolves while child completion waits behind the parent tool', async () => {
  let childAsked = deferred<void>()
  let waiting = deferred<void>()
  let childReply = deferred<Reply>()
  let spawned = false
  let waited = false
  let h = await harness()
  let tools = sessionTools(h.g)
  let wait = tools.find((t) => t.name == 'wait')!
  let run = wait.run
  wait.run = (args, ctx) => {
    waiting.resolve()
    return run(args, ctx)
  }
  let model: Model = (req) => {
    if (req.items.some((i) => i.kind == 'user' && i.text.endsWith('child'))) {
      childAsked.resolve()
      return childReply.promise
    }
    if (!spawned) {
      spawned = true
      return Promise.resolve(call('spawn', { prompt: 'child' }))
    }
    // A Pending is not the child ID returned by spawn. Wait only after the
    // final has arrived, paired or (when late) naming its call first.
    let late = 'The pending spawn call spawn '
    let result = req.items.findLast((i) =>
      i.kind == 'result' && i.id == 'spawn' && !i.output.endsWith(PENDING) ||
      i.kind == 'user' && i.text.includes(late)
    )
    if (!waited && result) {
      assert(result.kind == 'result' || result.kind == 'user')
      let lines = (result.kind == 'result' ? result.output : result.text)
        .replace(/^From [^\n]*:\n/, '')
        .split('\n')
      waited = true
      return Promise.resolve(call('wait', {
        children: [lines[0].startsWith(late) ? lines[1] : lines[0]],
        timeout: 1000,
      }))
    }
    return Promise.resolve(reply('done'))
  }
  let a = await local({ h, model, tools })
  let parent = await a.start('parent')
  await childAsked.promise
  await waiting.promise
  childReply.resolve(reply('waited final'))
  await finish(a, parent)
  let entries = await a.transcript(parent)
  assert(entries.some((b) => b.result && textOf(b).includes('waited final')))
  assertEquals(statusOf(entries), 'settled')
  await a.close()
})

test('child capacity queues without rejection; root starts retain their separate guard', async () => {
  let pending = deferred<Reply>()
  let childAsked = deferred<void>()
  let h = await harness()
  let turns = 0
  let model: Model = (req) => {
    if (req.items.some((i) => i.kind == 'user' && i.text.endsWith('child'))) {
      childAsked.resolve()
      return pending.promise
    }
    if (turns++ == 0) {
      let first = call('spawn', { prompt: 'child' }, 'one')
      first.items.push(...call('spawn', { prompt: 'child' }, 'two').items)
      return Promise.resolve(first)
    }
    return Promise.resolve(reply('done'))
  }
  let a = await local({
    h,
    model,
    maxChildren: 1,
    tools: sessionTools(h.g, { maxChildren: 1 }),
  })
  let parent = await a.start('parent')
  await childAsked.promise
  await a.idle(parent)
  assertEquals((await a.children(parent)).length, 2)
  assertEquals((await h.g.read('.dispatch.state=queued&*')).length, 1)
  pending.resolve(reply('done'))
  await finish(a, parent)
  await a.close()

  h = await harness()
  pending = deferred<Reply>()
  a = await local({
    h,
    model: () => pending.promise,
    tools: [],
    maxSessions: 1,
  })
  let results = await Promise.allSettled([a.start('one'), a.start('two')])
  assertEquals(results.filter((r) => r.status == 'fulfilled').length, 1)
  assertEquals((await a.sessions()).length, 1)
  pending.resolve(reply('done'))
  await a.idle(
    (results.find((r) => r.status == 'fulfilled') as PromiseFulfilledResult<
      string
    >).value,
  )
  await a.close()
})

test('completion answers an open delegation call; wait rejects foreign children and times out', async () => {
  let h = await harness()
  h.g.apply(seed())
  let entries: Bundle[] = [
    { entity: { eid: 'p' }, session: {} },
    {
      entity: { eid: 'input' },
      entry: { session: 'p', seq: 1 },
      content: { body: 'hi' },
    },
    {
      entity: { eid: 'ask' },
      entry: { session: 'p', seq: 2 },
      ask: { through: 'input' },
    },
    {
      entity: { eid: 'call' },
      entry: { session: 'p', seq: 3 },
      call: { source: 'ask' },
    },
    {
      entity: { eid: 'c' },
      session: {},
      spawned: { parent: 'p', call: 'call' },
    },
    // A child's request, as children.ts writes it: the prompt and its `using`.
    {
      entity: { eid: 'c:input' },
      entry: { session: 'c', seq: 1 },
      content: { body: 'go' },
      using: {},
    },
    {
      entity: { eid: 'out' },
      entry: { session: 'c', seq: 2 },
      content: { body: 'final' },
      output: { source: 'ask' },
    },
  ]
  h.g.apply(entries)
  await deliverChild(h.g, 'c')
  let [receipt] = await h.g.read('.result.call=call&*')
  assertEquals(textOf(receipt), 'child c settled\nfinal')
  let wait = sessionTools(h.g).find((t) => t.name == 'wait')!
  await assertRejects(() =>
    Promise.resolve(wait.run({ children: ['c'] }, {
      session: 'foreign',
      call: entries[3],
      entries: () => Promise.resolve([]),
    }))
  )
  let ctx = {
    session: 'p',
    call: entries[3],
    entries: () => Promise.resolve([]),
  }
  assert(
    String(await wait.run({ children: ['c'], timeout: 0 }, ctx)).includes(
      'settled',
    ),
  )
  h.g.apply([{
    entity: { eid: 'more' },
    entry: { session: 'c', seq: 3 },
    content: { body: 'more' },
  }])
  assert(
    String(await wait.run({ children: ['c'], timeout: 0 }, ctx)).includes(
      'pending',
    ),
  )
  h.close()
})

test('tool admission serializes competing parents, replays a call once, and frees settled slots', async () => {
  let h = await harness()
  h.g.apply([
    ...seed(),
    { entity: { eid: 'p1' }, session: {} },
    { entity: { eid: 'p2' }, session: {} },
    { entity: { eid: 'call1' }, entry: { session: 'p1', seq: 1 }, call: {} },
    { entity: { eid: 'call2' }, entry: { session: 'p2', seq: 1 }, call: {} },
  ])
  let tools = sessionTools(h.g, { maxSessions: 3 })
  let spawn = tools.find((t) => t.name == 'spawn')!
  let ctx = (n: number) => ({
    session: `p${n}`,
    call: { entity: { eid: `call${n}` } },
    entries: () => Promise.resolve([]),
  })
  let results = await Promise.allSettled([
    spawn.run({ prompt: 'one', model: 'alternate' }, ctx(1)),
    spawn.run({ prompt: 'two' }, ctx(2)),
  ])
  assertEquals(results[0].status, 'fulfilled')
  assertEquals(results[1].status, 'fulfilled')
  assertEquals((await h.g.read('.spawned&*')).length, 2)
  let eid = (results[0] as PromiseFulfilledResult<string>).value
  assertEquals(await spawn.run({ prompt: 'replay' }, ctx(1)), eid)
  assertEquals((await h.g.read('.model.name=alternate&*')).length, 1)
  h.g.apply([{
    entity: { eid: 'done' },
    entry: { session: eid, seq: 2 },
    content: { body: 'done' },
    output: { source: 'call1' },
  }])
  assertEquals(
    await spawn.run({ prompt: 'two' }, ctx(2)),
    derivedEid('child:call2'),
  )
  h.close()
})

test('child completion is queued behind an in-flight parent ask without colliding seqs', async () => {
  let childReply = deferred<Reply>()
  let parentReply = deferred<Reply>()
  let parentAsked = deferred<void>()
  let turns = 0
  let h = await harness()
  let a = await local({
    h,
    tools: sessionTools(h.g),
    model: (req) => {
      if (
        req.items.some((i) => i.kind == 'user' && i.text.endsWith('child'))
      ) return childReply.promise
      if (turns++ == 0) {
        return Promise.resolve(call('spawn', { prompt: 'child' }))
      }
      if (turns == 2) {
        parentAsked.resolve()
        return parentReply.promise
      }
      return Promise.resolve(reply('reacted'))
    },
  })
  let parent = await a.start('parent')
  await parentAsked.promise
  let [child] = await a.children(parent)
  childReply.resolve(reply('child final'))
  await a.idle(child.entity.eid)
  parentReply.resolve(reply('parent interim'))
  await finish(a, parent)
  let entries = await a.transcript(parent)
  assertEquals(new Set(entries.map(seqOf)).size, entries.length)
  assertEquals(textOf(entries.at(-1)!), 'reacted')
  assertEquals(
    entries.filter((b) => textOf(b).includes('child final')).length,
    1,
  )
  await a.close()
})

test("a fork reports once, after its own helper's report, when it settled first", async () => {
  let helperAsked = deferred<void>()
  let helperReply = deferred<Reply>()
  let said = (req: Request, text: string) =>
    req.items.some((i) => i.kind == 'user' && i.text.endsWith(text))
  let model: Model = (req) => {
    let has = (text: string) =>
      req.items.some((i) => 'text' in i && i.text.includes(text))
    if (said(req, 'helper work') && !said(req, 'fork work')) {
      helperAsked.resolve()
      return helperReply.promise
    }
    if (said(req, 'fork work')) {
      if (has('helper final')) return Promise.resolve(reply('fork final'))
      if (req.items.some((i) => i.kind == 'result' && i.id == 'h')) {
        return Promise.resolve(reply('fork first'))
      }
      return Promise.resolve(call('spawn', { prompt: 'helper work' }, 'h'))
    }
    if (req.items.some((i) => i.kind == 'result' && i.id == 'f')) {
      return Promise.resolve(reply('parent reacted'))
    }
    return Promise.resolve(call('fork', { prompt: 'fork work' }, 'f'))
  }
  let h = await harness()
  let a = await local({ h, model, tools: sessionTools(h.g) })
  let parent = await a.start('parent')
  await helperAsked.promise
  let [fork] = await a.children(parent)
  let [helper] = await a.children(fork.entity.eid)
  await a.idle(fork.entity.eid) // the fork settles while its helper works
  helperReply.resolve(reply('helper final'))
  for (let s of [helper.entity.eid, fork.entity.eid, parent]) await a.idle(s)
  let told = (await a.transcript(parent)).filter((b) => b.delivery)
  assertEquals(told.map((b) => textOf(b).split('\n').at(-1)), ['fork final'])
  await a.close()
})

test('a fork reports once, after the helpers its helper started, however deep', async () => {
  let deepAsked = deferred<void>()
  let deepReply = deferred<Reply>()
  let said = (req: Request, text: string) =>
    req.items.some((i) => i.kind == 'user' && i.text.endsWith(text))
  let has = (req: Request, text: string) =>
    req.items.some((i) => 'text' in i && i.text.includes(text))
  let ran = (req: Request, id: string) =>
    req.items.some((i) => i.kind == 'result' && i.id == id)
  // Each level starts the next, says it is on it, and answers for real once
  // the level below reports.
  let level = (req: Request, below: string, prompt: string, name: string) =>
    has(req, below + ' final')
      ? reply(name + ' final')
      : ran(req, name)
      ? reply(name + ' first')
      : call('spawn', { prompt }, name)
  let model: Model = (req) => {
    if (said(req, 'deep work')) {
      deepAsked.resolve()
      return deepReply.promise
    }
    if (said(req, 'helper work')) {
      return Promise.resolve(level(req, 'deep', 'deep work', 'helper'))
    }
    if (said(req, 'fork work')) {
      return Promise.resolve(level(req, 'helper', 'helper work', 'fork'))
    }
    if (ran(req, 'f')) return Promise.resolve(reply('parent reacted'))
    return Promise.resolve(call('fork', { prompt: 'fork work' }, 'f'))
  }
  let h = await harness()
  let a = await local({ h, model, tools: sessionTools(h.g) })
  let parent = await a.start('parent')
  await deepAsked.promise
  let [fork] = await a.children(parent)
  let [helper] = await a.children(fork.entity.eid)
  let [deep] = await a.children(helper.entity.eid)
  // The helper and the fork each settle on their first word while deep works.
  await a.idle(helper.entity.eid)
  await a.idle(fork.entity.eid)
  deepReply.resolve(reply('deep final'))
  for (let s of [deep, helper, fork].map((b) => b.entity.eid)) await a.idle(s)
  await a.idle(parent)
  let told = (await a.transcript(parent)).filter((b) => b.delivery)
  assertEquals(told.map((b) => textOf(b).split('\n').at(-1)), ['fork final'])
  await a.close()
})

test('a fork that forks again is told to do the task itself, and starts no child', async () => {
  let said = (req: Request, text: string) =>
    req.items.some((i) => i.kind == 'user' && i.text.endsWith(text))
  let ran = (req: Request, id: string) =>
    req.items.some((i) => i.kind == 'result' && i.id == id)
  let asks: Request[] = []
  let model: Model = (req) => {
    if (said(req, 'fork work')) {
      asks.push(req)
      return Promise.resolve(
        ran(req, 'again')
          ? reply('fork final')
          : call('fork', { prompt: 'fork work' }, 'again'),
      )
    }
    if (ran(req, 'f')) return Promise.resolve(reply('parent reacted'))
    return Promise.resolve(call('fork', { prompt: 'fork work' }, 'f'))
  }
  let h = await harness()
  let a = await local({ h, model, tools: sessionTools(h.g) })
  let parent = await a.start('parent')
  let [fork] = await until(async () => {
    let c = await a.children(parent)
    return c.length ? c : null
  })
  await a.idle(fork.entity.eid)
  await a.idle(parent)
  assert(asks.length > 0)
  for (let req of asks) {
    assert(!req.tools.some((t) => t.name == 'fork'))
    assert(req.tools.some((t) => t.name == 'spawn'))
  }
  assertEquals(await a.children(fork.entity.eid), [])
  let told = (await a.transcript(fork.entity.eid))
    .filter((b) => b.result)
    .map(textOf)
  assertEquals(told.some((t) => t.includes('You are a fork already')), true)
  await a.close()
})

test('a child naming a model nothing knows asks the provider in force, which serves it only once it answers', async () => {
  let h = await harness()
  let rows = seed({ provider: 'openai', model: 'gpt' })
  let provider = rows[0].entity.eid
  let using = {
    entity: { eid: 'u' },
    entry: { session: 'p', seq: 1 },
    using: { provider },
  }
  h.g.apply([
    ...rows,
    { entity: { eid: 'p' }, session: {} },
    using,
    { entity: { eid: 'call' }, entry: { session: 'p', seq: 2 }, call: {} },
  ])
  let spawn = sessionTools(h.g).find((t) => t.name == 'spawn')!
  await spawn.run({ prompt: 'one', model: 'opus' }, {
    session: 'p',
    call: { entity: { eid: 'call' } },
    entries: () => Promise.resolve([using]),
  })
  let [opus] = await h.g.read('.model.name=opus&*')
  assertEquals(opus.model, { name: 'opus', offered: false })
  assert(opus.pending)
  assertEquals(await h.g.read(line`.serves .edge.to=${opus.entity.eid}`), [])
  h.close()
})

test("a child is asked by the tier or the model its spawn names, not its parent's", async () => {
  let h = await harness()
  let using = {
    entity: { eid: 'u' },
    entry: { session: 'p', seq: 1 },
    using: { grade: 'strong', work: 'code' },
  }
  let calls = ['a', 'b']
  h.g.apply([
    { entity: { eid: 'p' }, session: {} },
    using,
    ...calls.map((eid, i) => ({
      entity: { eid },
      entry: { session: 'p', seq: i + 2 },
      call: {},
    })),
  ])
  let spawn = sessionTools(h.g).find((t) => t.name == 'spawn')!
  let asked = async (model: string, call: string) => {
    let child = await spawn.run({ prompt: 'one', model }, {
      session: 'p',
      call: { entity: { eid: call } },
      entries: () => Promise.resolve([using]),
    }) as string
    let [input] = await h.g.read(line`.entry.session=${child}&.using&*`)
    return input.using as Comp
  }
  assertEquals(await asked('small', 'a'), { grade: 'small', work: 'code' })
  let named = await asked('opus', 'b')
  assertEquals([named.grade, !!named.model], [undefined, true])
  h.close()
})
