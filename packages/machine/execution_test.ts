// Recovery is bound to the launch workspace, never a caller's later default.
import { equal, ok, test, throws } from '@yaks/testing'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { processDoc } from '@yaks/process'
import { machineDoc } from './vocab.ts'
import { executionWorkspace } from './execution.ts'
import { CallError } from '@yaks/tools/errors'
import { localConnector } from './connectors.ts'
import { recordedWorkspace } from './recorded.ts'
import { workspaceEffects } from './effects.ts'

let vocab = loadVocab([kernelDoc, machineDoc, processDoc])
let g = graph({ storage: ram(vocab), vocab })
let workspace = mint(), other = mint(), call = mint()
await g.apply([
  { entity: { eid: workspace }, workspace: { root: '/repo' } },
  { entity: { eid: other }, workspace: { root: '/other' } },
])
let scripts: string[] = [], state = 'pending'
let transport = {
  execute: (script: string) => {
    scripts.push(script)
    return Promise.resolve(script.includes("printf 'exit '") ? state : '')
  },
}
let target = { workspace, root: '/repo', receipts: '/receipts' }
let first = executionWorkspace(g, transport, target)
let id = await first.start('printf once', undefined, call)
let recovered = executionWorkspace(g, transport, target)
let receipt = await recovered.receipt!(call)
state = 'exit 7'
let ended = await recovered.look(id)

test('workspace command receipt survives reconnect with original output and exit handle', () => {
  equal(receipt, id)
  equal(ended?.exit, { code: 7 })
  equal(scripts.some((s) => s.includes(`/receipts/${workspace}/${id}`)), true)
})

test('an empty exit receipt is a run that ended with its code unknown', async () => {
  state = 'pending'
  let cut = await first.start('printf cut', undefined, mint())
  state = 'exit '
  equal((await first.look(cut))?.exit, { code: null })
})

test('a workspace refuses another workspace process rather than inspecting its pid', async () => {
  let wrong = executionWorkspace(g, transport, { ...target, workspace: other })
  await throws(() => wrong.look(id))
})

test('retrying a durable call with a different command cannot overwrite its receipt', async () => {
  await throws(() => recovered.start('printf twice', undefined, call))
})

test('workspace connection errors propagate with no local execution fallback', async () => {
  let bad = executionWorkspace(g, {
    execute: () => Promise.reject(new Error('unreachable')),
  }, target)
  await throws(() => bad.read('/missing'))
})

// A local observer must not signal or classify an unrelated local pid that
// happens to have the same number as a remote command.
let foreign = mint()
await g.apply([{
  entity: { eid: foreign },
  process: { workspace, pid: 424242 },
}])
let { watch, vanished, gone, store } = await import('@yaks/process')
let localStore = store(g)
let touched = 0
let opts = {
  running: () => {
    touched++
    return Promise.resolve(false)
  },
}
let resumed = await watch(localStore, opts)
let missing = await vanished(localStore, opts)
let over = await gone(localStore, foreign, opts)
test('local process observers leave workspace-qualified runs to their connector', () => {
  equal(resumed, [])
  equal(missing, [])
  equal(over, false)
  equal(touched, 0)
})

let missingRead = executionWorkspace(g, {
  execute: () => Promise.resolve('path\n'),
}, target)
test('a missing user file is a path refusal rather than a connector failure', async () => {
  let error = await throws(() => missingRead.read('absent'))
  equal((error as Error).name, 'CallError')
})

// A path that can't be made (its parent is a file) is the caller's to fix,
// through the computer's own shell.
let blocked = await Deno.makeTempFile()
let local = await localConnector().connect('local://')
let writing = executionWorkspace(g, local, { ...target, root: '/' })
test('an unwritable path is a path refusal rather than a connector failure', async () => {
  let error = await throws(() => writing.write(`${blocked}/child`, 'x'))
  equal((error as Error).name, 'CallError')
  let dir = await Deno.makeTempDir()
  await writing.write(`${dir}/a/b.txt`, 'hi')
  equal(await Deno.readTextFile(`${dir}/a/b.txt`), 'hi')
})

test('each command starts in a scope carrying its workspace limits', async () => {
  let seen: string[] = []
  let capped = executionWorkspace(g, {
    execute: (script) => {
      seen.push(script)
      return Promise.resolve(script.includes("printf 'exit '") ? 'pending' : '')
    },
  }, { ...target, limits: ['MemoryMax=6G', 'MemorySwapMax=0'] })
  await capped.start('true')
  ok(
    seen.some((s) =>
      s.includes(
        "'--property=MemoryMax=6G' '--property=MemorySwapMax=0' setsid",
      )
    ),
  )
})

let told: string[] = []
let speaker = mint()
let speaking = executionWorkspace(g, {
  execute: (script) => {
    told.push(script)
    return Promise.resolve(script.includes("printf 'exit '") ? 'pending' : '')
  },
}, {
  ...target,
  env: (session, call) => ({ WHO: session, CALL: call, OTHER: undefined }),
})
let running = mint()
await g.apply([{ entity: { eid: running } }])
await speaking.start('true', undefined, running, speaker)
let named = told.join('\n')
told.length = 0
await speaking.start('true')
let unnamed = told.join('\n')
test('a command is run with the variables of the session and call that start it', () => {
  ok(new RegExp(`export CALL=\\S*${running}`).test(named))
  ok(new RegExp(`export WHO=\\S*${speaker}`).test(named))
  ok(named.includes('unset OTHER'))
  ok(!unnamed.includes('WHO'))
})

let passed: unknown[] = []
await recordedWorkspace(g, workspace, {
  ...speaking,
  start: (_command, _cwd, _call, session) => {
    passed.push(session)
    return Promise.resolve('handle')
  },
}).start('true', undefined, undefined, speaker)
test('a recorded workspace names the session to the one it records', () => {
  equal(passed, [speaker])
})

let asked: unknown[] = []
let operations = workspaceEffects(g, (_id, _actor, run) =>
  run({
    ...speaking,
    start: (_command, _cwd, _call, session) => {
      asked.push(session)
      return Promise.resolve('handle')
    },
    look: () => Promise.resolve({ exit: { code: 0 } }),
    tail: () => Promise.resolve([]),
  }))
let caller = mint()
await operations.shell({ command: 'true', workspace, cwd: '/repo' }, {
  id: mint(),
  source: mint(),
  actor: { via: caller },
  progress: () => Promise.resolve(),
})
test('a shell effect runs its command as the session that asked for it', () => {
  equal(asked, [caller])
})

// What a command printed reads back from any byte on, bytes as they were,
// through the computer's own shell.
let receipts = await Deno.makeTempDir()
let printed = mint()
await g.apply([{
  entity: { eid: printed },
  process: { workspace, command: 'printf', cwd: '/repo' },
}])
let bytes = Uint8Array.of(0, 255, 10, 104, 105)
await Deno.mkdir(`${receipts}/${workspace}/${printed}`, { recursive: true })
await Deno.writeFile(`${receipts}/${workspace}/${printed}/output`, bytes)
let here = executionWorkspace(g, await localConnector().connect('local://'), {
  ...target,
  receipts,
})
let read = await Promise.all(
  [0, 3, 5].map((from) => here.output(printed, from)),
)
let unknown = await here.output(mint(), 0)
// A receipt written before output was capped: one line past what a read takes.
let long = mint()
await g.apply([{
  entity: { eid: long },
  process: { workspace, command: 'grep', cwd: '/repo' },
}])
await Deno.mkdir(`${receipts}/${workspace}/${long}`, { recursive: true })
await Deno.writeTextFile(
  `${receipts}/${workspace}/${long}/output`,
  'x'.repeat(700_000) + 'end',
)
let ending = await here.tail(long, Number.MAX_SAFE_INTEGER)
await Deno.remove(receipts, { recursive: true })
test('a command output reads from any byte on, as it was printed', () => {
  equal(read, [bytes, bytes.subarray(3), new Uint8Array()])
  equal(unknown, new Uint8Array())
})

// Two greps still printing, on their way to 8.8 GB and 4.5 GB, were read whole
// by each wait on them (bug 4510d16c).
test('the end of a long output is read, never the whole of it', () => {
  equal(ending.length, 1)
  equal(ending[0].length, 512 * 1024)
  ok(ending[0].endsWith('xend'))
})

let held = await Deno.makeTempDir()
// Well past the 256 KiB a command's output keeps.
let screenshot = Uint8Array.from({ length: 700_000 }, (_, i) => i % 251)
await Deno.writeFile(held + '/shot.png', screenshot)
let reader = executionWorkspace(g, await localConnector().connect('local://'), {
  workspace,
  root: held,
  receipts: held + '/receipts',
})
let whole = await reader.readBytes!('shot.png', screenshot.length)
let refused = await throws(
  () => reader.readBytes!('shot.png', 1000),
) as Error
await Deno.remove(held, { recursive: true })

test('a file past the command output cap is read whole', () => {
  equal(whole, screenshot)
})

test('a file over the limit is refused with its size and the fix', () => {
  ok(refused instanceof CallError)
  ok(refused.message.includes('700000 bytes'))
  ok(refused.message.includes('1000 byte limit'))
  ok(refused.message.includes('scale an image down'))
})

test('a command or a file call enters the workspace first; looking at a process never does', async () => {
  let did: string[] = []
  let entered = executionWorkspace(g, {
    execute: (script) => {
      let look = script.includes("printf 'exit '")
      did.push(look ? 'look' : 'run')
      return Promise.resolve(look ? 'pending' : 'ok\n')
    },
  }, {
    ...target,
    enter: () => {
      did.push('enter')
      return Promise.resolve()
    },
  })
  let id = await entered.start('true')
  equal(did.splice(0), ['enter', 'run', 'look'])
  await entered.look(id)
  await entered.tail(id, 1)
  await entered.kill(id, 'SIGTERM')
  equal(did.splice(0).includes('enter'), false)
  await entered.read('a')
  await entered.write('a', 'b')
  equal(did, ['enter', 'run', 'enter', 'run'])
})
