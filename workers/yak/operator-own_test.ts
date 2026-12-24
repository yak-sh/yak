// An Operator turn holds its own store's composed tools over the store as its
// person reads it (@yaks/operator/operator-own): every one of them, called as
// the model calls it, answers nothing of another person's.
import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { wordsOf } from '@yaks/session'
import { sessionDoc } from '@yaks/session/vocab'
import { toolEid } from '@yaks/tools'
import { toolsIn } from '@yaks/vocab/tools'
import { platform } from './directory-probe.ts'
import { directoryOf } from './directory.ts'
import { operatorContext, operatorRoster } from './operator.ts'
import { operatorMemory } from './operator-testing.ts'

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

test("a turn is offered none of @yaks/session's composed tools by its roster", async () => {
  let ctx = await operatorContext(env, { person: ada }, space, () => dir)
  let offered = (await operatorRoster(ctx, store, { space: eid }))
    .map((t) => t.name)
  let composed = toolsIn([sessionDoc]).map((d) => d.name!)
  ok(composed.includes('claim_take'))
  equal(offered.filter((name) => composed.includes(name)), [])
})
