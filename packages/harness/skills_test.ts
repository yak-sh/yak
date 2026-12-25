// Native skills read graph instructions without asking a machine for files.
import { memory } from './memory.ts'
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { type Bundle, graph, status } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { wordsOf } from '@yaks/session'
import { skillItems } from './skills.ts'
import { skillTools } from './tools.ts'

let schema = memory()
let vocab = schema.g.vocab
schema.close()
let skillFile = '.claude/skills/checking/SKILL.md'
let fixture = async () => {
  let g = graph({ vocab, storage: ram(vocab) })
  let h = { g, close: () => {} }
  await h.g.apply([{
    entity: { eid: 'unavailable-computer' },
    machine: { address: 'missing://computer' },
  }, {
    entity: { eid: 'unavailable-machine' },
    workspace: { machine: 'unavailable-computer', root: '/unavailable' },
  }, {
    entity: { eid: 'session' },
    session: {},
    home: { workspace: 'unavailable-machine' },
  }, {
    entity: { eid: 'checking' },
    skill: {},
    doc: { title: 'checking', body: 'Check observable behavior' },
    content: { body: 'Exact graph instructions\n' },
  }])
  let tools = skillTools(h.g)
  let catalogue = async () =>
    (await skillItems(h.g, { session: 'session', tools }))
      .map((item) => 'text' in item ? item.text : '').join('\n')
  // A model's calls already exist when the tool executes. Keep admission
  // setup outside the action these cases measure, with a fresh call per load.
  let calls: Bundle[] = Array.from({ length: 3 }, (_, i) => ({
    entity: { eid: crypto.randomUUID() },
    call: { id: 'skill-' + i },
    entry: { session: 'session' },
  }))
  await h.g.apply(calls)
  let load = async (skill = 'checking') => {
    let call = calls.shift()!

    let result = wordsOf(
      await tools[0].run({ skill }, {
        session: 'session',
        call,
        entries: () => Promise.resolve([call]),
      }),
    )
    return { call, result }
  }
  // The tool catalogue is installed before a running session makes requests.
  // Prime that setup with its own call; measured loads still use fresh calls.
  await catalogue()
  await load()
  return { ...h, tools, catalogue, load }
}
let exact = await fixture()
let edits = await fixture()
let removed = await fixture()
let manual = await fixture()
await manual.g.apply([{
  entity: { eid: 'checking' },
  skill: { invoke: 'user' },
}])
let ambiguous = await fixture()
await ambiguous.g.apply([{
  entity: { eid: 'duplicate' },
  skill: {},
  doc: { title: 'checking', body: 'Another repository' },
  content: { body: 'Different instructions' },
}])

let scoped = await fixture()
await scoped.g.apply([
  { entity: { eid: 'repository' }, repository: { common: '/repo/.git' } },
  {
    entity: { eid: 'project' },
    project: {},
    repo: { repository: 'repository' },
  },
  { entity: { eid: 'session' }, filed: { project: 'project' } },
  {
    entity: { eid: '$location' },
    file: {
      root: 'repository',
      path: skillFile,
    },
  },
  {
    entity: { eid: '$link' },
    edge: { from: 'checking', to: '$location' },
    references: {},
  },
  {
    entity: { eid: 'other' },
    skill: {},
    doc: { title: 'checking', body: 'Unrelated repository' },
    content: { body: 'Wrong instructions' },
  },
])

// A session in a checkout of one repository, on a task filed under a project
// of another: the checkout says which skills it has.
let elsewhere = await fixture()
await elsewhere.g.apply([
  { entity: { eid: 'here' }, repository: { common: '/here/.git' } },
  { entity: { eid: 'there' }, repository: { common: '/there/.git' } },
  {
    entity: { eid: 'unavailable-machine' },
    worktree: { repository: 'here', gitdir: '/here/.git/worktrees/one' },
  },
  { entity: { eid: 'project' }, project: {}, repo: { repository: 'there' } },
  { entity: { eid: 'session' }, filed: { project: 'project' } },
  { entity: { eid: '$here' }, file: { root: 'here', path: skillFile } },
  { entity: { eid: '$there' }, file: { root: 'there', path: skillFile } },
  {
    entity: { eid: '$link' },
    edge: { from: 'checking', to: '$here' },
    references: {},
  },
  {
    entity: { eid: 'other' },
    skill: {},
    doc: { title: 'checking', body: 'The task project' },
    content: { body: 'Wrong instructions' },
  },
  {
    entity: { eid: '$other-link' },
    edge: { from: 'other', to: '$there' },
    references: {},
  },
])
let elsewhereCatalogue = await elsewhere.catalogue()
let elsewhereLoad = await elsewhere.load()
test('a session has the skills of the repository it is checked out in', () => {
  assert(elsewhereCatalogue.includes('Check observable behavior'))
  assert(!elsewhereCatalogue.includes('The task project'))
  assert(elsewhereLoad.result.includes('Exact graph instructions'))
})

test('native session project scopes matching skill titles to its repository', async () => {
  try {
    let catalogue = await scoped.catalogue()
    assert(catalogue.includes('Check observable behavior'))
    assert(!catalogue.includes('Unrelated repository'))
  } finally {
    scoped.close()
  }
})

// Capture graph-runner integrations with their complete stored receipts; cases
// below check each result separately from catalogue generation.
let scopedLoad = await scoped.load()
test('scoped skill loading returns only the selected repository instructions', () => {
  let { result } = scopedLoad
  assert(result.includes('Exact graph instructions'))
  assert(result.includes('.claude/skills/checking'))
  assert(!result.includes('Wrong instructions'))
})

test('native skills discover descriptions and load attributed graph instructions without a machine', async () => {
  try {
    let catalogue = await exact.catalogue()
    assert(catalogue.includes('Check observable behavior'))
    assert(!catalogue.includes('Exact graph instructions'))
  } finally {
    exact.close()
  }
})

let exactLoad = await exact.load()
test('native skill loading attributes graph instructions without a machine', async () => {
  try {
    let { call, result } = exactLoad
    assert(result.includes('Exact graph instructions\n'))
    // The transcript's call is the only record of the load.
    assertEquals(
      (await exact.g.read('.call.to')).map((b) => b.entity.eid),
      [],
    )
    assertEquals((await exact.g.get([call.entity.eid])).length, 1)
    assertEquals(
      await skillItems(exact.g, {
        session: 'session',
        tools: [],
      }),
      [],
    )
  } finally {
    exact.close()
  }
})

// Both fixtures have already served the initial catalogue and instructions.
// Edits occur between requests; the next request must not reuse those values.
await edits.g.apply([{
  entity: { eid: 'checking' },
  doc: { body: 'Changed description' },
  content: { body: 'Changed instructions' },
}])
await removed.g.apply([{ entity: { eid: 'checking' }, skill: null }])

test('graph skill edits reach the next native catalogue', async () => {
  assert((await edits.catalogue()).includes('Changed description'))
})
let editedLoad = await edits.load()
test('graph skill edits reach the next native instruction load', () => {
  assert(editedLoad.result.includes('Changed instructions'))
})
test('graph skill removals reach the next native catalogue', async () => {
  assertEquals(await removed.catalogue(), '')
})
// A refused load is thrown as a refusal, which the session's runner answers
// as one; what it says is its message.
let refusal = (load: Promise<unknown>) =>
  load.then(() => '', (e: Error) => {
    assert(status(e) < 500)
    return e.message
  })

let removedLoad = await refusal(removed.load())
test('graph skill removals refuse the next native instruction load', () => {
  assertEquals(removedLoad, 'No skill named checking')
})

let manualLoad = await refusal(manual.load())
test('user-only graph skills stay hidden and refuse model loading', async () => {
  try {
    assertEquals(await manual.catalogue(), '')
    assert(manualLoad.includes('user invocation only'))
    assert(!manualLoad.includes('Exact graph instructions'))
  } finally {
    manual.close()
  }
})

let ambiguousCatalogue = await ambiguous.catalogue()
test('a title two skills hold is not offered', () => {
  assertEquals(ambiguousCatalogue, '')
})

let ambiguousLoad = await refusal(ambiguous.load())
test('ambiguous graph skill names refuse rather than loading another repository', () => {
  try {
    assert(ambiguousLoad.includes('more than one repository'))
    assert(!ambiguousLoad.includes('Different instructions'))
  } finally {
    ambiguous.close()
  }
})
