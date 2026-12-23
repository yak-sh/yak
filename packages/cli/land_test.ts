import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { argsFor } from './args.ts'
import { withRestart } from './land.ts'
import type { Ctx } from './run.ts'

let fixture = (code = 0, failure?: 'prepare' | 'queue') => {
  let calls: unknown[] = []
  let cli = withRestart({
    name: 'land',
    description: 'Land a branch',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string' },
        'expect-head': { type: 'string' },
      },
    },
    run: (args) => (calls.push(args), code),
  }, (units) => {
    calls.push(['prepare', ...units])
    if (failure == 'prepare') return Promise.reject(new Error('unknown unit'))
    return Promise.resolve(() => {
      calls.push('queue')
      return failure == 'queue'
        ? Promise.reject(new Error('systemd unavailable'))
        : Promise.resolve('Restart queued')
    })
  })
  let ctx = {
    json: true,
    note: (line: string) => calls.push(line),
    out: () => {
      throw new Error('Restart status would break JSON output')
    },
  } as unknown as Ctx
  let run = async (...argv: string[]) =>
    await cli.run(await argsFor(cli, argv), ctx)
  return { calls, run }
}

test('land queues only the named units after a successful push and landing', async () => {
  let f = fixture()
  equal(await f.run('--cwd=/tree', '--restart=web,work'), 0)
  equal(f.calls, [
    ['prepare', 'web', 'work'],
    { cwd: '/tree', 'strict-push': true },
    'queue',
    'Restart queued',
  ])
})

test('land forwards the exact commit before queuing a restart', async () => {
  let f = fixture()
  let sha = 'a'.repeat(40)
  equal(await f.run(`--expect-head=${sha}`, '--restart=work'), 0)
  equal(f.calls, [
    ['prepare', 'work'],
    { 'expect-head': sha, 'strict-push': true },
    'queue',
    'Restart queued',
  ])
})

test('land without restart passes through unchanged', async () => {
  let f = fixture()
  equal(await f.run('--cwd=/tree'), 0)
  equal(f.calls, [{ cwd: '/tree' }])
})

test('a failed landing does not queue a restart', async () => {
  let f = fixture(1)
  equal(await f.run('--restart=web'), 1)
  equal(f.calls, [['prepare', 'web'], { 'strict-push': true }])
})

test('an invalid restart request does not land', async () => {
  let f = fixture(0, 'prepare')
  await assertRejects(() => f.run('--restart=unknown'), Error, 'unknown unit')
  equal(f.calls, [['prepare', 'unknown']])
})

test('a restart queue failure distinguishes it from a failure to land', async () => {
  let f = fixture(0, 'queue')
  await assertRejects(
    () => f.run('--restart=web'),
    Error,
    'Branch landed, but restart could not be queued',
  )
})
