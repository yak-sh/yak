// Whose shell job a store's lend runs, and what a full sandbox pool becomes.
import { equal, test, throws } from '@yaks/testing'
import type { Bundle, Graph } from '@yaks/graph'
import type { Workspace } from '@yaks/machine'
import { POOL_BUSY } from '@yaks/sandbox/cloudflare'
import { Busy, CallError } from '@yaks/tools/errors'
import { shellLend } from './shell.ts'

let job = { command: 'make', files: { b: '$b', a: '$a' } }
let rows: Record<string, Bundle> = {
  build: { entity: { eid: 'build' }, build: { builder: 'builder' } },
  builder: {
    entity: { eid: 'builder' },
    builder: {},
    shell_job: { ...job, setup: null },
  },
}
let g = {
  get: (ids: string[]) => Promise.resolve(ids.map((id) => rows[id])),
} as unknown as Graph
let call = (shell_job: object): Bundle => ({
  entity: { eid: 'call' },
  call: { source: 'build', args: { shell_job } },
})
let lend = (edits: boolean) =>
  shellLend(() =>
    Promise.resolve({ edits, use: (run) => run({} as Workspace) })
  )
let ran = () => Promise.resolve('ran')

test("a visitor's row runs the job its builder wears, whatever order its keys are in", async () => {
  let same = { files: { a: '$a', b: '$b' }, command: 'make' }
  equal(await lend(false)(call(same), g, ran), 'ran')
})

test('a job its builder does not wear runs only for an editor', async () => {
  let other = call({ command: 'mine' })
  await throws(
    () => lend(false)(other, g, ran),
    'A shell job requires an app editor.',
  )
  equal(await lend(true)(other, g, ran), 'ran')
})

test('a full pool met inside the job is Busy, and another refusal stays itself', async () => {
  let failing = async (error: Error) => {
    try {
      await lend(true)(call(job), g, () => Promise.reject(error))
    } catch (e) {
      return e
    }
  }
  equal(
    await failing(new CallError('unavailable', POOL_BUSY)) instanceof Busy,
    true,
  )
  let limit = new CallError('limit', 'Out of seconds')
  equal(await failing(limit) === limit, true)
})

test('a full pool is asked again after 60 s, whether its error is a refusal or a plain one', async () => {
  for (
    let error of [new Error(POOL_BUSY), new CallError('unavailable', POOL_BUSY)]
  ) {
    let thrown = await lend(true)(call(job), g, () => Promise.reject(error))
      .catch((e) => e)
    equal(thrown instanceof Busy, true)
    equal((thrown as Busy).after, 60_000)
  }
})

test("a full pool reaches its build as Busy with the pool's reason, never as a refusal", async () => {
  for (
    let error of [new Error(POOL_BUSY), new CallError('unavailable', POOL_BUSY)]
  ) {
    let thrown = await lend(true)(call(job), g, () => Promise.reject(error))
      .catch((e) => e)
    equal(thrown instanceof Busy, true)
    equal(thrown instanceof CallError, false)
    equal((thrown as Error).message, POOL_BUSY)
  }
})
