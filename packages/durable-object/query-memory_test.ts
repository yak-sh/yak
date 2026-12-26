import { resolvers } from '@yaks/fp'
import { equal, test, throws } from '@yaks/testing'
import { queryJson, queryMemory } from './query-memory.ts'

test('queued reads get page space and a wide read can use it for its subpages', async () => {
  let connection = {}
  let ends = new Map<Response, () => void>()
  let read = queryMemory(
    () => connection,
    (answer, end) => {
      ends.set(answer, end)
      return answer
    },
    { page: 10, store: 20 },
  )
  let page = (name: string) =>
    read((spend) => {
      spend(10)
      return new Response(name)
    }, { admission: 'page' })
  let first = await page('first')
  let second = await page('second')
  let abort = new AbortController()
  let cancelled = read(() => {
    throw new Error('cancelled read ran')
  }, { signal: abort.signal, admission: 'page' })
  let started: string[] = []
  let wide = read(async (spend) => {
    started.push('wide')
    spend(10)
    let part = await page('part')
    let text = await part.text()
    ends.get(part)!()
    return new Response(text)
  }, { admission: 'wide' })
  let next = read((spend) => {
    started.push('next')
    spend(10)
    return new Response('next')
  }, { admission: 'page' })
  abort.abort(new Error('left the page'))
  await throws(() => cancelled, 'left the page')
  ends.get(first)!()
  await Promise.resolve()
  equal(started, [])
  ends.get(second)!()
  let answer = await wide
  equal(started, ['wide'])
  equal(await answer.text(), 'part')
  ends.get(answer)!()
  equal(await (await next).text(), 'next')
  equal(started, ['wide', 'next'])
})

test('a disconnect frees the Store while its read or body is still held', async () => {
  let connection = {}
  let ended: (() => void) | undefined
  let read = queryMemory(
    () => connection,
    (answer, release) => {
      ended = release
      return answer
    },
    { page: 10, store: 10 },
  )
  let page = (signal?: AbortSignal) =>
    read((spend) => {
      spend(10)
      return new Response('page')
    }, { signal, admission: 'page' })

  let disconnected = new AbortController()
  await page(disconnected.signal)
  let drained = ended!
  disconnected.abort()
  await read.value((spend) => spend(10), {})

  let active = new AbortController()
  let started = resolvers<void>()
  let continueRead = resolvers<void>()
  let pending = read(async (spend) => {
    spend(10)
    started.resolve()
    await continueRead.promise
    return new Response('abandoned')
  }, { signal: active.signal, admission: 'page' })
  await started.promise
  drained()
  active.abort()
  await read.value((spend) => spend(10), {})
  let next = await page()
  continueRead.resolve()
  await throws(() => pending, 'aborted')
  equal(await next.text(), 'page')
  ended!()
})

test('a disconnect during the handoff returns the granted read space', async () => {
  let connection = {}
  let release!: () => void
  let read = queryMemory(
    () => connection,
    (answer, end) => {
      release = end
      return answer
    },
    { page: 10, store: 10 },
  )
  let page = (signal?: AbortSignal) =>
    read((spend) => {
      spend(10)
      return new Response('page')
    }, { signal, admission: 'page' })
  await page()
  let disconnected = new AbortController()
  let queued = page(disconnected.signal)
  let taken = Promise.withResolvers<boolean>()
  let next = read.value(() => taken.resolve(true), { admission: 'page' })
  release()
  disconnected.abort()
  // The later read can take the space without waiting for the abandoned
  // call to resume. One new turn is enough for the admission's continuations.
  equal(
    await Promise.race([
      taken.promise,
      new Promise<boolean>((done) => setImmediate(() => done(false))),
    ]),
    true,
  )
  await throws(() => queued, 'aborted')
  await next
})

test('a read waits for room inside its owner’s admission wait', async () => {
  let connection = {}, waits: string[] = []
  let release!: () => void
  let read = queryMemory(() => connection, (answer, end) => {
    release = end
    return answer
  }, {
    page: 10,
    store: 10,
    admitting: async (wait) => {
      waits.push('waiting')
      let leave = await wait()
      waits.push('admitted')
      return leave
    },
  })
  let page = () =>
    read((spend) => {
      spend(10)
      return new Response('page')
    }, { admission: 'page' })
  await page()
  let queued = page()
  await new Promise((done) => setImmediate(done))
  equal(waits, ['waiting', 'admitted', 'waiting'])
  release()
  await queued
  equal(waits, ['waiting', 'admitted', 'waiting', 'admitted'])
})

test('a read admitted by its own size waits only for the room it needs', async () => {
  let held = queryMemory(() => ({}), (answer) => answer, {
    page: 10,
    store: 10,
  })
  let started: string[] = []
  let gates = new Map<string, () => void>()
  let read = (name: string, bytes: number) =>
    held.value(async (spend) => {
      started.push(name)
      spend(bytes)
      let { promise, resolve } = resolvers<void>()
      gates.set(name, resolve)
      await promise
    }, { admission: bytes })
  let turn = () => new Promise((go) => setTimeout(go))
  let runs = [read('a', 4), read('b', 4), read('c', 4)]
  await turn()
  equal(started, ['a', 'b'])
  gates.get('a')!()
  await runs[0]
  await turn()
  equal(started, ['a', 'b', 'c'])
  gates.get('b')!()
  gates.get('c')!()
  await Promise.all(runs)
})

test('a member’s empty result reads after its inherited allowance was released', async () => {
  let connection = {}
  let read = queryMemory(() => connection, (answer) => answer)
  let resume = resolvers<void>()
  let member!: Promise<unknown>
  await read.value(() => {
    member = resume.promise.then(() => queryJson(new Response('[]')))
  }, { admission: 'wide' })
  resume.resolve()
  equal(await member, [])
})

test('a member’s body can resume after its inherited allowance was released', async () => {
  let connection = {}
  let read = queryMemory(() => connection, (answer) => answer)
  let pulling = resolvers<void>()
  let resume = resolvers<void>()
  let body = new ReadableStream<Uint8Array>({
    async pull(stream) {
      pulling.resolve()
      await resume.promise
      stream.enqueue(new TextEncoder().encode('[]'))
      stream.close()
    },
  }, { highWaterMark: 0 })
  let member!: Promise<unknown>
  await read.value(() => {
    member = queryJson(new Response(body))
    return pulling.promise
  }, { admission: 'wide' })
  resume.resolve()
  equal(await member, [])
})

test('a member’s body still counts against a live allowance', async () => {
  let connection = {}
  let read = queryMemory(() => connection, (answer) => answer, {
    page: 16,
    store: 16,
  })
  await throws(
    () =>
      read.value(() => queryJson(new Response('[1]')), { admission: 'wide' }),
    'The request reached 24 estimated bytes',
  )
})
