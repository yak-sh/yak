// A machine that stops answering never holds a call open: shell and wait end
// with an error once their timeout and its slack have passed.
import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import type { Machine } from './mod.ts'
import { machineTools } from './tools.ts'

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
