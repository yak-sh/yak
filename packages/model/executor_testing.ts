import { assertEquals } from '@std/assert'
import type { Inference } from './mod.ts'
import type { Env as ExecutorEnv, ModelExecutor } from './executor.ts'

/** The hosted executor run in this process against `env`'s kernel
 * with the supplied kernel, its private requests and receipts kept in the
 * app's own bucket and its provider calls sent on `send`: `dispatched` holds
 * what it was handed, `workflows` its runs, and `quiet` waits until neither
 * it nor the stores have work left. */
export let executions = <Grant>(model: ModelExecutor<Grant>) =>
(
  receipts: ExecutorEnv<Grant>['RECEIPTS'],
  kernel: ExecutorEnv<Grant>['KERNEL'],
  settled: () => Promise<unknown>,
  send?: typeof fetch,
) => {
  let dispatched: Inference[] = []
  let workflows: Promise<unknown>[] = []
  let executor: ExecutorEnv<Grant> = {
    RECEIPTS: receipts,
    KERNEL: kernel,
    MODEL_FETCH: send,
    INFERENCES: {
      create: ({ id, params }) => {
        if (dispatched.some((sent) => sent.call === id)) {
          return Promise.reject(Error('exists'))
        }
        assertEquals(id, params.call)
        dispatched.push(params)
        workflows.push(
          model.run(executor, params, { do: (_name, _c, work) => work() }),
        )
        return Promise.resolve()
      },
      get: (id) =>
        Promise.resolve({
          status: () =>
            dispatched.some((sent) => sent.call === id)
              ? Promise.resolve({ status: 'running' })
              : Promise.reject(Error('missing')),
        }),
    },
  }
  let binding = {
    version: () => Promise.resolve({ executor: model.release, id: 'live' }),
    submit: (job: Inference) => model.submit(executor, job),
  }
  let quiet = async () => {
    for (let runs = -1; runs != workflows.length;) {
      runs = workflows.length
      await Promise.all(workflows)
      await settled()
    }
  }
  return { binding, dispatched, workflows, quiet }
}
