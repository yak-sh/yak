// What the kernel's door says about a request ends in Workers Logs: the trace
// of an Operator step, and a stalled request's pending waits.
import { children } from '@yaks/durable-object/children'
import { DIRECTORY } from '@yaks/platform/names'
import { clock, equal, test } from '@yaks/testing'
import { spansOf, type Tally, tallying, traced } from '@yaks/workerd/hops'
import { doorOf, type Served, storeOf } from './door.ts'
import { DEADLINE } from '../directory/store-wake.ts'
import type { Namespace } from '@yaks/durable-object/door'

test('a traced store read names what was asked and none of the values', async () => {
  let tally: Tally = new Map()
  traced(tally)
  let door = doorOf(() => Promise.resolve(new Response('[]')), 'yak/platform')
  let q = encodeURIComponent('.phone_line.number=+15550100&.limit=1')
  await tallying(tally, () => door(`/query?q=${q}&names=0`))
  equal(spansOf(tally).map(([, , , what]) => what), [
    'yak/platform /query?q=.phone_line.number=?&.limit=1&names=?',
  ])
})

// A read no store answers is answered in time, not held for its caller's cap:
// the directory's reads take this path too (bug 9e9b3e3e).
test('a read no store answers is answered 504, not held', async () => {
  let ns = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: () => new Promise<Response>(() => {}) }),
  } as unknown as Namespace
  let clock = {
    now: () => 0,
    after: (_ms: number, run: () => void) => {
      let timer = setTimeout(run, 0)
      return () => clearTimeout(timer)
    },
  }
  let app = { eid: 'printbound', access: 'public' } as unknown as Served
  let door = storeOf(
    children({ binding: ns }),
    'checks/printbound.c0b772',
    app,
    undefined,
    undefined,
    clock,
  )
  let answer = await door('/uses')
  equal(answer.status, 504)
  equal(((await answer.json()) as { error: string }).error, 'StoreTimeout')
})

// The caller's own stall is not the store's: an app test's runner stood still
// for 9.9 s and its read was answered 504 before it had left (bug 434c8029).
test('a read outlasts a stall of its own caller', async () => {
  let reply = (_: Response) => {}
  let ns = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: () => new Promise<Response>((resolve) => reply = resolve),
    }),
  } as unknown as Namespace
  let time = clock()
  let app = { eid: 'printbound', access: 'public' } as unknown as Served
  let door = storeOf(
    children({ binding: ns }),
    'checks/printbound.c0b772',
    app,
    undefined,
    undefined,
    time,
  )
  let answer = door('/uses')
  await time.advance(0)
  time.stall(20_000)
  reply(new Response('{}'))
  equal((await answer).status, 200)
})

// The directory's own reads are bounded too: the reach asks it /eids as a query
// begins, and a directory that does not answer held that query (bug 9e9b3e3e).
test('a directory read no answer comes back for is answered 504', async () => {
  let ns = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: () => new Promise<Response>(() => {}) }),
  } as unknown as Namespace
  let clock = {
    now: () => 0,
    after: (_ms: number, run: () => void) => {
      let timer = setTimeout(run, 0)
      return () => clearTimeout(timer)
    },
  }
  let directory = storeOf(
    children({ binding: ns }),
    DIRECTORY,
    undefined,
    undefined,
    undefined,
    clock,
  )
  let answer = await directory('/eids?apps=printbound')
  equal(answer.status, 504)
})

// A socket upgrade is held open for its whole life, so the read wait does not
// bound it: the door sends it on with no read deadline.
test('a socket upgrade is sent on without a read deadline', async () => {
  let sent: Headers | undefined
  let ns = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: (req: Request) => {
        sent = req.headers
        return Promise.resolve(new Response('accepted'))
      },
    }),
  } as unknown as Namespace
  let clock = { now: () => 0, after: () => () => {} }
  let app = { eid: 'printbound', access: 'public' } as unknown as Served
  let door = storeOf(
    children({ binding: ns }),
    'checks/printbound.c0b772',
    app,
    undefined,
    undefined,
    clock,
  )
  let socket = new Request('http://store/api/ws', {
    headers: { upgrade: 'websocket' },
  })
  let answer = await door('/api/ws', socket)
  equal(answer.status, 200)
  equal(sent?.has(DEADLINE), false)
})

// An app pinned to a base release is bounded like any other app's read: its
// store's answer is not held past the read wait (bug 9e9b3e3e).
test('a read of an app pinned to a base release no store answers is answered 504, not held', async () => {
  let ns = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: () => new Promise<Response>(() => {}) }),
  } as unknown as Namespace
  let clock = {
    now: () => 0,
    after: (_ms: number, run: () => void) => {
      let timer = setTimeout(run, 0)
      return () => clearTimeout(timer)
    },
  }
  let app = {
    eid: 'printbound',
    access: 'public',
    base: '1',
  } as unknown as Served
  let door = storeOf(
    children({ binding: ns }),
    'checks/printbound.c0b772',
    app,
    undefined,
    undefined,
    clock,
  )
  let answer = await door('/uses')
  equal(answer.status, 504)
  equal(((await answer.json()) as { error: string }).error, 'StoreTimeout')
})

// The runtime can lose one read on its way to a directory that is answering
// others (bug 98de4609). An app's slow store is not asked twice.
test('a directory read lost on its way is sent again, an app read is not', async () => {
  let ask = async (name: Parameters<typeof storeOf>[1], app?: Served) => {
    let signals: AbortSignal[] = []
    let ns = {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: (req: Request) => {
          signals.push(req.signal)
          return signals.length == 1
            ? new Promise<Response>(() => {})
            : Promise.resolve(new Response('[]'))
        },
      }),
    } as unknown as Namespace
    let time = clock()
    let door = storeOf(
      children({ binding: ns }),
      name,
      app,
      undefined,
      undefined,
      time,
    )
    let answer = door('/query?q=.space')
    // In steps, so a second send can answer before the deadline's timer.
    for (let s = 0; s < 11; s++) await time.advance(1_000)
    return [(await answer).status, signals.length, signals[0].aborted]
  }
  equal(await ask(DIRECTORY), [200, 2, true])
  let app = { eid: 'printbound', access: 'member' } as unknown as Served
  equal(await ask('checks/printbound.c0b772', app), [504, 1, true])
})

// A stalled directory was sent every waiting read twice, and refused calls as
// overloaded (bug dbe06394). A read is sent again once a later one is answered.
test('a stalled directory is not sent every waiting read again', async () => {
  let held: ((answer: Response) => void)[] = []
  let ns = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: () => new Promise<Response>((resolve) => held.push(resolve)),
    }),
  } as unknown as Namespace
  let time = clock()
  let door = storeOf(
    children({ binding: ns }),
    DIRECTORY,
    undefined,
    undefined,
    undefined,
    time,
  )
  let answers = Array.from({ length: 20 }, () => door('/query?q=.space'))
  // In steps, as the door's waits are each set when the last has run.
  for (let s = 0; s < 3; s++) await time.advance(1_000)
  equal(held.length, 21, 'one read asks whether the directory answers')
  held[19](new Response('[]'))
  equal((await answers[19]).status, 200)
  for (let s = 0; s < 2; s++) await time.advance(1_000)
  equal(held.length, 39, 'reads sent before the answered one were lost')
  for (let answer of held) answer(new Response('[]'))
  equal(
    (await Promise.all(answers)).map((answer) => answer.status),
    answers.map(() => 200),
  )
})
