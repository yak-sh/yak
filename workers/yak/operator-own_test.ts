// An Operator turn holds its own store's composed tools over the store as its
// person reads it (@yaks/operator/operator-own): every one of them, called as
// the model calls it, answers nothing of another person's.
import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { own } from '@yaks/operator/operator-own'
import { line as query } from '@yaks/query'
import { wordsOf } from '@yaks/session'
import { sessionDoc } from '@yaks/session/vocab'
import { toolEid } from '@yaks/tools'
import { toolsIn } from '@yaks/vocab/tools'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { operatorContext, operatorRoster } from './operator-lent.ts'
import { operatorMemory } from '@yaks/operator/testing'

let { env } = platform('operator-own')
let [ada, bea] = [mint(), mint()]
let dir = directoryOf(env.STORE)
let eid = await dir.mint(ada, 'own', 'Own', {
  'x-yak-person': ada,
  'x-yak-role': 'owner',
})
let space = (await dir.at(eid))!
let store = operatorMemory()
let secret = 'appointment with the dentist'
let [conversation, request, line, memory] = [mint(), mint(), mint(), mint()]
let hidden = [request, line, memory]
await store.g.apply([
  {
    entity: { eid: conversation },
    session: {},
    operator_session: { person: ada, space: eid },
  },
  {
    entity: { eid: request },
    doc: { title: secret, body: secret },
    operator_request: { person: ada, space: eid, channel: 'chat' },
  },
  {
    entity: { eid: line },
    entry: { session: conversation },
    content: { body: secret },
  },
  {
    entity: { eid: memory },
    memory: {},
    doc: { body: secret },
    operator_memory: { person: ada },
  },
  // What nobody owns is the space's work, in view of every member.
  { entity: { eid: mint() }, memory: {}, doc: { body: 'the space shares' } },
], { trusted: true })

// What `person`'s turn is answered by each call, refusals included, each id
// it was asked of written `id`: an id that names nothing is echoed.
let answers = async (person: string) => {
  let ctx = await operatorContext(env, { person }, space, () => dir)
  let tools = await operatorRoster(ctx, store, { space: eid })
  let said = async (name: string, args: Record<string, unknown>) => {
    let call = { entity: { eid: mint() }, call: { to: toolEid(name), args } }
    let run = tools.find((t) => t.name == name)!.run
    let answer = await Promise.resolve(
      run(args, { session: mint(), call, entries: () => Promise.resolve([]) }),
    ).then(wordsOf, String)
    let asked = [args.id, ...(args.ids as string[] | undefined) ?? []]
    return asked.reduce<string>(
      (said, id) => id ? said.replaceAll(String(id), 'id') : said,
      `${name} ${answer}`,
    )
  }
  return Promise.all([
    ...['.entry', '.operator_request', '.memory', '.session', '.doc'].map((
      q,
    ) => said('graph_query', { self: true, q: `${q}&*` })),
    ...[...hidden, mint()].map((id) => said('graph_show', { self: true, id })),
    said('search', { self: true, words: 'dentist' }),
    said('memory_recall', { said: 'dentist' }),
    said('memory_recall', {}),
    said('memory_recall', { ids: [memory] }),
    said('task_list', {}),
  ])
}

test("an Operator turn's own tools answer nothing of another person's", async () => {
  ok((await answers(ada)).some((a) => a.includes(secret)), 'they read it')
  let theirs = await answers(bea)
  for (let answer of theirs) {
    ok(!answer.includes(secret), answer.slice(0, 300))
    ok(!hidden.some((id) => answer.includes(id)), answer.slice(0, 300))
  }
  // Another's row is answered as an id that names nothing is.
  equal(new Set(theirs.filter((a) => a.startsWith('graph_show'))).size, 1)
  ok(theirs.some((a) => a.includes('the space shares')), 'the space keeps')
})

// The connector declares a `conversation_projects` of its own, which lists the
// person's spaces and is offered whatever this package composes.
let composed = toolsIn([sessionDoc]).map((d) => d.name!)
  .filter((name) => name != 'conversation_projects')

test("a turn is offered @yaks/session's general tools, none that waits, shows dollars or needs a machine", async () => {
  let ctx = await operatorContext(env, { person: ada }, space, () => dir)
  let offered = (await operatorRoster(ctx, store, { space: eid }))
    .map((t) => t.name).filter((name) => composed.includes(name))
  equal(offered.sort(), [
    'claim_release',
    'claim_take',
    'session_list',
    'session_peek',
  ])
})

test("someone who doesn't write in the space is offered none of them", async () => {
  let ctx = await operatorContext(env, { person: bea }, space, () => dir)
  let offered = await operatorRoster(ctx, store, { space: eid, member: false })
  equal(offered.filter((t) => composed.includes(t.name)), [])
})

test('a turn follows and claims only what its person may see', async () => {
  let [shared, theirs, beas] = [mint(), mint(), mint()]
  await store.g.apply([
    { entity: { eid: shared }, task: {}, doc: { title: 'Shared work' } },
    {
      entity: { eid: theirs },
      task: {},
      operator_request: { person: ada, space: eid, channel: 'chat' },
      claim: { session: conversation },
    },
    {
      entity: { eid: beas },
      session: {},
      operator_session: { person: bea, space: eid },
    },
  ], { trusted: true })
  let as = async (person: string, session: string) => {
    let ctx = await operatorContext(env, { person }, space, () => dir)
    let tools = await operatorRoster(ctx, store, { space: eid })
    return (name: string, args: Record<string, unknown>) => {
      let call = { entity: { eid: mint() }, call: { to: toolEid(name), args } }
      return Promise.resolve().then(() =>
        tools.find((t) => t.name == name)!.run(args, {
          session,
          call,
          entries: () => Promise.resolve([]),
        })
      ).then(wordsOf, String)
    }
  }
  let holder = async (task: string) =>
    ((await store.g.get([task], ['claim']))[0].claim as
      | { session?: string }
      | undefined)?.session
  let [a, b] = [await as(ada, conversation), await as(bea, beas)]
  ok((await a('session_peek', { session: conversation })).includes(secret))
  ok(!(await b('session_peek', { session: conversation })).includes(secret))
  let listed = await b('session_list', { query: '.session' })
  ok(!listed.includes(conversation) && !listed.includes(secret), listed)
  ok(!/dollars|"cost"/.test(await a('session_list', {})))
  // Another person's own work can be neither claimed nor let go.
  await b('claim_release', { target: theirs })
  await b('claim_take', { target: theirs })
  equal(await holder(theirs), conversation)
  // Shared work is claimed as the turn's own session, and held against others.
  await b('claim_take', { target: shared })
  equal(await holder(shared), beas)
  await a('claim_take', { target: shared })
  equal(await holder(shared), beas)
  await b('claim_release', { target: shared })
  equal(await holder(shared), undefined)
})

test("a turn can't record its own answer to a decision as its person's", async () => {
  let decision = mint()
  await store.g.apply([{
    entity: { eid: decision },
    task: {},
    doc: { title: 'Which hymn?' },
    decision: {
      question: 'Which hymn?',
      choices: [{ label: 'First' }, { label: 'Second' }],
    },
  }], { trusted: true })
  let ctx = await operatorContext(env, { person: ada }, space, () => dir)
  let tools = await operatorRoster(ctx, store, { space: eid })
  let args = {
    self: true,
    bundles: [{
      entity: { eid: decision },
      decided: { choice: 'First' },
      $decider: ada,
    }],
  }
  let call = {
    entity: { eid: mint() },
    call: { to: toolEid('graph_apply'), args },
  }
  let said = await Promise.resolve().then(() =>
    tools.find((t) => t.name == 'graph_apply')!.run(args, {
      session: conversation,
      call,
      entries: () => Promise.resolve([]),
    })
  ).then(wordsOf, String)
  ok(said.includes('decision_relay'), said.slice(0, 300))
  equal((await store.g.get([decision]))[0].decided, undefined)
})

test("a turn's topic tools reach none of another person's topics", async () => {
  let [topic, note] = [mint(), mint()]
  await store.g.apply([
    {
      entity: { eid: topic },
      topic: { name: 'orthodontics' },
      doc: { title: 'Orthodontics', body: secret },
      operator_oracle: { person: ada, subject: eid },
    },
    { entity: { eid: note }, doc: { title: 'A shared note' } },
  ], { trusted: true })
  let as = async (person: string) => {
    let ctx = await operatorContext(env, { person }, space, () => dir)
    let tools = await operatorRoster(ctx, store, { space: eid })
    return (name: string, args: Record<string, unknown>) => {
      let call = { entity: { eid: mint() }, call: { to: toolEid(name), args } }
      return Promise.resolve().then(() =>
        tools.find((t) => t.name == name)!.run(args, {
          session: conversation,
          call,
          entries: () => Promise.resolve([]),
        })
      ).then(wordsOf, String)
    }
  }
  let [a, b] = [await as(ada), await as(bea)]
  ok((await a('topic_find', { said: 'orthodontics' })).includes(secret))
  ok((await a('topic_read', { topic })).includes(secret))
  ok(!(await b('topic_find', { said: 'orthodontics' })).includes(topic))
  ok(!(await b('topic_read', { topic })).includes(secret))
  await b('topic_add', { topic, ids: [note] })
  equal(await store.g.read(query`.contains&.edge.from=${topic}`), [])
})

test('a turn holds none of the tools the store keeps for itself or a command line', () => {
  let names = own(store, { person: ada, member: true }).tools.map((t) => t.name)
  let checkout = ['land', 'edit_list', 'cites_check', 'cites_verify']
  let kept = ['serve', 'effect_check', 'effect_retry', 'effect_drop']
    .concat('result_query', 'result_wait', 'vector_check')
    .concat(checkout)
    .concat('mail_send', 'mail_reply', 'mail_show', 'mail_check', 'text_send')
  equal(kept.filter((name) => names.includes(name)), [])
  // They are composed, so it is the turn that leaves them out.
  let all = store.over({ graph: store.g }).list().map((t) => t.name)
  ok(all.includes('serve') && all.includes('effect_retry'))
  equal(checkout.filter((name) => !all.includes(name)), [])
  ok(all.includes('mail_send') && all.includes('text_send'))
})

test("a persona is read with none of another person's documents", async () => {
  let [persona, shared] = [mint(), mint()]
  let carries = (to: string) => ({
    entity: { eid: mint() },
    contains: {},
    edge: { from: persona, to },
  })
  await store.g.apply([
    {
      entity: { eid: persona },
      persona: {},
      doc: { title: 'Choir clerk', body: 'Keep the hymn list.' },
    },
    {
      entity: { eid: shared },
      memory: {},
      doc: { title: 'Rehearsal', body: 'Rehearsal is on Thursday' },
    },
    carries(shared),
    carries(memory),
  ], { trusted: true })
  let as = async (person: string) => {
    let ctx = await operatorContext(env, { person }, space, () => dir)
    let tools = await operatorRoster(ctx, store, { space: eid })
    ok(!tools.some((t) => t.name == 'persona_sync'), 'it writes no checkout')
    let args = { persona }
    let call = {
      entity: { eid: mint() },
      call: { to: toolEid('persona_read'), args },
    }
    return Promise.resolve(
      tools.find((t) => t.name == 'persona_read')!.run(args, {
        session: conversation,
        call,
        entries: () => Promise.resolve([]),
      }),
    ).then(wordsOf, String)
  }
  let [a, b] = [await as(ada), await as(bea)]
  ok(a.includes('Rehearsal is on Thursday') && a.includes(secret), a)
  ok(b.includes('Rehearsal is on Thursday') && !b.includes(secret), b)
})

test("a turn's write naming its own task lands in its own store without self", async () => {
  let [named, numbered, theirs] = [mint(), mint(), mint()]
  await store.g.apply([
    { entity: { eid: named }, task: {}, doc: { title: 'By id' } },
    { entity: { eid: numbered }, task: {}, doc: { title: 'By number' } },
    {
      entity: { eid: theirs },
      task: {},
      operator_request: { person: bea, space: eid, channel: 'chat' },
    },
  ], { trusted: true })
  let ctx = await operatorContext(env, { person: ada }, space, () => dir)
  let tools = await operatorRoster(ctx, store, {
    space: eid,
    session: conversation,
  })
  let close = async (id: string) => {
    let args = { bundles: [{ entity: { eid: id }, completed: {} }] }
    let call = {
      entity: { eid: mint() },
      call: { to: toolEid('graph_apply'), args },
    }
    return await Promise.resolve().then(() =>
      tools.find((t) => t.name == 'graph_apply')!.run(args, {
        session: conversation,
        call,
        entries: () => Promise.resolve([]),
      })
    ).then((out) => JSON.stringify(out), String)
  }
  let done = async (id: string) => (await store.g.get([id]))[0].completed
  let [row] = await store.g.get([numbered], [])
  let said = await close(named)
  ok(await done(named), said)
  // Its own row is no stranger's words.
  ok(!said.includes('"heard"'), said)
  let counted = await close(`T-${row.entity.num}`)
  ok(await done(numbered), counted)
  await close(theirs)
  equal(await done(theirs), undefined)
})

test("a turn's text edit of its own task reads the text it changes without self", async () => {
  let task = mint()
  await store.g.apply([
    { entity: { eid: task }, task: {}, doc: { title: 'Pack', body: 'Socks.' } },
  ], { trusted: true })
  let body = async () =>
    ((await store.g.get([task]))[0].doc as { body: string }).body
  let ctx = await operatorContext(env, { person: ada }, space, () => dir)
  let tools = await operatorRoster(ctx, store, {
    space: eid,
    session: conversation,
  })
  let append = async (text: string, was?: string, more = {}) => {
    let edit = { path: 'doc.body', append: text, ...was ? { was } : {} }
    let args = { edits: [{ id: task, text: [edit] }], ...more }
    let call = {
      entity: { eid: mint() },
      call: { to: toolEid('graph_apply'), args },
    }
    await tools.find((t) => t.name == 'graph_apply')!.run(args, {
      session: conversation,
      call,
      entries: () => Promise.resolve([]),
    })
  }
  await append(' Boots.')
  equal(await body(), 'Socks. Boots.')
  // A token for the text as it stands never lets an append replace it.
  await append(' Hat.', token(await body())!)
  equal(await body(), 'Socks. Boots. Hat.')
  // A last note beside the mark that closes the task, in one write.
  await append(' Done.', undefined, {
    bundles: [{ entity: { eid: task }, completed: {} }],
  })
  equal(await body(), 'Socks. Boots. Hat. Done.')
  ok((await store.g.get([task]))[0].completed)
})

test('task_list takes .in, for the space and for what is no app of it', async () => {
  let task = mint()
  await store.g.apply([
    { entity: { eid: task }, task: {}, doc: { title: 'Sweep the porch' } },
  ], { trusted: true })
  let ctx = await operatorContext(env, { person: ada }, space, () => dir)
  let tools = await operatorRoster(ctx, store, { space: eid })
  let list = (query: string) => {
    let args = { query, limit: 100 }
    let call = {
      entity: { eid: mint() },
      call: { to: toolEid('task_list'), args },
    }
    return Promise.resolve().then(() =>
      tools.find((t) => t.name == 'task_list')!.run(args, {
        session: conversation,
        call,
        entries: () => Promise.resolve([]),
      })
    ).then(wordsOf, String)
  }
  ok((await list('.task.status=open&.in=own')).includes('Sweep the porch'))
  ok(
    (await list('.task.status=open&.in=nope')).includes('no app you can reach'),
  )
})
