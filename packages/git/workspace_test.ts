// Stable filesystem identity and foreign-target refusal through Git's public
// workspace API, without processes or caller-directory assumptions.
import { equal, ok, test, throws } from '@yaks/testing'
import { type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { fixture } from './testing.ts'
import { filesystem, retained, workspaceGit } from './workspace.ts'
import { repositoryEid } from './host.ts'

let g = fixture({
  docs: [{
    $defs: {
      sandbox: { component: true, type: 'object' },
      home: {
        component: true,
        type: 'object',
        properties: { workspace: { type: 'string' }, cwd: { type: 'string' } },
      },
      process: {
        component: true,
        type: 'object',
        properties: { workspace: { type: 'string' }, cwd: { type: 'string' } },
      },
      exit: { component: true, type: 'object' },
    },
  }],
}).g
await g.apply([
  { entity: { eid: 'one' }, machine: { address: 'ssh://one' } },
  { entity: { eid: 'two' }, machine: { address: 'ssh://two' } },
  { entity: { eid: 'a' }, workspace: { machine: 'one', root: '/repo' } },
  { entity: { eid: 'b' }, workspace: { machine: 'one', root: '/elsewhere' } },
  { entity: { eid: 'c' }, workspace: { machine: 'two', root: '/repo' } },
  {
    entity: { eid: 'box' },
    sandbox: {},
    workspace: { machine: 'one', root: '/repo' },
  },
  {
    entity: { eid: 'inside' },
    workspace: { machine: 'one', root: '/repo', sandbox: 'box' },
  },
  {
    entity: { eid: 'wrong' },
    workspace: { machine: 'two', root: '/repo', sandbox: 'box' },
  },
  { entity: { eid: 'unknown' }, workspace: { root: '/repo' } },
  {
    entity: { eid: 'child' },
    workspace: { machine: 'one', root: '/repo/src' },
  },
  { entity: { eid: 'command' }, process: { workspace: 'child' } },
])
let a = await filesystem(g, 'a'),
  b = await filesystem(g, 'b'),
  c = await filesystem(g, 'c')
let inside = await filesystem(g, 'inside')

test('directory defaults share repository identity; computers and sandboxes do not', () => {
  equal(
    repositoryEid('/repo/.git', a.entity.eid),
    repositoryEid('/repo/.git', b.entity.eid),
  )
  ok(
    repositoryEid('/repo/.git', a.entity.eid) !=
      repositoryEid('/repo/.git', c.entity.eid),
  )
  ok(
    repositoryEid('/repo/.git', a.entity.eid) !=
      repositoryEid('/repo/.git', inside.entity.eid),
  )
  equal(inside.entity.eid, 'box')
})

test('unknown and contradictory placement refuses without executing a transport', async () => {
  let calls = 0
  let transport = {
    execute: () => {
      calls++
      return Promise.resolve('')
    },
  }
  await throws(() => workspaceGit(g, 'unknown', transport))
  await throws(() => workspaceGit(g, 'wrong', transport))
  equal(calls, 0)
})

test('a process keeps its launch subtree after the session switches elsewhere', async () =>
  equal(await retained(g, 'a'), true))
test('a process on another computer cannot keep this checkout', async () =>
  equal(await retained(g, 'c'), false))

let cwdGuard = fixture({
  docs: [{
    $defs: {
      process: {
        component: true,
        type: 'object',
        properties: {
          workspace: { type: 'string' },
          cwd: { type: 'string' },
        },
      },
      exit: { component: true, type: 'object' },
    },
  }],
}).g
await cwdGuard.apply([
  { entity: { eid: 'computer' }, machine: { address: 'ssh://box' } },
  { entity: { eid: 'root' }, workspace: { machine: 'computer', root: '/' } },
  {
    entity: { eid: 'tree' },
    workspace: { machine: 'computer', root: '/repo' },
  },
  {
    entity: { eid: 'process' },
    process: { workspace: 'root', cwd: '/repo/src' },
  },
])
test('an ancestor launch workspace with a checkout cwd also keeps its files', async () =>
  equal(await retained(cwdGuard, 'tree'), true))

let homes = fixture({
  docs: [{
    $defs: {
      session: {
        component: true,
        type: 'object',
        properties: { status: { type: 'string' }, ended: { type: 'boolean' } },
      },
      room_wait: { component: true, type: 'object' },
      home: {
        component: true,
        type: 'object',
        properties: { workspace: { type: 'string' }, cwd: { type: 'string' } },
      },
    },
  }],
}).g
await homes.apply([
  { entity: { eid: 'box' }, machine: { address: 'ssh://box' } },
  { entity: { eid: 'root' }, workspace: { machine: 'box', root: '/' } },
  { entity: { eid: 'tree' }, workspace: { machine: 'box', root: '/repo' } },
])
// Whether a session of this status, at home in the checkout by its workspace
// or by its cwd, keeps it.
let homed = async (
  status: string,
  ended: boolean,
  home: Comp,
  waiting = false,
) => {
  await homes.apply([{
    entity: { eid: 's' },
    session: { status, ended },
    home,
    room_wait: waiting ? {} : null,
  }])
  return retained(homes, 'tree')
}
for (
  let [status, ended, keeps] of [
    ['running', false, true],
    ['queued', false, true],
    ['empty', false, true],
    ['empty', true, false],
    ['settled', false, false],
    ['stopped', false, false],
    ['failed', false, false],
  ] as const
) {
  test(`a ${status}${ended ? ', ended' : ''} session's home ${keeps ? 'keeps' : 'no longer keeps'} its checkout`, async () => {
    equal(
      await homed(status, ended, { workspace: 'tree', cwd: '/repo' }),
      keeps,
    )
    equal(
      await homed(status, ended, { workspace: 'root', cwd: '/repo/src' }),
      keeps,
    )
  })
}

test('capacity wait keeps a checkout until the wait clears or the session ends', async () => {
  let home = { workspace: 'tree', cwd: '/repo' }
  equal(await homed('settled', false, home, true), true)
  equal(await homed('settled', false, home), false)
  equal(await homed('settled', true, home, true), false)
  equal(await homed('stopped', false, home, true), false)
})

let hands = fixture({
  docs: [{
    $defs: {
      session: {
        component: true,
        type: 'object',
        properties: { status: { type: 'string' } },
      },
      process: {
        component: true,
        type: 'object',
        properties: {
          workspace: { type: 'string' },
          command: { type: 'string' },
          cwd: { type: 'string' },
        },
      },
      exit: { component: true, type: 'object' },
      created: {
        component: true,
        type: 'object',
        properties: { via: { type: 'string' } },
      },
    },
  }],
}).g
let ran = (eid: string, via: string, command: string) => ({
  entity: { eid },
  process: { workspace: 'home', cwd: '/me/trees/own', command },
  exit: {},
  created: { via },
})
let cut = (name: string) => ({
  entity: { eid: name },
  workspace: { machine: 'box', root: `/me/trees/${name}` },
})
await hands.apply([
  { entity: { eid: 'box' }, machine: { address: 'ssh://box' } },
  ...['home', 'live', 'over', 'worker', 'unnamed'].map(cut),
  { entity: { eid: 'running' }, session: { status: 'running' } },
  { entity: { eid: 'settled' }, session: { status: 'settled' } },
  {
    entity: { eid: 'daemon' },
    process: { workspace: 'home', command: 'work' },
  },
  ran('c1', 'running', 'cd ~/trees/live && ls'),
  ran('c2', 'settled', 'cd /me/trees/over && ls'),
  ran('c3', 'daemon', 'cd /me/trees/worker && ls'),
])
for (
  let [tree, keeps, why] of [
    ['live', true, 'a running session that worked in it by command'],
    ['over', false, 'a settled session that worked in it by command'],
    ['worker', false, 'a command signed by a worker, not a session'],
    ['unnamed', false, 'a session whose commands never named it'],
  ] as const
) {
  let kept = await retained(hands, tree)
  test(`a checkout is ${keeps ? 'kept' : 'not kept'} by ${why}`, () =>
    equal(kept, keeps))
}

let store = ram(g.vocab)
let watched = graph({ vocab: g.vocab, storage: store })
store.tx((tx) =>
  tx.patch([
    { entity: { eid: 'tree' }, workspace: { machine: 'box', root: '/repo' } },
    {
      entity: { eid: 'outside' },
      workspace: { machine: 'box', root: '/away' },
    },
    ...Array.from({ length: 1000 }, (_, i) => [
      {
        entity: { eid: `place${i}` },
        workspace: { machine: 'box', root: '/away' },
      },
      {
        entity: { eid: `process${i}` },
        process: { workspace: `place${i}`, cwd: '/away' },
      },
      {
        entity: { eid: `home${i}` },
        home: { workspace: `place${i}`, cwd: '/away' },
      },
    ]).flat(),
  ])
)
let read = watched.read.bind(watched),
  returned = 0,
  calls = 0,
  inject = Infinity
watched.read = async (q, opts) => {
  let rows = await read(q, opts)
  returned += rows.length
  if (++calls == inject) {
    store.tx((tx) =>
      tx.patch([{
        entity: { eid: 'late' },
        process: { workspace: 'tree' },
      }])
    )
  }
  return rows
}
let kept = await retained(watched, 'tree'), cost = returned, reads = calls
test('checkout retention does not load unrelated process and home histories', () => {
  equal(kept, false)
  ok(
    cost < 10,
    `${cost} rows returned beside 1000 unrelated homes and processes`,
  )
})
for (let at = 1; at < reads; at++) {
  store.tx((tx) => tx.patch([{ entity: { eid: 'late' }, process: null }]))
  calls = 0
  inject = at
  let kept = await retained(watched, 'tree')
  test(`a process attaching after read ${at} still keeps its checkout`, () => {
    equal(kept, true)
  })
}
inject = Infinity
store.tx((tx) =>
  tx.patch([
    {
      entity: { eid: 'box-a' },
      sandbox: {},
      workspace: { machine: 'box', root: '/' },
    },
    {
      entity: { eid: 'box-b' },
      sandbox: {},
      workspace: { machine: 'box', root: '/' },
    },
    {
      entity: { eid: 'boxed' },
      workspace: { machine: 'box', root: '/repo', sandbox: 'box-a' },
    },
    {
      entity: { eid: 'foreign-process' },
      process: { workspace: 'box-b', cwd: '/repo/src' },
    },
    {
      entity: { eid: 'lookalike' },
      workspace: { machine: 'box', root: '/repoish', sandbox: 'box-a' },
    },
    {
      entity: { eid: 'similar-home' },
      home: { workspace: 'lookalike', cwd: '/repoish/src' },
    },
  ])
)
let foreign = await retained(watched, 'boxed')
test('another sandbox and a similar path cannot keep a checkout', () => {
  equal(foreign, false)
})
store.tx((tx) =>
  tx.patch([{
    entity: { eid: 'ancestor-process' },
    process: { workspace: 'box-a', cwd: '/repo/src' },
  }])
)
let ancestor = await retained(watched, 'boxed')
test('a process launched at its sandbox root keeps a checkout by cwd', () => {
  equal(ancestor, true)
})

let unique = fixture().g
await unique.apply([
  { entity: { eid: 'computer' }, machine: { address: 'ssh://box' } },
  {
    entity: { eid: 'tree' },
    workspace: { machine: 'computer', root: '/repo' },
  },
])
let filesystemOf = await filesystem(unique, 'tree')
let repository = repositoryEid('/repo/.git', filesystemOf.entity.eid)
await unique.apply([
  {
    entity: { eid: repository },
    repository: { workspace: filesystemOf.entity.eid, common: '/repo/.git' },
  },
  {
    entity: { eid: 'tree' },
    worktree: {
      repository,
      gitdir: '/repo/.git/worktrees/task',
      managed: true,
    },
  },
])
test('remote reclamation keeps ignored unique files without removing the checkout', async () => {
  let removed = false
  let git = await workspaceGit(unique, 'tree', {
    execute: (script) => {
      if (script.includes('worktree remove')) removed = true
      return Promise.resolve(script.includes('ls-files') ? 'notes.txt\0' : '')
    },
  })
  equal(await git.reclaim('tree'), 'dirty')
  equal(removed, false)
})
