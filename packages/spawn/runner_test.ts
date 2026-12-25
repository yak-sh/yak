import { test, until } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { runs } from './machines.ts'
import type { Observation } from '@yaks/outside'
import { type Child, launching, run, type Runner } from './runner.ts'
import { INIT, ME, say, space, TASK } from './testing.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// The space's tools as its connector runs them: called as the machine's
// owner, answering their content.body.
let tools = (g: Graph): Runner['call'] => async (name, args) => {
  let out = await runs()[name]({
    entity: { eid: crypto.randomUUID() },
    call: { name, args, actor: ME },
  }, g) as Bundle[]
  return String(comp(out[0], 'content')?.body ?? '')
}

// A CLI that prints `lines` and exits `code`, keeping what it was started
// with.
let cli = (lines: string[], code: number | null) => {
  let started: { argv: string[]; cwd: string; env: Record<string, string> }[] =
    []
  let launch: Runner['launch'] = (argv, o) => {
    started.push({ argv, ...o })
    return Promise.resolve<Child>({
      pid: 7,
      lines: (async function* () {
        yield* lines
      })(),
      done: Promise.resolve(code),
    })
  }
  return { launch, started }
}

test('a machine runs what its space asks with its own CLI, and its report lands on the task', async () => {
  let { g } = await space()
  let stop = new AbortController()
  let { launch, started } = cli([INIT, say('Fixed the parser.')], 0)
  let looping = run({
    machine: 'mbp',
    call: tools(g),
    checkout: (session) => Promise.resolve(`/runs/${session}`),
    launch,
    mcp: { yaks: 'https://yaks.app/mcp' },
    token: () => Promise.resolve('tok'),
    every: 1,
    signal: stop.signal,
  })
  let report = await until(
    async () => (await g.read(line`.comment.target=${TASK}&*`))[0],
    {
      label: 'the report on the task',
    },
  )
  stop.abort()
  await looping
  assertEquals(started.length, 1)
  let [{ argv, cwd, env }] = started
  assertEquals(cwd, '/runs/S1')
  assertEquals(argv[0], 'claude')
  assert(!argv.includes('tok'))
  assertEquals(Object.values(env).filter((v) => v == 'tok').length, 1)
  assertStringIncludes(String(comp(report, 'doc')?.body), 'Fixed the parser.')
  let [row] = await g.get(['S1'])
  assertEquals(comp(row, 'process')?.pid, 7)
  assertEquals(comp(row, 'exit')?.code, 0)
})

test('the runner observes a CLI launch once and hands its stream and exit to the session owner', async () => {
  let status = Promise.withResolvers<
    { success: boolean; code: number; signal: null }
  >()
  let events: Observation[] = []
  let calls = 0
  let child = await launching(['/private/codex'], { cwd: '/runs', env: {} }, {
    spawn: () => {
      calls++
      return {
        pid: 7,
        started: Promise.resolve(),
        stdout: new ReadableStream({
          start: (s) => {
            s.enqueue(new TextEncoder().encode('first\nlast'))
            s.close()
          },
        }),
        status: status.promise,
      }
    },
    observe: (event) => {
      events.push(event)
    },
  })
  status.resolve({ success: false, code: 1, signal: null })
  assertEquals(child.pid, 7)
  assertEquals(await Array.fromAsync(child.lines), ['first', 'last'])
  assertEquals(await child.done, 1)
  assertEquals(calls, 1)
  assertEquals(events.map(({ kind, service }) => [kind, service]), [[
    'answered',
    'agent-cli',
  ]])
})

test('the runner returns a failed startup without launching again', async () => {
  let error = new Error('not installed')
  let calls = 0
  let failed = await assertRejects(() =>
    launching(['codex'], { cwd: '/runs', env: {} }, {
      spawn: () => {
        calls++
        return {
          pid: 0,
          started: Promise.reject(error),
          stdout: new ReadableStream(),
          status: Promise.reject(error),
        }
      },
    })
  )
  assert(failed === error)
  assertEquals(calls, 1)
})
