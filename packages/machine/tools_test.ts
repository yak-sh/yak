// A machine that stops answering never holds a call open: shell and wait end
// with an error once their timeout and its slack have passed.
import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { type Graph, graph, mint } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { processDoc } from '@yaks/process'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import type { Machine } from './mod.ts'
import { recordedWorkspace } from './recorded.ts'
import { machineOperations, machineTools } from './tools.ts'
import { machineDoc } from './vocab.ts'

let silent = (started: string[]): Machine => ({
  start: (command) => {
    started.push(command)
    return new Promise(() => {})
  },
  look: () => new Promise(() => {}),
  tail: () => Promise.resolve([]),
  kill: () => Promise.resolve(),
  read: () => Promise.resolve(''),
  stat: () => Promise.resolve([]),
  write: () => Promise.resolve(),
})

let tool = (m: Machine, name: string) =>
  machineTools(m, { slack: 20 }).find((t) => t.name == name)!

test('a shell call whose machine never answers ends with an error', async () => {
  let started: string[] = []
  let shell = tool(silent(started), 'shell')
  await assertRejects(
    () => Promise.resolve(shell.run({ command: 'convert', timeout: 10 })),
    Error,
    'The machine stopped answering: the command was given 10ms',
  )
  equal(started, ['convert'])
})

test('a wait whose machine never answers ends with an error', async () => {
  let wait = tool(silent([]), 'wait')
  await assertRejects(
    () => Promise.resolve(wait.run({ process: 'p1', timeout: 10 })),
    Error,
    'the wait on process p1 was given 10ms',
  )
})

test('a machine that answers in time is unchanged', async () => {
  let m: Machine = {
    ...silent([]),
    start: () => Promise.resolve('p2'),
    look: () => Promise.resolve({ pid: 7, exit: { code: 0 } }),
    tail: () => Promise.resolve(['done']),
  }
  equal(
    await tool(m, 'shell').run({ command: 'true', timeout: 10 }),
    'process p2 exited 0\ndone',
  )
})

// A recorded workspace writes to the graph around what it asks the machine
// (bug 0d31e6ed): the error names whichever of the two was late.
let vocab = loadVocab([kernelDoc, machineDoc, processDoc])
let g = graph({ storage: ram(vocab), vocab })
let workspace = mint()
await g.apply([{ entity: { eid: workspace }, workspace: { root: '/repo' } }])

// The graph, its writes answered until `after` of them have been.
let stuck = (after: number): Graph => ({
  ...g,
  apply:
    ((...args: Parameters<Graph['apply']>) =>
      after-- > 0 ? g.apply(...args) : new Promise(() => {})) as Graph['apply'],
})
let answering: Machine = {
  ...silent([]),
  start: () => Promise.resolve('handle'),
  look: () => Promise.resolve({ exit: { code: 0 } }),
}
let shellOn = (on: Graph, m: Machine) =>
  machineOperations(recordedWorkspace(on, workspace, m), {
    slack: 20,
    call: mint(),
  }).shell({ command: 'true', timeout: 10 })

test('a shell call held up by the graph names the graph work', async () => {
  let started: string[] = []
  for (
    let [after, m, words] of [
      [0, silent(started), 'recording it before the machine was asked'],
      [1, answering, 'recording the id the machine gave it'],
      [2, answering, 'recording what the machine said of it'],
    ] as [number, Machine, string][]
  ) {
    let error = await assertRejects(
      () => shellOn(stuck(after), m),
      Error,
      words,
    )
    equal(error.message.startsWith('The graph stopped answering'), true)
  }
  equal(started, [])
})

test('a recorded machine that never answers is still the one named', async () => {
  await assertRejects(
    () => shellOn(g, silent([])),
    Error,
    'The machine stopped answering',
  )
})
