// Defaults may change without redirecting recorded calls or process handles.
import { equal, ok, test, throws } from '@yaks/testing'
import { graph, mint, Refused } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { docs as toolsDocs } from '@yaks/tools/vocab'
import { processDoc } from '@yaks/process'
import { provenanceDoc } from '@yaks/provenance'
import { docs as sessionDocs } from '@yaks/session/vocab'
import { docs as harnessDocs } from '@yaks/harness/vocab'
import { machineDoc } from './vocab.ts'
import { workspacePolicy } from './graph.ts'
import { overdue, processWorkspace, sessionHome, targetFor } from './targets.ts'
import { executionWorkspace } from './execution.ts'
import { stopStarted, workspaceTools } from './tools.ts'
import type { Workspace } from './workspace.ts'

let vocab = loadVocab([
  kernelDoc,
  ...toolsDocs,
  processDoc,
  provenanceDoc,
  ...sessionDocs,
  ...harnessDocs,
  machineDoc,
])
let fixture = async () => {
  let g = graph({ storage: ram(vocab), vocab, plugins: [workspacePolicy()] })
  let session = mint(), a = mint(), b = mint(), call = mint(), process = mint()
  await g.apply([
    {
      entity: { eid: session },
      session: {},
      home: { workspace: a, cwd: '/a/sub' },
    },
    { entity: { eid: a }, workspace: { root: '/a' } },
    { entity: { eid: b }, workspace: { root: '/b' } },
    { entity: { eid: call }, call: { args: { command: 'pwd' } } },
    {
      entity: { eid: process },
      process: { workspace: a, command: 'pwd', cwd: '/a/sub' },
    },
  ])
  return { g, session, a, b, call, process }
}
let change = await fixture(),
  direct = await fixture(),
  replay = await fixture(),
  missing = await fixture()
let starts: unknown[] = [], connections: string[] = []
let m: Workspace = {
  start: async (command, cwd, call) => {
    starts.push([command, cwd])
    await replay.g.apply([{
      entity: { eid: replay.process },
      process: { request: call },
    }])
    return replay.process
  },
  receipt: () => Promise.resolve(replay.process),
  look: () => Promise.resolve({ exit: { code: 0 } }),
  tail: () => Promise.resolve([]),
  kill: () => Promise.resolve(),
  read: (path) => Promise.resolve(path),
  stat: () => Promise.resolve([]),
  write: () => Promise.resolve(),
}
let tools = workspaceTools(replay.g, {
  connect: (id) => {
    connections.push(id)
    return Promise.resolve(m)
  },
})
let by = (name: string) => tools.find((t) => t.name == name)!
let ctx = {
  session: replay.session,
  call: { entity: { eid: replay.call } },
}
await by('shell').run({ command: 'pwd' }, ctx)
await sessionHome(replay.g, replay.session, replay.b)
let recorded = (await replay.g.get([replay.call]))[0].call as {
  args: Record<string, unknown>
}
await by('shell').recover!(recorded.args, ctx)
await by('wait').run({ process: replay.process, timeout: 0 })
await by('stop').run({ process: replay.process })
let relative = await by('read').run({ path: 'file' }, {
  ...ctx,
  call: { entity: { eid: mint() } },
})

test('home change clears cwd and subsequent calls select the new workspace root', async () => {
  await sessionHome(change.g, change.session, change.b)
  equal(await targetFor(change.g, change.session, {}), {
    workspace: change.b,
    cwd: '/b',
  })
})
test('explicit workspace does not inherit a different workspace cwd', async () => {
  equal(await targetFor(direct.g, direct.session, { workspace: direct.b }), {
    workspace: direct.b,
    cwd: '/b',
  })
})
test('graph home writes validate the same target and cwd as the convenience', async () => {
  await throws(() =>
    direct.g.apply([{
      entity: { eid: direct.session },
      home: { workspace: mint() },
    }])
  )
  await throws(() =>
    direct.g.apply([{
      entity: { eid: direct.session },
      home: { cwd: 'relative' },
    }])
  )
})
test('workspace placement cannot redirect retained calls', async () => {
  await throws(() =>
    direct.g.apply([{
      entity: { eid: direct.a },
      workspace: { root: '/elsewhere' },
    }])
  )
})
test('shell records its target and recovery wait and stop keep the original workspace after home changes', () => {
  // The arguments stay as the model wrote them: they are sent back to it.
  equal(recorded.args, { command: 'pwd' })
  equal(starts, [['pwd', '/a/sub']])
  equal(connections, [replay.a, replay.a, replay.a, replay.a, replay.b])
  equal(relative, '/b/file')
})

// A command still running when its worker leaves, then taken up by the next.
let moved = async (launcher?: string) => {
  let f = await fixture()
  let by: (string | undefined)[] = []
  let leaving = new AbortController(), ended = false
  let shell = workspaceTools(f.g, {
    connect: () =>
      Promise.resolve({
        ...m,
        start: async (_command, _cwd, call) => {
          by.push(call)
          await f.g.apply([{
            entity: { eid: f.process },
            process: { request: call },
          }])
          return f.process
        },
        look: () => {
          if (!ended) leaving.abort(new Error('leaving'))
          return Promise.resolve(ended ? { exit: { code: 0 } } : { pid: 1 })
        },
      }),
  }).find((t) => t.name == 'shell')!
  let ctx = { session: f.session, call: { entity: { eid: f.call } } }
  if (launcher) {
    await f.g.apply([{
      entity: { eid: launcher == 'second' ? second(f.call) : launcher },
      call: { args: { command: 'pwd', workspace: f.a, cwd: '/a/sub' } },
    }])
  }
  let put = await throws(() =>
    Promise.resolve(shell.run({ command: 'pwd' }, {
      ...ctx,
      signal: leaving.signal,
    }))
  ) as Error
  ended = true
  await sessionHome(f.g, f.session, f.b)
  let said = await shell.run({ command: 'pwd' }, ctx)
  return { put: put.message, by, said, call: f.call, process: f.process }
}
let second = (call: string) => derivedEid('workspace effect|' + call)
let handed = await moved(), inflight = await moved('second')

test('a command whose worker leaves is put down, and the next worker reads it', () => {
  equal(handed.put, 'leaving')
  equal(handed.by, [handed.call, handed.call])
  equal(handed.said, `process ${handed.process} exited 0`)
})
test('a command launched by a second call is read by that call, not launched again', () => {
  equal(inflight.by, [second(inflight.call), second(inflight.call)])
})
test('missing targets never fall back to local execution', async () => {
  await throws(() => targetFor(missing.g, undefined, {}))
  await throws(() => by('wait').run({ process: mint() }))
})

test('a refusal for a workspace not named, or named wrong, says how to name one and which exist', async () => {
  let { g, a, b } = missing
  for (
    let [args, said] of [
      [{}, 'No workspace named, and the session has no home: workspace takes'],
      [
        { workspace: 'code' },
        "Not a workspace: code. workspace takes a workspace entity's eid, such as",
      ],
    ] as [Record<string, unknown>, string][]
  ) {
    let { message } = await throws(
      () => targetFor(g, undefined, args),
      said,
    ) as Error
    for (
      let one of [`${a} (/a)`, `${b} (/b)`, "'.workspace.root=<directory>'"]
    ) {
      ok(message.includes(one), message)
    }
  }
})

test('an absent process is a caller refusal, never a local recovery guess', async () => {
  let error = await throws(
    () => processWorkspace(missing.g, mint()),
    'Process launch workspace is unknown',
  )
  ok(error instanceof Refused)
})

test('a workspace process nobody waited out has its ending recorded by the next look', async () => {
  let g = graph({ storage: ram(vocab), vocab })
  let here = mint(), gone = mint(), broken = mint()
  let ended = mint(),
    running = mint(),
    lost = mint(),
    away = mint(),
    stuck = mint(),
    done = mint()
  // What each run's receipt says, as the look script prints it.
  let receipts: Record<string, string> = {
    [ended]: 'exit 3',
    [running]: 'running 4242',
    [lost]: 'lost',
  }
  let transport = {
    execute: (script: string) =>
      Promise.resolve(
        Object.entries(receipts).find(([id]) => script.includes(id))?.[1] ??
          'pending',
      ),
  }
  let row = (eid: string, workspace: string) => ({
    entity: { eid },
    process: { workspace, command: 'true', cwd: '/' },
  })
  await g.apply([
    row(ended, here),
    row(running, here),
    row(lost, here),
    row(away, gone),
    row(stuck, broken),
    { ...row(done, here), exit: { code: 0 } },
  ])
  let failures: string[] = []
  let looked = await overdue(g, {
    connect: (workspace) => {
      if (workspace == gone) throw new Refused('released')
      if (workspace == broken) throw new Error('unreachable')
      return Promise.resolve(
        executionWorkspace(g, transport, {
          workspace,
          root: '/',
          receipts: '/receipts',
        }),
      )
    },
  }, (_, workspace) => failures.push(workspace))
  let exits = Object.fromEntries(
    (await g.get([ended, running, lost, away, stuck, done], ['exit']))
      .map((b) => [b.entity.eid, b.exit ?? null]),
  )
  equal(looked, 3)
  equal(exits, {
    [ended]: { code: 3 },
    [running]: null,
    [lost]: {},
    [away]: null,
    [stuck]: null,
    [done]: { code: 0 },
  })
  equal(failures, [broken])
})

test('a home is set by the ids a caller says, and a wrong one is refused', async () => {
  let { g, session, b } = await fixture()
  let called = graph({
    storage: g.storage,
    vocab,
    plugins: [{
      name: 'said',
      address: (_, ids) =>
        new Map(ids.flatMap((id) => id == 'S-1' ? [[id, session]] : [])),
    }],
  })
  await sessionHome(called, 'S-1', b)
  equal((await g.get([session]))[0].home, { workspace: b })
  ok(
    await throws(() => sessionHome(called, 'S-2', b), 'S-2') instanceof Refused,
  )
})

let over = await fixture()
let away = mint(), others = mint()
await over.g.apply([{ entity: { eid: away }, workspace: { root: '/away' } }])
await over.g.apply([{ entity: { eid: others }, session: {} }])
let ran = new Map<string, string>()
let onBox = (workspace: string) =>
  executionWorkspace(over.g, {
    execute: (script) => {
      let id = [...ran.keys()].find((id) => script.includes(id))
      if (id && script.includes('then kill -')) ran.set(id, 'exit 143')
      return Promise.resolve(
        script.includes("printf 'exit '") ? id && ran.get(id) || 'pending' : '',
      )
    },
  }, { workspace, root: '/', receipts: '/receipts' })
let begin = async (workspace: string, session: string, state: string) => {
  let id = await onBox(workspace).start('loop', undefined, mint(), session)
  ran.set(id, state)
  await onBox(workspace).look(id)
  return id
}
let left = await begin(over.a, over.session, 'running 11')
let finished = await begin(over.a, over.session, 'exit 0')
let released = await begin(away, over.session, 'running 12')
let another = await begin(over.a, others, 'running 13')
let stops = await stopStarted(over.g, {
  connect: (id) => {
    if (id == away) throw new Refused('released')
    return Promise.resolve(onBox(id))
  },
}, over.session)

test('a session that is over has the commands it left running stopped, and no others', async () => {
  equal(stops, [left])
  equal(
    (await over.g.get([left, finished, released, another], ['exit']))
      .map((b) => b.exit ?? null),
    [{ code: 143 }, { code: 0 }, null, null],
  )
})
