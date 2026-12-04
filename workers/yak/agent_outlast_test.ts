import { clock, equal, test } from '@yaks/testing'
import { running } from './agent.ts'
import type { Ctx } from './tools.ts'

// An Operator's call that outlasts it runs in an object, and the stages that
// run reported reach the Operator under the call that asked (T-5268).
test("an outlasting call hands its run's stages to the caller's turn", async () => {
  let time = clock()
  // Fix the retry timer at the end of its jitter window. Only the retry
  // uses this wrapper; the simulated RPCs control their own delays.
  let retryClock = {
    ...time,
    after: (ms: number, run: () => void | Promise<void>) =>
      time.after(Math.ceil(ms / 100) * 100, run),
  }
  let sends = 0
  let objects = {
    idFromName: (name: string) => name,
    get: () => ({
      invokeOperator: async () => {
        if (++sends == 1) {
          await new Promise<void>((done) => time.after(500, done))
          throw Error('Network connection lost.')
        }
        await new Promise<void>((done) => time.after(900, done))
        return {
          said: [{ entity: { eid: '$said' }, content: { body: 'shown' } }],
          timing: 'tool_preview_draft;dur=900',
        }
      },
    }),
  }
  let staged: [string, string][] = []
  let ctx = {
    env: { OUTLAST: objects, CLOCK: retryClock },
    person: 'p',
    operatorScope: { space: 's', administrative: false, local: false },
    staged: (call: string, stages: string) => staged.push([call, stages]),
  } as unknown as Ctx
  let tool = {
    name: 'app_preview',
    outlasts: () => ({ key: 'k' }),
    run: () => Promise.reject(Error('ran in the caller')),
  } as never
  let result = running(ctx, tool)({}, 'call')
  await time.advance(500)
  await time.advance(100)
  await time.advance(900)
  await result
  equal(staged.length, 1)
  equal(staged[0][0], 'call')
  let stages = Object.fromEntries(
    staged[0][1].split(', ').map((entry) => {
      let [name, duration] = entry.split(';dur=')
      return [name, Number(duration)]
    }),
  )
  equal(stages.outlast_sends, 2)
  equal(stages.outlast_failed_rpc, 500)
  equal(stages.tool_preview_draft, 900)
  equal(stages.outlast_rpc, 1500)
  equal(stages.outlast_backoff, 100)
})

// A call run in the caller's own Worker names its stages the same way, on a
// stopwatch lent for the run, so a slow deploy's turn says where it waited.
test("a call run in place hands the stages it named to the caller's turn", async () => {
  let staged: [string, string][] = []
  let ctx = {
    env: {},
    person: 'p',
    staged: (call: string, stages: string) => staged.push([call, stages]),
  } as unknown as Ctx
  let tool = {
    name: 'app_deploy',
    run: async ({ clock }: Ctx) => {
      await clock!.time('compile', () => Promise.resolve())
      return { text: 'released' }
    },
  } as never
  await running(ctx, tool)({}, 'call')
  equal(staged.map(([call, stages]) => [call, stages.split(';')[0]]), [
    ['call', 'compile'],
  ])
})
