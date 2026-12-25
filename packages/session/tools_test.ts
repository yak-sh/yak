import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { taskDoc } from '@yaks/task'
import { sessionDoc } from './comp.ts'
import { counting, filler, ids, locked, pages, seed, store } from './testing.ts'
import { hooked, type Options, runs } from './tools.ts'
import { sessionEid } from './who.ts'
import { fleet, said as personas } from '../persona/testing.ts'
import { edgeKeywords } from '@yaks/edge'
import { kernelDoc } from '@yaks/kernel'
import { notifyDoc } from '@yaks/notify'

let vocab = loadVocab([docDoc, taskDoc, sessionDoc])

// The runs, built the way a host builds them: a facet is a factory now, and
// these tools take nothing from the host but its words.
let transcripts = new Map<string, string>()
let tools = runs({
  vocab,
  tailText: (path) => {
    let text = transcripts.get(String(path))
    return text == null ? undefined : { text, truncated: false }
  },
})

// The store, as far as these tools read it: a list of bundles and the queries
// they answer. Each tool asks one thing, so the stub answers by prefix — and
// a get by eid, which is the first rung of reaching a session by the word a
// caller said (./who.ts).
//
// `actor` is the run a door signed the call with: `via` the transcript, `by`
// whoever it speaks for.
let asked = (
  args: Record<string, unknown>,
  rows: Bundle[] = [],
  actor?: string,
): [Bundle, Graph] => [
  {
    entity: { eid: 'c1' },
    call: { args },
    ...(actor ? { created: { by: 'p1', via: actor } } : {}),
  },
  {
    vocab,
    address: () => new Map(),
    get: (eids: string[]) => rows.filter((b) => eids.includes(b.entity.eid)),
    read: (q: string) =>
      rows.filter((b) =>
        Object.entries(b.$match ?? {}).every(([k]) => String(q).includes(k))
      ),
  } as unknown as Graph,
]

// A row the stub answers for any query naming `on`.
let row = (b: Bundle, on: string): Bundle => ({ ...b, $match: { [on]: true } })

let comp = (b: Bundle, name: string) => b[name] as Comp

test('every session tool is declared and implemented', () => {
  let declared = loadTools(sessionDoc, tools).map((t) => t.name)
  assertEquals(declared.sort(), Object.keys(tools).sort())
})

test('a claim is taken for whoever is asking', async () => {
  let [said] = await tools.claim_take!(
    ...asked({ target: 't' }, [], 's'),
  ) as Bundle[]
  assertEquals(said.entity.eid, 't')
  assertEquals(comp(said, 'claim'), { session: 's' })
})

test('one word means one run: the lock and the wrap take the same --session', async () => {
  // The transcript, reachable by the eid it has and by the name its runner
  // gave it — and the claim row the lock leaves behind.
  let rows = [
    row({ entity: { eid: 's1' }, session: { id: 'abc' } }, 'session.id'),
    row({ entity: { eid: 's1' }, session: { id: 'abc' } }, 'eid'),
    row({ entity: { eid: 't1' } }, 'claim.session'),
  ]
  let [took] = await tools.claim_take!(
    ...asked({ target: 't1', session: 'abc' }, rows),
  ) as Bundle[]
  // The lock names the session, never the word the caller typed.
  assertEquals(comp(took, 'claim'), { session: 's1' })

  let [ended, , freed] = await tools.session_wrap!(
    ...asked({ session: 'abc', brief: 'done' }, rows),
  ) as Bundle[]
  assertEquals(comp(ended, 'session').ended, true)
  assertEquals([freed.entity.eid, freed.claim], ['t1', null])
})

test('a lock for a run nothing answers to is a refusal, not a lock', async () => {
  let threw = ''
  try {
    await tools.claim_take!(...asked({ target: 't', session: 'S-404' }))
  } catch (e) {
    threw = (e as Error).message
  }
  assertEquals(threw, 'no session answers to S-404')
})

test('nobody asking and nobody named is a refusal, not a lock', async () => {
  let threw = false
  try {
    await tools.claim_take!(...asked({ target: 't' }))
  } catch {
    threw = true
  }
  assert(threw)
})

test('a release drops the component', async () => {
  let [said] = await tools.claim_release!(...asked({ target: 't' })) as Bundle[]
  assertEquals(said.claim, null)
})

test('a hook payload names the session, where it started, its subagent and the agent it wears; anything else says nothing', () => {
  let none = { session: '', cwd: '', agent: '', wears: '' }
  assertEquals(hooked('{"session_id":"abc","cwd":"/r"}'), {
    ...none,
    session: 'abc',
    cwd: '/r',
  })
  assertEquals(hooked('{"session_id":"abc","agent_id":"a1"}'), {
    ...none,
    session: 'abc',
    agent: 'a1',
  })
  assertEquals(hooked('{"session_id":"abc","agent_type":"shep"}'), {
    ...none,
    session: 'abc',
    wears: 'shep',
  })
  assertEquals(hooked('not json at all'), none)
  assertEquals(hooked(undefined), none)
})

// The fleet @yaks/persona tests with: a checkout at /r whose project's common
// persona is n1, and a specialist n2, which the session `chose` wears. Context
// writes nothing itself, so every test reads the one graph.
let fleetVocab = loadVocab([...personas.docs, sessionDoc], [
  edgeKeywords,
])
let checkouts = fleet('/r', fleetVocab)
checkouts.apply([{
  entity: { eid: 's1' },
  session: { id: 'chose', persona: 'n2' },
}])
let wears = async (session_id: string, cwd: string, agent_type?: string) =>
  comp(
    (await tools.session_context!(
      {
        entity: { eid: 'c1' },
        call: {
          args: { hook: JSON.stringify({ session_id, cwd, agent_type }) },
        },
      },
      checkouts,
    ) as Bundle[])[0],
    'session',
  ).persona

test('a session wears the persona of the checkout it starts anywhere in', async () => {
  assertEquals(await wears('abc', '/r/agent/src'), 'n1')
  assertEquals(await wears('abc', '/elsewhere'), undefined)
})

test('a session that wears a persona keeps it', async () => {
  assertEquals(await wears('chose', '/r'), undefined)
})

test("a session started with an agent wears that agent's persona", async () => {
  assertEquals(await wears('abc', '/r', 'coder'), 'n2')
  assertEquals(await wears('chose', '/r', 'coder'), undefined)
})

// Saved queries: the common persona n1 contains "open", and n3, the persona
// p1's operator wears, contains "answered". Each is run as the hook speaks.
let asking = fleet('/r', fleetVocab)
asking.apply([
  {
    entity: { eid: 'q1' },
    doc: { title: 'open' },
    board: { query: '.doc.title=one' },
  },
  {
    entity: { eid: 'q2' },
    doc: { title: 'answered' },
    board: { query: '.doc.title=two' },
  },
  {
    entity: { eid: 'n3' },
    doc: { title: 'operator' },
    persona: { home: 'p1' },
  },
  { entity: { eid: 'p1' }, helper: { persona: 'n3' } },
  { entity: { eid: 'e1' }, edge: { from: 'n1', to: 'q1' }, contains: {} },
  { entity: { eid: 'e2' }, edge: { from: 'n3', to: 'q2' }, contains: {} },
  {
    entity: { eid: 's1' },
    session: { id: 'op', persona: 'n1', operator: true },
  },
  { entity: { eid: 's2' }, session: { id: 'plain', persona: 'n1' } },
  { entity: { eid: 's3' }, session: { id: 'coder', persona: 'n2' } },
])
let told = async (session: string) =>
  comp(
    (await tools.session_context!(
      { entity: { eid: 'c1' }, call: { args: { session } } },
      asking,
    ) as Bundle[])[1],
    'content',
  ).body as string
let headed = (body: string) =>
  body.split('\n\n').map((part) => part.split('\n').slice(0, 2))

test('a session is told the rows of the saved queries its persona contains', async () => {
  assertEquals(headed(await told('plain')), [
    ['## claimed', 'nothing'],
    ['## open', '- M-1 — one'],
  ])
  assertEquals(headed(await told('coder')), [['## claimed', 'nothing']])
})

test("an operator is told its operator persona's queries too", async () => {
  assertEquals(headed(await told('op')).slice(0, 3), [
    ['## claimed', 'nothing'],
    ['## open', '- M-1 — one'],
    ['## answered', '- M-2 — two'],
  ])
})

// A caller naming a transcript by its eid, as an MCP connection names its own:
// the transcript keeps the id it is found by.
let named = async (session: string) =>
  comp(
    (await tools.session_context!(
      { entity: { eid: 'c1' }, call: { args: { session, actor: 'p1' } } },
      checkouts,
    ) as Bundle[])[0],
    'session',
  )

test('naming a transcript by its eid keeps its own id', async () => {
  assertEquals((await named('s1')).id, undefined)
  assertEquals((await named('s1')).actor, 'p1')
  assertEquals((await named('fresh')).id, 'fresh')
})

// A subagent starting, as its harness's SubagentStart hook reports it: once
// new, and again once its session is written.
let starting = fleet('/r', fleetVocab)
await starting.apply([{ entity: { eid: 's1' }, session: { id: 'chose' } }])
let start = async () =>
  await tools.session_context!(
    {
      entity: { eid: 'c1' },
      call: {
        args: { hook: '{"session_id":"chose","agent_id":"a1","cwd":"/r"}' },
      },
    },
    starting,
  ) as Bundle[]
let [child] = await start()
await starting.apply([child])
let restarted = await start()

test('a subagent starting is written as a session its parent spawned', () => {
  assertEquals(child.entity.eid, sessionEid('a1', 'chose'))
  assertEquals(child.session, { id: 'a1' })
  assertEquals(child.spawned, { parent: 's1' })
})

test('a subagent already written is not written again', () => {
  assertEquals(restarted, [])
})

test('a session nobody has seen is minted, holding nothing', async () => {
  let said = await tools.session_context!(
    ...asked({ hook: '{"session_id":"abc"}', actor: 'p1' }),
  ) as Bundle[]
  assertEquals(comp(said[0], 'session'), {
    id: 'abc',
    ended: null,
    actor: 'p1',
  })
  assert(said[0].entity.eid.startsWith('$'))
  assertEquals(comp(said[1], 'content').body, '## claimed\nnothing')
})

test('a session that exists is handed back what it was in the middle of', async () => {
  let rows = [
    row(
      {
        entity: { eid: 's1', prefix: 'S', num: 3 },
        session: { id: 'abc', actor: 'p1' },
      },
      'session.id',
    ),
    // Under lease, and still a task: `claim` is a kind too, and a task says
    // it sorts before one (@yaks/task's vocabulary), so the line reads T-7.
    row(
      {
        entity: { eid: 't1', prefix: 'T', num: 7 },
        task: {},
        doc: { title: 'ship it' },
        claim: { session: 's1' },
      },
      'claim.session',
    ),
  ]
  let said = await tools.session_context!(
    ...asked({ session: 'abc' }, rows),
  ) as Bundle[]
  assertEquals(said[0].entity.eid, 's1')
  assertEquals(
    comp(said[1], 'content').body,
    ['## claimed', '- T-7 — ship it'].join('\n'),
  )
})

test('a held task is said with every ask made of its work, oldest first', async () => {
  let rows = [
    row({ entity: { eid: 's1' }, session: { id: 'abc' } }, 'session.id'),
    row({
      entity: { eid: 't1', prefix: 'T', num: 7 },
      task: {},
      doc: { title: 'ship it' },
      claim: { session: 's1' },
    }, 'claim.session'),
    // Read by eid alone: no query names it.
    row({ entity: { eid: 'p9' }, doc: { title: 'Jeff' } }, 'by eid'),
    ...['keep the gradient', 'and the mascot\nper section'].map((body, i) =>
      row({
        entity: { eid: `k${i}`, prefix: 'C', num: i + 1 },
        doc: { body },
        comment: { target: 't1' },
        knock: { target: 's1', from: 'p9' },
      }, 'comment.target')
    ),
  ]
  // Asks are comments that knocked: words the kernel and @yaks/notify say.
  let [call, g] = asked({ session: 'abc' }, rows)
  let words = loadVocab(
    [kernelDoc, docDoc, taskDoc, sessionDoc, notifyDoc],
  )
  let said = await tools.session_context!(
    call,
    { ...g, vocab: words } as Graph,
  ) as Bundle[]
  assertEquals(
    comp(said[1], 'content').body,
    [
      '## claimed',
      '- T-7 — ship it',
      '  asked so far, oldest first:',
      '  - C-1 from Jeff: keep the gradient',
      '  - C-2 from Jeff: and the mascot',
      '    per section',
    ].join('\n'),
  )
})

test('only an operator session is told to keep its listener running', async () => {
  let body = async (operator: boolean) =>
    comp(
      (await tools.session_context!(
        ...asked({ session: 'abc' }, [row(
          { entity: { eid: 's1' }, session: { id: 'abc', operator } },
          'session.id',
        )]),
      ) as Bundle[])[1],
      'content',
    ).body as string
  assert((await body(true)).includes('yak session listen --session abc --once'))
  assert((await body(true)).includes('Only the main session runs it'))
  assert(!(await body(false)).includes('listen'))
})

test('session context resumes a numbered transcript through an ordinary write', async () => {
  let g = locked(store())
  await g.apply([{ entity: { eid: ids.run1 }, session: { ended: true } }])
  let [before] = await g.get([ids.run1])
  let said = await runs({ vocab: pages }).session_context!(
    { entity: { eid: 'c1' }, call: { args: { session: 'one' } } },
    g,
  ) as Bundle[]
  await g.apply([said[0]])
  let [after] = await g.get([ids.run1])
  assertEquals(after.entity, before.entity)
  assertEquals(after.session, { id: 'one' })
})

test('a wrap records the account and lets go of everything', async () => {
  let rows = [
    row({ entity: { eid: 's1' }, session: { id: 'abc' } }, 'session.id'),
    row({ entity: { eid: 't1' } }, 'claim.session'),
    row({ entity: { eid: 't2' } }, 'claim.session'),
  ]
  let said = await tools.session_wrap!(
    ...asked({ hook: '{"session_id":"abc"}', brief: 'did the thing' }, rows),
  ) as Bundle[]
  assertEquals(comp(said[0], 'session').ended, true)
  assertEquals(comp(said[1], 'brief'), { text: 'did the thing' })
  assertEquals(said.slice(2).map((b) => [b.entity.eid, b.claim]), [
    ['t1', null],
    ['t2', null],
  ])
})

test('a session nobody reified wraps to nothing', async () => {
  assertEquals(await tools.session_wrap!(...asked({ session: 'gone' })), [])
})

test('a brief lands on the transcript wearing that name', async () => {
  let rows = [
    row({ entity: { eid: 's1' }, session: { id: 'abc' } }, 'session.id'),
  ]
  let [said] = await tools.session_brief!(
    ...asked({ session: 'abc', text: 'did the thing' }, rows),
  ) as Bundle[]
  assertEquals(said.entity.eid, 's1')
  assertEquals(comp(said, 'brief'), { text: 'did the thing' })
})

test('a brief with no named session lands on the calling session', async () => {
  let [said] = await tools.session_brief!(
    ...asked({ text: 'did the thing' }, [], 's1'),
  ) as Bundle[]
  assertEquals(said.entity.eid, 's1')
  assertEquals(comp(said, 'brief'), { text: 'did the thing' })
})

test('a named transcript takes precedence over the calling session', async () => {
  for (
    let args of [
      { session: 'abc', hook: '{"session_id":"other"}' },
      { hook: '{"session_id":"abc"}' },
    ]
  ) {
    let rows = [
      row({ entity: { eid: 's1' }, session: { id: 'abc' } }, 'session.id'),
    ]
    let [said] = await tools.session_brief!(
      ...asked({ ...args, text: 'did the thing' }, rows, 's2'),
    ) as Bundle[]
    assertEquals(said.entity.eid, 's1')
    assertEquals(comp(said, 'brief'), { text: 'did the thing' })
  }
})

test('a brief for a transcript nobody reified reifies it, never the word', async () => {
  let [said] = await tools.session_brief!(
    ...asked({ session: 'S-37703', text: 'did the thing' }),
  ) as Bundle[]
  // Not `S-37703` — a human id is not an eid, and writing it as one would mint
  // an entity called that.
  assertEquals(said.entity.eid, '$session')
  assertEquals(comp(said, 'session'), { id: 'S-37703' })
  assertEquals(comp(said, 'brief'), { text: 'did the thing' })
})

// ---- the checks ------------------------------------------------------------
//
// These read a whole graph rather than the stub above — a lock's holder, and
// the entries that say what a transcript is doing — so they run over the same
// in-memory store the rest of this package's tests use.

// One check run, as a host would call it.
let checkup = async (
  name: 'claim_check' | 'session_check',
  g: Graph,
  options: Options = {},
) => {
  let [said] = await runs({ vocab: pages }, options)[name](
    { entity: { eid: 'c1' }, call: { args: {} } },
    g,
  ) as Bundle[]
  return {
    body: String((said.content as Comp).body),
    level: (said.finding as Comp | undefined)?.level,
  }
}

let ago = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString()

// A page locked by `run1`, plus whatever entries the case gives that run.
let rigged = (...entries: Bundle[]) => {
  let s = store({ status: true })
  seed(
    s,
    { entity: { eid: ids.p1 }, claim: { session: ids.run1 } },
    ...entries,
  )
  return locked(s)
}

let line = (seq: number, at: string, comps: Bundle) => ({
  ...comps,
  entry: { session: ids.run1, seq },
  created: { at },
})

test('a lock held by a live transcript is nothing to report', async () => {
  let g = rigged(
    line(1, ago(0.1), { entity: { eid: 'l1' }, content: { body: 'go' } }),
  )
  assertEquals((await checkup('claim_check', g)).level, undefined)
})

test('a lock held by a stopped transcript is a warn', async () => {
  let g = rigged(
    line(1, ago(1), { entity: { eid: 'l1' }, content: { body: 'go' } }),
    line(2, ago(1), { entity: { eid: 'l2' }, stop: {} }),
  )
  let said = await checkup('claim_check', g)
  assertEquals(said.level, 'warn')
  assert(said.body.includes('whose transcript stopped'), said.body)
})

test('a lock naming no session at all is a warn', async () => {
  let s = store()
  seed(s, { entity: { eid: ids.p1 }, claim: { session: ids.gone } })
  let said = await checkup('claim_check', locked(s))
  assertEquals(said.level, 'warn')
  assert(said.body.includes('has no session for'), said.body)
})

test('a transcript owed a turn for hours is a warn', async () => {
  let g = rigged(
    line(1, ago(9), {
      entity: { eid: 'l1' },
      content: { body: 'go' },
      using: {},
    }),
  )
  let said = await checkup('session_check', g)
  assertEquals(said.level, 'warn')
  assert(said.body.includes('has been pending since'), said.body)
  // The headline agrees with what was found.
  assertEquals(
    said.body.split('\n')[0],
    '1 finding(s) against: no transcript has stalled',
  )
})

// Nothing asked the runner, so the turn is a harness's to take, and one that
// never came back is owed an answer, not a turn.
test('a harness transcript owed an answer for hours is a warn', async () => {
  let g = rigged(
    line(1, ago(9), { entity: { eid: 'l1' }, content: { body: 'go' } }),
  )
  let said = await checkup('session_check', g)
  assertEquals(said.level, 'warn')
  assert(said.body.includes('has been running since'), said.body)
})

test('a stall check reads the newest line of a long transcript, not every line', async () => {
  let g = rigged(
    ...filler(ids.run1, 200),
    line(201, ago(9), { entity: { eid: 'l1' }, content: { body: 'go' } }),
  )
  let read = counting(g)
  let said = await checkup('session_check', g)
  assert(said.body.includes('has been running since'), said.body)
  assert(read() < 30, `read ${read()} rows`)
})

test('a transcript owed an answer since a moment ago is working', async () => {
  let g = rigged(
    line(1, ago(0.1), { entity: { eid: 'l1' }, content: { body: 'go' } }),
  )
  assertEquals((await checkup('session_check', g)).level, undefined)
})

test('a settled transcript is never stalled, however old', async () => {
  let g = rigged(
    line(1, ago(99), { entity: { eid: 'l1' }, content: { body: 'go' } }),
    line(2, ago(99), {
      entity: { eid: 'l2' },
      content: { body: 'done' },
      output: { source: 'l1' },
    }),
  )
  assertEquals((await checkup('session_check', g)).level, undefined)
})

// The prompt event is read-only and needs no session lookup or claim read.
let promptTranscript = '/prompt.jsonl'
transcripts.set(
  promptTranscript,
  JSON.stringify({
    type: 'assistant',
    timestamp: '2026-10-16T14:58:00.000Z',
    message: { stop_reason: 'end_turn' },
  }) + '\n',
)
test('prompt context returns only one line and never consults the graph', async () => {
  let graph = new Proxy({} as Graph, {
    get: () => {
      throw new Error('prompt hook touched the graph')
    },
  })
  let call = (path: string): Bundle => ({
    entity: { eid: 'prompt-call' },
    call: {
      args: {
        hook: JSON.stringify({
          hook_event_name: 'UserPromptSubmit',
          session_id: 'abc',
          transcript_path: path,
          prompt: 'hi',
        }),
      },
    },
  })
  let rows = await tools.session_context!(
    call(promptTranscript),
    graph,
  ) as Bundle[]
  assertEquals(rows.length, 1)
  assertEquals(Object.keys(rows[0]).sort(), ['content', 'entity', 'output'])
  let body = String(comp(rows[0], 'content').body)
  assertEquals(body.split('\n').length, 1)
  assertEquals(
    body.endsWith('previous reply ended: 2026-10-16T14:58:00.000Z.'),
    true,
  )
  assertEquals(
    await tools.session_context!(call(promptTranscript + '.missing'), graph),
    [],
  )
})

test('a tool that needs a machine runs where its host finds one, and is refused elsewhere', async () => {
  let call: Bundle = {
    entity: { eid: 'listening' },
    call: { args: { session: 'nobody' } },
  }
  let [, g] = asked({ session: 'nobody' }, [])
  let said = (host: Parameters<typeof runs>[0]) =>
    Promise.resolve(runs(host).session_listen!(call, g)).then(
      () => 'ran',
      (error) => String(error.message),
    )
  assert((await said({ vocab })).includes('served from none'))
  let load = <M>(_: string, name: string) =>
    import(`./${name}.ts`) as Promise<M>
  assertEquals(
    await said({ vocab, load }),
    'no session answers to nobody',
  )
})
