import { clock, equal, test } from '@yaks/testing'
import {
  type Ended,
  HELD,
  type Keep,
  KEPT,
  type KeptRun,
  outlasting,
  type Receipt,
  receipting,
} from './outlast.ts'

let memory = (): Keep & { held: Map<string, unknown> } => {
  let held = new Map<string, unknown>()
  return {
    held,
    get: <T>(key: string) => Promise.resolve(held.get(key) as T | undefined),
    put: (key, value) => Promise.resolve(void held.set(key, value)),
    delete: (key) => Promise.resolve(held.delete(key)),
  }
}

let body = (text: string) => ({
  said: [{ entity: { eid: '$said' }, content: { body: text } }],
})

// A run the test ends when it likes, counting how many were begun.
let runs = () => {
  let begun = 0
  let end = (_: Ended) => {}
  let say = (_: string) => {}
  let run = (doing: (step: string) => void) => {
    begun++
    say = doing
    return new Promise<Ended>((done) => end = done)
  }
  return {
    run,
    end: (out: Ended) => end(out),
    say: (step: string) => say(step),
    begun: () => begun,
  }
}

// The object's calls, on a clock the test advances.
let calls = <Replay = never>(keep: Keep, patience: number) => {
  let c = clock()
  let records = new Map<string, KeptRun<Replay>>()
  let reopen = () =>
    outlasting(keep, {
      get: (id) => Promise.resolve(records.get(id)),
      put: (id, record) => Promise.resolve(void records.set(id, record)),
    }, { patience, now: c.now, after: c.after, report: () => {} })
  return { c, call: reopen(), reopen }
}

let zero = '1970-01-01T00:00:00.000Z'

test('an effect after a pending reply keeps its handle and belongs to its running attempt', async () => {
  let held = new Map<string, Receipt>()
  let reopen = () =>
    receipting({
      get: (key) => Promise.resolve(held.get(key)),
      put: (key, record) => Promise.resolve(void held.set(key, record)),
    }, () => {})
  let first = reopen()
  let end = Promise.withResolvers<void>()
  let attempt = ''
  let active: Promise<void> | undefined
  let running = { running: zero, run: 'handle' }
  try {
    await first.ask('key', ({ within }) => {
      active = within((id) => {
        attempt = id
        return end.promise
      })
      return Promise.resolve(running)
    })
    await first.effect(attempt)
    let replacement = reopen()
    equal(
      await replacement.ask('key', () => {
        throw Error('The invocation ran twice')
      }),
      running,
    )
    let refused = await replacement.effect(attempt).then(
      () => false,
      () => true,
    )
    equal(refused, true)
  } finally {
    end.resolve()
    await active
  }
})

for (let replay of [undefined, true]) {
  test(`a resent ${replay ? 'script' : 'tool'} recovers the completed run when its reply was not saved`, async () => {
    let runs = new Map<string, KeptRun<boolean>>()
    let receipts = new Map<string, Receipt>()
    let reports: unknown[] = []
    let keep = memory()
    let time = clock()
    let open = (loseReply: boolean) => {
      let call = outlasting<boolean>(keep, {
        get: (id) => Promise.resolve(runs.get(id)),
        put: (id, record) => Promise.resolve(void runs.set(id, record)),
      }, { now: time.now, after: time.after })
      let receipt = receipting(
        {
          get: (id) => Promise.resolve(receipts.get(id)),
          put: (id, record) =>
            loseReply && 'heard' in record
              ? Promise.reject(Error('the reply was lost'))
              : Promise.resolve(void receipts.set(id, record)),
        },
        (error) => reports.push(error),
        time.now,
      )
      return { call, receipt }
    }

    let first = open(true)
    let expected = { ...body('the saved answer'), asked: zero }
    equal(
      await first.receipt.ask('one invocation', ({ before }) =>
        first.call(
          async (_, mark) => {
            await mark()
            return body('the saved answer')
          },
          undefined,
          replay,
          before,
        )),
      expected,
    )
    equal(reports.length, 1)

    let replacement = open(false)
    let retry = () =>
      replacement.receipt.ask('one invocation', () => {
        throw Error('The invocation ran twice')
      }, (handle) => replacement.call.recover(handle))
    equal(await retry(), expected)
    equal(await retry(), expected)
    equal(reports.length, 1)
  })
}

test('a pending reply links its handle before the receipt can be lost', async () => {
  let { c, call, reopen } = calls<boolean>(memory(), 10)
  let held = new Map<string, Receipt>()
  let records = {
    get: (key: string) => Promise.resolve(held.get(key)),
    put: (key: string, receipt: Receipt) =>
      'heard' in receipt && 'running' in receipt.heard
        ? Promise.reject(Error('The reply was lost'))
        : Promise.resolve(void held.set(key, receipt)),
  }
  let begin = () => receipting(records, () => {}, c.now)
  let original = runs()
  let first = begin().ask(
    'one invocation',
    ({ before }) => call(original.run, 10, true, before),
  )
  await c.advance(10)
  let pending = await first
  if (!('running' in pending)) throw Error('Expected a pending result')
  original.end(body('the saved answer'))
  equal(await call.read(zero, 10, pending.run), {
    ...body('the saved answer'),
    asked: zero,
  })
  let replacement = reopen()
  equal(
    await begin().ask(
      'one invocation',
      () => {
        throw Error('The invocation ran twice')
      },
      (handle) => replacement.recover(handle),
    ),
    { ...body('the saved answer'), asked: zero },
  )
})

test('a call within patience is answered with its own answer', async () => {
  let { call } = calls(memory(), 50)
  let heard = await call(() => Promise.resolve(body('deployed v42')))
  equal(heard, { ...body('deployed v42'), asked: zero })
})

test('a call past patience is still running; the next joins it and hears how it ended', async () => {
  let keep = memory()
  let { c, call } = calls(keep, 50)
  let r = runs()
  let first = call(r.run, 20)
  await c.advance(20)
  equal((await first as { running: string }).running, zero)
  r.say('restoring files')
  let waiting = call(r.run, 20)
  await c.advance(20)
  equal((await waiting as { doing: string }).doing, 'restoring files')
  let joined = call(r.run)
  await c.advance(0)
  r.end(body('deployed v42'))
  equal((await joined as { said: unknown }).said, body('deployed v42').said)
  await c.advance(0)
  equal([r.begun(), keep.held.size], [1, 0])
})

test('calls are idle only once nothing runs and no handle is held', async () => {
  let { c, call } = calls(memory(), 50)
  let r = runs()
  equal(call.idle(), true)
  let first = call(r.run, 20)
  await c.advance(20)
  await first
  equal(call.idle(), false)
  r.end(body('deployed v42'))
  await c.advance(0)
  equal(call.idle(), true)
})

test('an answer nobody heard goes to the next call, once, then calls run again', async () => {
  let { c, call } = calls(memory(), 10)
  let r = runs()
  let first = call(r.run)
  await c.advance(10)
  await first
  r.end({ refused: { code: 'arguments', text: 'could not compile' } })
  await c.advance(0)
  equal(await call(r.run), {
    refused: { code: 'arguments', text: 'could not compile' },
    asked: zero,
    late: true,
  })
  await c.advance(0)
  let again = call(r.run)
  await c.advance(0)
  r.end(body('deployed v43'))
  equal(((await again) as { late?: true }).late, undefined)
  equal(r.begun(), 2)
})

test('an answer kept past its time is dropped and the call runs', async () => {
  let { c, call } = calls(memory(), 10)
  let r = runs()
  let first = call(r.run)
  await c.advance(10)
  await first
  r.end(body('deployed v42'))
  await c.advance(0)
  await c.advance(KEPT)
  let fresh = call(r.run)
  await c.advance(0)
  r.end(body('deployed v43'))
  equal(((await fresh) as { said: unknown }).said, body('deployed v43').said)
  equal(r.begun(), 2)
})

test('a handle reads the same refusal after pickup, a newer run and restart', async () => {
  let { c, call, reopen } = calls(memory(), 10)
  let r = runs()
  let first = call(r.run)
  await c.advance(10)
  let { run } = await first as { run: string }
  let refusal = {
    refused: { code: 'browser_wait_expired', text: 'Step 2 timed out.' },
  }
  r.end(refusal)
  await c.advance(0)
  let expected = { ...refusal, asked: zero, late: true as const }
  equal(await call.read(zero, 10, run), expected)
  await call(() => Promise.resolve(body('new answer')))
  equal(await reopen().read(zero, 10, run), expected)
  equal(r.begun(), 1)
})

test('a reset before completion leaves an interrupted result behind the handle', async () => {
  let { c, call, reopen } = calls(memory(), 10)
  let r = runs()
  let first = call(r.run)
  await c.advance(10)
  let { run } = await first as { run: string }
  let stopped = await reopen().read(zero, 10, run)
  equal(stopped, {
    asked: zero,
    failed:
      'The tool execution restarted before recording an answer. Check what changed before asking again.',
  })
  equal(r.begun(), 1)
})

test('a handle answers hours after its run ended', async () => {
  let { c, call, reopen } = calls(memory(), 10)
  let r = runs()
  let first = call(r.run)
  await c.advance(10)
  let { run } = await first as { run: string }
  let out = body('243 passed')
  r.end(out)
  await c.advance(HELD - 1)
  equal(await reopen().read(zero, 10, run), { ...out, asked: zero, late: true })
  await c.advance(1)
  equal('refused' in await reopen().read(zero, 10, run), true)
})
