// The persona files: which files a graph says its checkouts hold, and a sync
// that writes them.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertMatch, assertThrows } from '@std/assert'
import type { Bundle, Graph } from '@yaks/graph'
import { memo, sync } from '@yaks/mirror'
import { checkout, fleet, nested } from './testing.ts'
import { link, personaFiles, personaMirror } from './files.ts'
import { agentPersona } from './agent.ts'

let then = (g: Graph, ...bundles: Bundle[]): Graph => (g.apply(bundles), g)

let texts = async (g: Graph) =>
  new Map((await personaFiles(g)).files.map((f) => [f.path, f.text]))

// Prepare the checkout's fixed projection once before reading its files.
let commonFiles = await personaFiles(fleet('/r'))
let commonTexts = new Map(commonFiles.files.map((f) => [f.path, f.text]))
let unnamedTexts = await texts(then(
  fleet('/r'),
  { entity: { eid: 'k1' }, key: null, alias: null },
))

test('the common persona is AGENTS.md; a specialist says only what it adds', () => {
  let by = commonTexts
  assertEquals([...by.keys()], [
    '/r/.tasks/AGENTS.md',
    '/r/.tasks/personas/coder.md',
  ])
  let common = by.get('/r/.tasks/AGENTS.md')!
  assertMatch(common, /^<!-- GENERATED from N-\d+ \(common\) — edit it in/)
  assert(common.includes('for everyone') && common.includes('first'), common)
  let coder = by.get('/r/.tasks/personas/coder.md')!
  assert(
    coder.startsWith('---\nname: coder\ndescription: "Coder"\n---\n<!-- '),
    coder,
  )
  assert(coder.includes('second') && !coder.includes('first'), coder)
})

test("a sub-project's personas are specialists in its parent's checkout", async () => {
  let by = await texts(nested('/r'))
  assertEquals(
    by.get('/r/.tasks/AGENTS.md'),
    (await texts(fleet('/r'))).get('/r/.tasks/AGENTS.md'),
  )
  let sub = by.get('/r/.tasks/personas/sub.md')!
  assert(sub.includes('for the sub') && sub.includes('third'), sub)
  assert(!sub.includes('first'), sub)
})

test('what the files say is every persona and document in them', () => {
  let { said } = commonFiles
  assertEquals([...said].sort(), ['m1', 'm2', 'n1', 'n2'])
})

test('a specialist with no name is named for its id', () => {
  assertMatch([...unnamedTexts.keys()][1], /\/personas\/n-\d+\.md$/)
})

test('an id kept as an alias is no name: the specialist keeps its own', async () => {
  let by = await texts(then(fleet('/r'), {
    entity: { eid: 'k9' },
    key: { of: 'n2', value: 'B-4568' },
    alias: {},
  }))
  assert(by.has('/r/.tasks/personas/coder.md'), [...by.keys()].join())
})

test('an agent file finds its persona by name, a name it was keyed by, or its id', async () => {
  let g = then(fleet('/r'), {
    entity: { eid: 'k8' },
    key: { of: 'n2', value: 'Taskmaster' },
    alias: {},
  })
  for (let name of ['coder', 'taskmaster']) {
    assertEquals(await agentPersona(g, name), 'n2', name)
  }
  assertEquals(await agentPersona(g, 'nobody'), undefined)
})

test('an archived project keeps what it last had', async () => {
  let archived = then(fleet('/r'), { entity: { eid: 'p1' }, archived: {} })
  assertEquals((await personaFiles(archived)).files, [])
})

test('a sync keeps the main checkout current, never a linked worktree', async () => {
  let root = Deno.makeTempDirSync()
  try {
    // A worktree cut by hand, which nothing marks, and first by path.
    let g = then(
      fleet(`${root}/main`),
      checkout('w3', `${root}/a`, `${root}/main/.git/worktrees/a`),
    )
    let mem = memo(`${root}/memo.json`)
    let synced = async () => sync((await personaMirror(g, mem)).binding)
    await synced()
    then(g, { entity: { eid: 'm1' }, doc: { body: 'first, revised' } })
    let file = `${root}/main/.tasks/AGENTS.md`
    assertEquals((await synced()).wrote, [file])
    assertMatch(Deno.readTextFileSync(file), /first, revised/)
    assertThrows(() => Deno.statSync(`${root}/a`))
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
})

test('a sync writes the files, removes a stale one, then has nothing to do', async () => {
  let root = Deno.makeTempDirSync()
  try {
    Deno.mkdirSync(`${root}/.tasks/personas`, { recursive: true })
    Deno.writeTextFileSync(`${root}/.tasks/personas/gone.md`, 'old\n')
    let g = fleet(root)
    let mem = memo(`${root}/memo.json`)
    let first = await sync((await personaMirror(g, mem)).binding)
    assertEquals(first.wrote.length, 2)
    assertEquals(first.removed, [`${root}/.tasks/personas/gone.md`])
    let again = await sync((await personaMirror(g, mem)).binding)
    assertEquals([again.wrote, again.removed], [[], []])
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
})

test("a specialist's link follows its file; a person's own agent stays", async () => {
  let root = Deno.makeTempDirSync()
  try {
    let agents = `${root}/.claude/agents`
    Deno.mkdirSync(agents, { recursive: true })
    Deno.symlinkSync('../../.tasks/personas/old.md', `${agents}/old.md`)
    Deno.symlinkSync('../../.tasks/personas/old.md', `${agents}/operator.md`)
    Deno.symlinkSync('../../elsewhere.md', `${agents}/theirs.md`)
    Deno.writeTextFileSync(`${agents}/mine.md`, 'mine\n')
    let g = fleet(root)
    let pass = async () => {
      let m = await personaMirror(g, memo(`${root}/memo.json`))
      await sync(m.binding)
      return link(m.links)
    }
    let first = await pass()
    assertEquals(first, {
      linked: [`${agents}/coder.md`],
      unlinked: [`${agents}/old.md`, `${agents}/operator.md`],
      failed: [],
    })
    assertMatch(
      Deno.readTextFileSync(`${agents}/coder.md`),
      /^---\nname: coder/,
    )
    assertEquals(
      [...Deno.readDirSync(agents)].map((e) => e.name).sort(),
      ['coder.md', 'mine.md', 'theirs.md'],
    )
    assertEquals(await pass(), { linked: [], unlinked: [], failed: [] })
    // A link of another name to a current file is as good as its own.
    Deno.removeSync(`${agents}/coder.md`)
    Deno.symlinkSync('../../.tasks/personas/coder.md', `${agents}/operator.md`)
    assertEquals(await pass(), { linked: [], unlinked: [], failed: [] })
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
})
