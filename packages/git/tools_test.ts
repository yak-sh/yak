// The citation tools, handed a call the way a runner hands it over. A tool
// is a function from its call to bundles: nothing here opens a store, and what
// the answer lands as is the runner's, tested where the runner is.
//
// A graph entity's content is checked without a checkout or subprocess.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { type Bundle, type Graph, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadTools } from '@yaks/graph/tools'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeEid, edgeKeywords, edges } from '@yaks/edge'
import { fileDoc } from '@yaks/file/vocab'
import { fileOf } from '@yaks/file'
import { content, kernel, kernelDoc } from '@yaks/kernel'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { machineDoc } from '@yaks/machine/vocab'
import { line } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { short } from '@yaks/id'
import { provenanceDoc } from '@yaks/provenance'
import { gitDoc } from './comp.ts'
import { landing, runs } from './tools.ts'
import { land, type Run } from './land.ts'
import { editing, editingLines } from './editing.ts'
import { runner, toolsDoc } from '@yaks/tools'
import { faulted, toolEid } from '@yaks/tools/result'
import { localFilesystem, locate, repositoryEid } from './host.ts'

let tools = runs()
let vocab = loadVocab(
  [kernelDoc, docDoc, edgeDoc, keyDoc, machineDoc, fileDoc, gitDoc],
  [edgeKeywords, keyKeywords],
)

// A call made from `cwd` (none, where it is empty), and a graph over a fixed
// set of bundles: `read` answers the citations among them, or this computer
// when asked for it, and `get` answers by id, which is all these two tools
// ask for.
let asked = (
  args: Record<string, unknown>,
  bundles: Bundle[],
  cwd = '',
): [Bundle, Graph] => [
  {
    entity: { eid: 'call-1' },
    call: { args },
    ...(cwd ? { process: { cwd } } : {}),
  },
  {
    vocab,
    read: (q: unknown) =>
      Promise.resolve(
        bundles.filter((b) => typeof q == 'string' ? b.machine : b.cites),
      ),
    address: (ids: string[]) => new Map(ids.map((i) => [i, i])),
    get: (eids: string[]) =>
      Promise.resolve(bundles.filter((b) => eids.includes(b.entity.eid))),
  } as unknown as Graph,
]

let body = (answer: Bundle[]) => String((answer[0].content as Bundle).body)

test('edit list refuses a path outside the repository as caller input', async () => {
  await assertRejects(
    async () =>
      await tools.edit_list!(
        ...asked({ paths: ['../browser'] }, [], '/not-a-checkout'),
      ),
    Error,
    'relative to the repository root',
  )
})

let doc = (eid: string, num: number): Bundle => ({
  entity: { eid, num },
  doc: { title: 'a document' },
})

let repository = (eid: string): Bundle => ({ entity: { eid }, repository: {} })

let fileAt = (eid: string, path: string, root = 'repo-1'): Bundle => ({
  entity: { eid, num: 2 },
  file: { path, root },
})

let place = (eid: string, file: string, start: number, end: number) => ({
  entity: { eid },
  lines: { file, start, end },
  content: { body: 'let cap = 1' },
})

let cite = (from: string, to: string, extra: Partial<Bundle> = {}): Bundle => ({
  entity: { eid: `cite-${from}-${to}` },
  edge: { from, to },
  cites: {},
  ...extra,
})

test('every git tool is declared and implemented', () => {
  let declared = loadTools(gitDoc, tools).map((t) => t.name)
  assertEquals(declared.sort(), Object.keys(tools).sort())
})

test('a citation nobody has checked is a warning naming the place it points', async () => {
  let bundles = [
    doc('doc-1', 1),
    repository('repo-1'),
    fileAt('file-1', 'src/db.ts'),
    { entity: { eid: 'sym-1' }, symbol: { module: 'file-1', name: 'open' } },
    cite('doc-1', 'sym-1'),
  ]
  let answer = await tools.cites_check!(...asked({}, bundles))
  let said = body(answer)
  assert(said.includes('src/db.ts:open'), said)
  assert(said.includes('never checked'), said)
  // the id `verify` takes
  assert(said.includes('citedoc1sy: '), said)
  assertEquals((answer[0].finding as Bundle)?.level, 'warn')
})

test('a citation of an entity reports changed content without a checkout', async () => {
  let hash = content(vocab)(doc('design-1', 9))
  let bundles = [
    doc('doc-1', 1),
    { ...doc('design-1', 9), doc: { title: 'changed' } },
    cite('doc-1', 'design-1', {
      verified: { at: '2026-09-22T00:00:00Z' },
      cites: { hash },
    }),
  ]
  let answer = await tools.cites_check!(...asked({}, bundles))
  assert(body(answer).includes('cited content changed'), body(answer))
  assertEquals((answer[0].finding as Bundle)?.level, 'fail')
})

test('a citation of a removed entity is a failed check', async () => {
  let answer = await tools.cites_check!(...asked({}, [
    doc('doc-1', 1),
    cite('doc-1', 'gone', { verified: {}, cites: { hash: 'old' } }),
  ]))
  assert(body(answer).includes('cited entity is gone'), body(answer))
  assertEquals((answer[0].finding as Bundle)?.level, 'fail')
})

test('a place reads as its lines, and a citation of the file itself is the whole file', async () => {
  let bundles = [
    doc('doc-1', 1),
    doc('doc-2', 2),
    repository('repo-1'),
    fileAt('file-1', 'src/db.ts'),
    place('place-1', 'file-1', 3, 9),
    cite('doc-1', 'place-1'),
    cite('doc-2', 'file-1'),
  ]
  let said = body(await tools.cites_check!(...asked({}, bundles)))
  assert(said.includes('src/db.ts:3-9'), said)
  assert(said.includes('cites src/db.ts —'), said)
})

test('check is scoped by the entity citing, and by the file cited, its lines or its symbols', async () => {
  let bundles = [
    doc('doc-1', 1),
    doc('doc-2', 2),
    doc('doc-3', 3),
    repository('repo-1'),
    fileAt('file-1', 'src/db.ts'),
    fileAt('file-2', 'src/cli.ts'),
    place('place-1', 'file-2', 1, 2),
    cite('doc-1', 'file-1'),
    cite('doc-2', 'file-2'),
    cite('doc-3', 'place-1'),
  ]
  let mine = body(await tools.cites_check!(...asked({ of: 'doc-1' }, bundles)))
  assert(mine.includes('src/db.ts'), mine)
  assert(!mine.includes('src/cli.ts'), mine)
  let one = body(
    await tools.cites_check!(...asked({ path: 'src/cli.ts' }, bundles)),
  )
  assert(one.includes('cites src/cli.ts —'), one)
  assert(one.includes('src/cli.ts:1-2'), one)
  assert(!one.includes('src/db.ts'), one)
})

test('check takes a citation by its own id, and says when a scope selects none', async () => {
  let bundles = [
    doc('doc-1', 1),
    doc('design-1', 9),
    doc('design-2', 10),
    cite('doc-1', 'design-1'),
    cite('doc-1', 'design-2'),
  ]
  let check = async (of: string) =>
    body(await tools.cites_check!(...asked({ of }, bundles)))
  let one = await check('cite-doc-1-design-2')
  assert(one.startsWith('1 finding'), one)
  let none = await check('design-1')
  assert(none.includes('no citation was selected'), none)
})

test('a check with nothing to report still answers, and reports no fault', async () => {
  let answer = await tools.cites_check!(...asked({}, [doc('doc-1', 1)]))
  assert(body(answer).includes('nothing to report'), body(answer))
  assertEquals(answer[0].finding, undefined)
})

test('verify refuses an id that cites nothing, before it asks git anything', async () => {
  let bundles = [
    doc('doc-1', 1),
    doc('design-1', 9),
    cite('doc-1', 'design-1'),
  ]
  // A record is not a way to name every citation it makes.
  await assertRejects(
    () =>
      Promise.resolve(
        tools.cites_verify!(...asked({ cites: ['doc-1'] }, bundles, '.')),
      ),
    Error,
    'not a citation: doc-1',
  )
  await assertRejects(
    () => Promise.resolve(tools.cites_verify!(...asked({}, bundles, '.'))),
    Error,
    'citations you read',
  )
})

test('verify marks the citations named, and no other the record makes', async () => {
  let bundles = [
    doc('doc-1', 1),
    doc('design-1', 9),
    doc('design-2', 10),
    cite('doc-1', 'design-1'),
    cite('doc-1', 'design-2'),
  ]
  let written = await tools.cites_verify!(
    ...asked({ cites: ['cite-doc-1-design-2'] }, bundles),
  )
  assertEquals(written.map((b) => b.entity.eid), ['cite-doc-1-design-2'])
})

test('a graph citation verifies without a checkout', async () => {
  let bundles = [doc('doc-1', 1), doc('design-1', 9), cite('doc-1', 'design-1')]
  let [written] = await tools.cites_verify!(
    ...asked({ cites: ['cite-doc-1-design-1'] }, bundles),
  )
  assertEquals(written.cites, {
    hash: content(vocab)(doc('design-1', 9)),
  })
  assertEquals(written.verified, {})
  let checked = bundles.map((b) =>
    b.entity.eid == written.entity.eid ? { ...b, ...written } : b
  )
  let answer = await tools.cites_check!(...asked({}, checked))
  assert(body(answer).includes('nothing to report'), body(answer))
})

// A graph holding a citation and a verify of it, so the check reads the marks
// back through a query, the way a host's graph answers one.
let held = graph({ storage: ram(vocab), vocab, plugins: [kernel()] })
let ofDoc = asked({ of: 'doc-1' }, [])[0]
await held.apply([
  doc('doc-1', 1),
  doc('design-1', 9),
  cite('doc-1', 'design-1'),
])
let [read] = asked({ cites: ['cite-doc-1-design-1'] }, [])
await held.apply(await tools.cites_verify!(read, held))

test('a citation verified in a graph reads as checked there', async () => {
  let said = body(await tools.cites_check!(ofDoc, held))
  assert(said.includes('nothing to report'), said)
})

test('verify refuses a symbol whose file is missing', async () => {
  let bundles = [doc('doc-1', 1), {
    entity: { eid: 'sym-1' },
    symbol: { module: 'gone', name: 'open' },
  }, cite('doc-1', 'sym-1')]
  await assertRejects(
    () =>
      Promise.resolve(
        tools.cites_verify!(
          ...asked({ cites: ['cite-doc-1-sym-1'] }, bundles),
        ),
      ),
    Error,
    'has no file to check',
  )
})

test('landing uses the checkout named by the call, even on a shared session', async () => {
  let seen: string[] = []
  let tools = loadTools(
    gitDoc,
    {
      ...runs(),
      land: landing((ops) => {
        seen.push(ops?.cwd ?? '')
        return Promise.resolve({ landed: 'sha', root: '/repo', commits: [] })
      }),
    },
  )
  let words = loadVocab([kernelDoc, docDoc, toolsDoc, gitDoc])
  let g = graph({ vocab: words, storage: ram(words) })
  let r = runner(g, { tools, process: { cwd: '/server' } })
  let actor = { by: crypto.randomUUID(), via: crypto.randomUUID() }
  let call = (args: Record<string, unknown>) => ({
    entity: { eid: crypto.randomUUID() },
    call: { to: toolEid('land'), args },
    $actor: actor,
  })
  for (let cwd of ['/parent', '/child']) {
    let asked = call({ cwd })
    let answer = await r.call(asked)
    assertEquals(faulted(answer, asked.entity.eid), false)
  }
  for (let args of [{}, { cwd: '.' }]) {
    let asked = call(args)
    assert(faulted(await r.call(asked), asked.entity.eid))
  }
  assertEquals(seen, ['/parent', '/child'])
})

test("a push the remote refuses reaches the host's report through the land tool", async () => {
  let refusing: Run = (args) => {
    let answers: Record<string, string> = {
      'rev-parse --show-toplevel': '/work',
      'symbolic-ref -q --short HEAD': 'work',
      'worktree list --porcelain':
        'worktree /repo\nbranch refs/heads/main\n\nworktree /work\nbranch refs/heads/work\n',
      'rev-parse HEAD': 'sha',
      'rev-parse --abbrev-ref main@{u}': 'origin/main',
    }
    let code = args[0] == 'push' ? 1 : 0
    let err = code ? 'remote: fatal error in commit_refs' : ''
    return Promise.resolve({
      ok: !code,
      code,
      out: answers[args.join(' ')] ?? '',
      err,
    })
  }
  let reported: string[] = []
  let words = loadVocab([kernelDoc, docDoc, toolsDoc, gitDoc])
  let g = graph({ vocab: words, storage: ram(words) })
  let tools = loadTools(gitDoc, {
    ...runs(),
    land: landing(
      (ops) =>
        land({
          ...ops,
          run: refusing,
          format: refusing,
          hold: () => Promise.resolve(() => {}),
        }),
      (error) => void reported.push(String(error)),
    ),
  })
  let asked = {
    entity: { eid: crypto.randomUUID() },
    call: { to: toolEid('land'), args: { cwd: '/work' } },
    $actor: { by: crypto.randomUUID(), via: crypto.randomUUID() },
  }
  let answer = await runner(g, { tools }).call(asked)
  assertEquals(faulted(answer, asked.entity.eid), false)
  assertEquals(reported, [
    'Error: land: publish to origin/main failed with exit 1:\n' +
    'remote: fatal error in commit_refs',
  ])
})

test('a landing records each commit it landed, on the task its first line names, through the session', async () => {
  let task = crypto.randomUUID()
  let [a, b] = ['a'.repeat(40), 'b'.repeat(40)]
  let tools = loadTools(gitDoc, {
    ...runs(),
    land: landing(() =>
      Promise.resolve({
        landed: b,
        root: '/repo',
        commits: [
          { sha: b, message: 'Untasked' },
          { sha: a, message: 'Fix it (T-7)\n\nWhy it broke.' },
        ],
      })
    ),
  })
  // The series a task is numbered in, which the first line's id is read by.
  let tasks = { $defs: { task: { component: true, kind: true, prefix: 'T' } } }
  let words = loadVocab(
    [kernelDoc, provenanceDoc, docDoc, toolsDoc, gitDoc, tasks],
  )
  let g = graph({
    vocab: words,
    storage: ram(words),
    plugins: [{
      name: 'numbers',
      address: (_, ids) =>
        new Map(ids.filter((id) => id == 'T-7').map((id) => [id, task])),
    }],
  })
  let actor = { by: crypto.randomUUID(), via: crypto.randomUUID() }
  let asked = {
    entity: { eid: crypto.randomUUID() },
    call: { to: toolEid('land'), args: { cwd: '/work' } },
    $actor: actor,
  }
  assertEquals(
    faulted(await runner(g, { tools }).call(asked), asked.entity.eid),
    false,
  )
  let rows = await g.get([a, b], ['commit', 'created'])
  assertEquals(rows.map((r) => r.commit), [
    { message: 'Fix it (T-7)\n\nWhy it broke.', target: task },
    { message: 'Untasked' },
  ])
  assertEquals(rows.map((r) => (r.created as { via?: string }).via), [
    actor.via,
    actor.via,
  ])
})

// A throwaway repository holding `a.md` and `src/db.ts`, each with a commit of
// its own, and a graph that knows this computer: what a landing reads.
let checkout = async () => {
  let dir = await Deno.realPath(await Deno.makeTempDir({ prefix: 'cites-' }))
  let git = async (...args: string[]) =>
    new TextDecoder().decode(
      (await new Deno.Command('git', {
        args: ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
        cwd: dir,
      }).output()).stdout,
    ).trim()
  let commit = async (path: string, text: string) => {
    await Deno.mkdir(`${dir}/src`, { recursive: true })
    await Deno.writeTextFile(`${dir}/${path}`, text)
    await git('add', path)
    await git('commit', '-q', '-m', path)
    return await git('rev-parse', 'HEAD')
  }
  await git('init', '-q', '-b', 'main')
  let first = await commit('src/db.ts', 'let cap = 1\n')
  let words = loadVocab(
    [kernelDoc, docDoc, toolsDoc, edgeDoc, keyDoc, machineDoc, fileDoc, gitDoc],
    [edgeKeywords, keyKeywords],
  )
  let g = graph({
    vocab: words,
    storage: ram(words),
    plugins: [edges(words), keys(words)],
  })
  let found = (await locate(dir))!
  let root = repositoryEid(found.common, (await localFilesystem(g)).entity.eid)
  return { dir, g, root, first, commit }
}

test('a landing reads only makers citing changed files in its repository, and tells what watches them', async () => {
  let { dir, g, root, first, commit } = await checkout()
  try {
    let { common } = (await locate(dir))!
    let [page, code] = [fileOf(root, 'a.md'), fileOf(root, 'src/db.ts')]
    let lines = crypto.randomUUID()
    let elsewhere = fileOf(root, 'b.md')
    let other = crypto.randomUUID()
    let otherCode = fileOf(other, 'src/db.ts')
    let [unrelated, foreign] = [crypto.randomUUID(), crypto.randomUUID()]
    let watch = crypto.randomUUID()
    let verified = { verified: {}, revision: { commit: first } }
    let verifiedCite = (from: string, to: string) => ({
      ...cite(from, to, verified),
      entity: { eid: edgeEid(from, 'cites', to) },
    })
    await g.apply([
      { entity: { eid: root }, repository: { common } },
      repository(other),
      { entity: { eid: watch }, path_watch: { root, paths: ['src/**'] } },
      { entity: { eid: page }, file: { path: 'a.md', root } },
      { entity: { eid: code }, file: { path: 'src/db.ts', root } },
      { entity: { eid: elsewhere }, file: { path: 'b.md', root } },
      { entity: { eid: otherCode }, file: { path: 'src/db.ts', root: other } },
      place(lines, code, 1, 1),
      doc(unrelated, 3),
      doc(foreign, 4),
      verifiedCite(page, code),
      verifiedCite(page, lines),
      verifiedCite(unrelated, elsewhere),
      verifiedCite(foreign, otherCode),
    ])
    let askedMakers: [string[], string[] | undefined][] = []
    let get = g.get
    g.get = (ids, comps, options) => {
      let makers = ids.filter((id) => [page, unrelated, foreign].includes(id))
      if (makers.length) askedMakers.push([makers, comps])
      return get(ids, comps, options)
    }
    let landed = async (sha: string) => {
      let tools = loadTools(gitDoc, {
        ...runs(),
        land: landing(() =>
          Promise.resolve({
            landed: sha,
            root: dir,
            commits: [{ sha, message: 'x' }],
          })
        ),
      })
      let asked = {
        entity: { eid: crypto.randomUUID() },
        call: { to: toolEid('land'), args: { cwd: dir } },
        $actor: { by: crypto.randomUUID(), via: crypto.randomUUID() },
      }
      let [answer] = await runner(g, { tools }).call(asked)
      return String((answer.content as Bundle)?.body ?? '')
    }
    let told = async () =>
      ((await g.get([watch]))[0].path_landed as Bundle | undefined)?.commit
    let uncited = await landed(await commit('c.md', 'c\n'))
    assertEquals(await told(), undefined)
    assert(!uncited.includes('cites'), uncited)
    assertEquals(askedMakers, [])
    let sha = await commit('src/db.ts', 'let cap = 2\n')
    let said = await landed(sha)
    assertEquals(await told(), sha)
    assertEquals(askedMakers, [[[page], ['file']]])
    assert(said.includes('a.md ('), said)
    let id = short(edgeEid(page, 'cites', code)).slice(1)
    assert(said.includes(`- ${id}: a.md (`), said)
    assert(said.includes(`cites src/db.ts — moved by ${sha.slice(0, 7)}`), said)
    assert(
      said.includes(`cites src/db.ts:1-1 — moved by ${sha.slice(0, 7)}`),
      said,
    )
    // A check run through a server elsewhere reads the checkout its caller
    // names, as the CLI names its own directory.
    let r = runner(g, {
      tools: loadTools(gitDoc, runs()),
      process: { cwd: '/' },
    })
    let [checked] = await r.call({
      entity: { eid: crypto.randomUUID() },
      call: { to: toolEid('cites_check'), args: { cwd: dir } },
      $actor: { by: crypto.randomUUID(), via: crypto.randomUUID() },
    })
    let report = String((checked.content as Bundle)?.body ?? '')
    assert(report.includes(sha.slice(0, 7)), report)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

// Two sessions at work in one repository, each on a task of its own, and Git
// answering from a table of what each checkout changed.
let busy = async () => {
  let words = loadVocab([
    kernelDoc,
    provenanceDoc,
    docDoc,
    toolsDoc,
    machineDoc,
    gitDoc,
    {
      $defs: {
        task: { component: true, kind: true, prefix: 'T' },
        session: { component: true, kind: true, prefix: 'S' },
        claim: {
          component: true,
          type: 'object',
          properties: { session: { type: 'string', ref: 'session' } },
        },
        home: {
          component: true,
          type: 'object',
          properties: { workspace: { type: 'string', ref: 'workspace' } },
        },
      },
    },
  ])
  let g = graph({ vocab: words, storage: ram(words) })
  let [repo, mine, theirs, gone] = Array.from(
    { length: 4 },
    () => crypto.randomUUID(),
  )
  await g.apply([
    { entity: { eid: repo }, repository: { common: '/r/.git' } },
    ...[[mine, '/mine'], [theirs, '/theirs'], [gone, '/gone']].flatMap(
      ([session, root]) => {
        let tree = crypto.randomUUID()
        return [
          {
            entity: { eid: tree },
            worktree: { repository: repo },
            workspace: { root },
          },
          { entity: { eid: session }, session: {}, home: { workspace: tree } },
          {
            entity: { eid: crypto.randomUUID() },
            task: {},
            doc: { title: `Work in ${root}` },
            claim: { session },
          },
        ]
      },
    ),
  ], { trusted: true })
  return { g, repo, mine, theirs }
}
let shared = await busy()

test('another session with unlanded edits to a file is named with its task', async () => {
  let { g, repo, theirs } = shared
  let git: Run = (args, cwd) => {
    if (args[0] == 'rev-parse') {
      return Promise.resolve({ ok: true, code: 0, out: 'base\n', err: '' })
    }
    let edits: Record<string, string> = {
      '/mine': 'a.ts\0',
      '/theirs': 'a.ts\0',
    }
    let ok = cwd in edits
    return Promise.resolve({
      ok,
      code: ok ? 0 : 128,
      out: args.includes('a.ts') ? edits[cwd] ?? '' : '',
      err: '',
    })
  }
  let at = { path: '/mine', common: '/r/.git', repository: repo }
  let found = await editing(g, git, at, ['a.ts'])
  assertEquals(found.map((e) => [e.session.entity.eid, e.files]), [
    [theirs, ['a.ts']],
  ])
  assert(editingLines(g, found)[0].endsWith('Work in /theirs: a.ts'))
  assertEquals(await editing(g, git, at, ['b.ts']), [])
})

test('a landed commit naming no task goes on the one its session holds', async () => {
  let { g, mine } = shared
  let sha = 'c'.repeat(40)
  let tools = loadTools(gitDoc, {
    ...runs(),
    land: landing(() =>
      Promise.resolve({
        landed: sha,
        root: '/repo',
        commits: [{ sha, message: 'Untasked' }],
      })
    ),
  })
  await runner(g, { tools }).call({
    entity: { eid: crypto.randomUUID() },
    call: { to: toolEid('land'), args: { cwd: '/work' } },
    $actor: { via: mine },
  })
  let [task] = await g.read(line`.claim.session=${mine}`)
  let [row] = await g.get([sha], ['commit'])
  assertEquals((row.commit as { target?: string }).target, task.entity.eid)
})
