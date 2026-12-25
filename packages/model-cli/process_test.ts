import { assert, assertEquals, assertRejects } from '@std/assert'
import * as io from '@yaks/file/io'
import type { Observation } from '@yaks/outside'
import { test } from '@yaks/testing'
import { run } from './process.ts'

let invocation = { command: '/private/grok', args: [], env: {} }
let output = (code: number) => ({
  success: code == 0,
  signal: null,
  code,
  stdout: new TextEncoder().encode('response'),
  stderr: new TextEncoder().encode('diagnostic'),
})

for (let code of [0, 1]) {
  test(`one CLI process reports exit ${code} to the protocol and sends value-free observations`, async () => {
    let events: Observation[] = []
    let launches = 0
    let result = await run(invocation, {
      service: 'grok',
      observe: (event) => {
        events.push(event)
      },
      spawn: () => {
        launches++
        return {
          started: Promise.resolve(),
          stdin: new WritableStream(),
          output: () => Promise.resolve(output(code)),
          kill: () => {},
        }
      },
    })
    assertEquals(result, { code, stdout: 'response', stderr: 'diagnostic' })
    assertEquals(launches, 1)
    assertEquals(events.map(({ kind, service }) => [kind, service]), [
      [code ? 'attempt-failed' : 'answered', 'grok'],
    ])
    assert(!/private|diagnostic|response/.test(JSON.stringify(events)))
  })
}

test('aborting a CLI turn kills the child and waits before removing its workspace', async () => {
  let started = Promise.withResolvers<string>()
  let stopped = Promise.withResolvers<void>()
  let exit = Promise.withResolvers<ReturnType<typeof output>>()
  let controller = new AbortController()
  let reason = new Error('caller stopped')
  let events: Observation[] = []
  let launches = 0
  let result = run({ ...invocation, signal: controller.signal }, {
    observe: (event) => {
      events.push(event)
    },
    spawn: (_, { cwd }) => {
      launches++
      started.resolve(String(cwd))
      return {
        started: Promise.resolve(),
        stdin: new WritableStream(),
        output: () => exit.promise,
        kill: () => stopped.resolve(),
      }
    },
  })
  let rejected = assertRejects(() => result)
  let cwd = await started.promise
  try {
    controller.abort(reason)
    await stopped.promise
    await io.stat(cwd)
  } finally {
    exit.resolve(output(1))
  }
  assert(await rejected === reason)
  await assertRejects(() => io.stat(cwd))
  assertEquals(launches, 1)
  assertEquals(events, [])
})
