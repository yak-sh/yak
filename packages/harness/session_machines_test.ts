import { equal, test, throws } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docs } from './vocab.ts'
import { contextDoc } from '@yaks/context'
import { machineDoc } from '@yaks/machine/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { docs as sessionDocs } from '@yaks/session/vocab'
import { kernelDoc } from '@yaks/kernel'
import { sandboxDoc } from '@yaks/sandbox/vocab'
import { machines } from './session_machines.ts'
import { sessionHome } from '@yaks/machine/targets'
import { sandboxNew } from '@yaks/sandbox/lifecycle'
import type { SandboxProvider } from '@yaks/sandbox'

let vocab = loadVocab([
  kernelDoc,
  ...docs,
  machineDoc,
  contextDoc,
  toolsDoc,
  ...sessionDocs,
  sandboxDoc,
])
let g = graph({ storage: ram(vocab), vocab })
await g.apply([
  { entity: { eid: 'first' }, workspace: { root: '/first' } },
  { entity: { eid: 'second' }, workspace: { root: '/second' } },
  {
    entity: { eid: 'session' },
    session: {},
    home: { workspace: 'first', cwd: '/first/sub' },
  },
])
let files = new Map<string, Map<string, string>>([[
  'first',
  new Map([['kept', 'edits']]),
], ['second', new Map()]])
let connections: string[] = []
let binding = machines(g, undefined, undefined, {
  connect: (id) => {
    connections.push(id)
    return Promise.resolve({
      start: () => Promise.resolve(''),
      look: () => Promise.resolve(null),
      tail: () => Promise.resolve([]),
      kill: async () => {},
      read: (path) => Promise.resolve(files.get(id)!.get(path)!),
      stat: () => Promise.resolve([]),
      write: (path, content) => {
        files.get(id)!.set(path, content)
        return Promise.resolve()
      },
    })
  },
})
await binding.machine('session')
await sessionHome(g, 'session', 'second')
await (await binding.machine('session')).write('next', 'other edits')
await binding.release('session')
test('switching a session default retains each workspace files and reconnects the selected target', async () => {
  await sessionHome(g, 'session', 'first')
  equal(await (await binding.machine('session')).read('kept'), 'edits')
  equal(files.get('second')!.get('next'), 'other edits')
  equal(connections, ['first', 'second', 'first'])
})
let defaults = graph({ storage: ram(vocab), vocab })
await defaults.apply([{ entity: { eid: 'parent' }, session: {} }])
let requests = 0
let provider: SandboxProvider = {
  request: () => {
    requests++
    return Promise.reject(
      new Error('Provisioning is not an opening side effect'),
    )
  },
  connect: () => {
    return Promise.reject(new Error('Not ready'))
  },
  dispose: () => {
    return Promise.reject(new Error('No automatic disposal'))
  },
  export: async function* () {},
}
let defaultBinding = machines(defaults, {
  request: async (id) => {
    await sandboxNew(defaults, { chosen: { provider } }, {
      id,
      provider: 'chosen',
    })
    return id
  },
})
test('a default records one sandbox intention without provisioning or releasing it', async () => {
  let at = await defaultBinding.home('parent')
  equal(await defaultBinding.home('parent'), at)
  let row = (await defaults.get([String(at.workspace)]))[0]
  equal((row.sandbox as { provider: string }).provider, 'chosen')
  equal(row.workspace, {})
  equal(!!row.pending, true)
  await defaultBinding.release('parent')
  equal(requests, 0)
  equal((await defaults.get([String(at.workspace)]))[0].released, undefined)
})
let missing = graph({ storage: ram(vocab), vocab })
await missing.apply([{ entity: { eid: 'session' }, session: {} }])
test('an unconfigured default refuses without inventing a process directory', async () => {
  let failed = false
  try {
    await machines(missing).home('session')
  } catch {
    failed = true
  }
  equal(failed, true)
  equal((await missing.get(['session']))[0].home, undefined)
})
let childGraph = graph({ storage: ram(vocab), vocab })
await childGraph.apply([
  { entity: { eid: 'tree' }, workspace: { root: '/repo' } },
  {
    entity: { eid: 'p' },
    session: {},
    home: { workspace: 'tree', cwd: '/repo/sub' },
  },
])
let children = machines(childGraph)
test('prompt children share a workspace and resolve command directories without moving it', async () => {
  let result = await children.limits.prepareChild!(
    { parent: 'p', child: 'c', args: { cwd: '../other' } } as Parameters<
      NonNullable<typeof children.limits.prepareChild>
    >[0],
  )
  equal(result.home, { workspace: 'tree', cwd: '/repo/other' })
  equal((await childGraph.get(['p']))[0].home, {
    workspace: 'tree',
    cwd: '/repo/sub',
  })
})

let exporting = machines(g, undefined, undefined, {
  connect: () =>
    Promise.resolve({
      start: () => Promise.resolve(''),
      look: () => Promise.resolve(null),
      tail: () => Promise.resolve([]),
      kill: async () => {},
      read: () => Promise.resolve(''),
      // `out` is a link to a file outside the workspace's root
      stat: (paths) =>
        Promise.resolve(paths.map((path) => ({
          kind: path == '/first' ? 'directory' as const : 'file' as const,
          canonical: path.endsWith('/out') ? '/private/key' : path,
        }))),
      readBytes: (path) => Promise.resolve(new TextEncoder().encode(path)),
      write: () => Promise.resolve(),
    }),
})

test('a file export reads inside the workspace root, links followed', async () => {
  let paths = async (path: string) => {
    let got: string[] = []
    for await (let file of exporting.files('session', [path], 100)) {
      got.push(new TextDecoder().decode(file.bytes))
    }
    return got
  }
  await sessionHome(g, 'session', 'first')
  equal(await paths('shot.png'), ['/first/shot.png'])
  await throws(() => paths('out'), 'outside its export root')
  await throws(() => paths('/tmp/shot.png'), 'outside its export root')
})

let asked: unknown[] = []
let branching = graph({ storage: ram(vocab), vocab })
await branching.apply([{ entity: { eid: 'lead' }, session: {} }])
let branched = machines(branching, {
  request: (id, request) => {
    asked.push(request)
    return Promise.resolve(id)
  },
})
test('a session and its child each ask for a sandbox on a branch of their own', async () => {
  await branched.home('lead')
  await branched.limits.prepareChild!(
    {
      parent: 'lead',
      child: 'helper',
      args: await branched.limits.taskDefaults!('lead', 'helper'),
    } as Parameters<NonNullable<typeof branched.limits.prepareChild>>[0],
  )
  equal(asked, [{ branch: 'session-lead' }, { branch: 'session-helper' }])
})

let family = graph({ storage: ram(vocab), vocab })
let tree = (eid: string) => ({
  entity: { eid },
  workspace: { root: '/trees/' + eid },
})
let started = (eid: string, more = {}) => ({
  entity: { eid },
  session: {},
  spawned: { parent: 'boss' },
  ...more,
})
await family.apply([
  ...['boss', 'one', 'two', 'cut', 'branch', 'plain'].map((s) =>
    tree(s + '-tree')
  ),
  {
    entity: { eid: 'boss' },
    session: {},
    home: { workspace: 'boss-tree', cwd: '/trees/boss-tree/sub' },
  },
  started('one'),
  started('two'),
  started('cut', {
    home: { workspace: 'cut-tree', cwd: '/trees/cut-tree' },
  }),
  started('plain'),
  { entity: { eid: 'said' }, entry: { session: 'boss' } },
  started('branch', { fork: { from: 'said' } }),
  { entity: { eid: 'away' }, session: {}, spawned: { parent: 'helper' } },
  { entity: { eid: 'helper' }, session: {}, helping: { project: 'boss' } },
], { trusted: true })
let cuts: string[] = []
let placing = machines(family, undefined, (session) => {
  cuts.push(session)
  return Promise.resolve({
    workspace: session + '-tree',
    cwd: `/trees/${session}-tree`,
  })
})
let prepare = async (child: string, args = {}, parent = 'boss') =>
  (await placing.limits.prepareChild!(
    { parent, child, args } as Parameters<
      NonNullable<typeof placing.limits.prepareChild>
    >[0],
  )).home

let siblings = [await prepare('one'), await prepare('two')]
test("two children of one parent each work in a checkout of their own, never the parent's", () => {
  equal(siblings, [
    { workspace: 'one-tree', cwd: '/trees/one-tree' },
    { workspace: 'two-tree', cwd: '/trees/two-tree' },
  ])
})

let opened = await prepare('cut')
test('a child whose opening already cut its checkout keeps it', () => {
  equal(opened, { workspace: 'cut-tree', cwd: '/trees/cut-tree' })
  equal(cuts.includes('cut'), false)
})

let within = [
  await prepare('plain', { cwd: 'deep' }),
  await prepare('plain', { cwd: '/elsewhere' }),
]
test("a directory in the parent's checkout is the same one in the child's", () => {
  equal(within.map((h) => (h as { cwd: string }).cwd), [
    '/trees/plain-tree/sub/deep',
    '/elsewhere',
  ])
})

await prepare('branch')
await prepare('branch')
let notes = await family.read('.entry.session=branch&.prompt&*')
test('a fork is told once which checkout is its own', () => {
  equal(notes.length, 1)
  let body = String((notes[0].content as { body: string }).body)
  equal(body.includes('/trees/branch-tree'), true)
  equal(body.includes('/trees/boss-tree'), true)
})

let told = await family.read('.entry.session=one&.prompt&*')
test('a child that is no fork is told once where it works, and nothing of its parent', () => {
  equal(told.length, 1)
  let body = String((told[0].content as { body: string }).body)
  equal(body.includes('/trees/one-tree'), true)
  equal(body.includes('/trees/boss-tree'), false)
})

let shared = await prepare('away')
test("a child outside words started is given no checkout of the host's", () => {
  equal(cuts.includes('away'), false)
  equal(shared, { workspace: 'boss-tree', cwd: '/trees/boss-tree/sub' })
})
