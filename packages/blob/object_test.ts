import { clock, test, tick } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { decode, encode } from './store.ts'
import {
  type Bucket,
  bucketObjects,
  BucketUnavailable,
  objectBlobs,
  ObjectChanged,
  patient,
  readOnce,
  wholeObject,
} from './object.ts'

// That a real `R2Bucket` satisfies `Bucket` is checked by the compiler, in
// conform.ts — it has to live outside this compile, because
// @cloudflare/workers-types brings ambient globals with it.
//
// The stand-in a test runs against: the same methods over a Map, because no
// test should need a network or a cloud account to prove the wiring. A listing
// pages two keys at a time, so a store that stopped at the first page shows.
let fake = (): Bucket & { keys: () => string[] } => {
  let held = new Map<string, Uint8Array>()
  return {
    keys: () => [...held.keys()],
    head: (key) => {
      let bytes = held.get(key)
      return Promise.resolve(
        bytes
          ? { size: bytes.byteLength, etag: String(bytes.byteLength) }
          : null,
      )
    },
    get: (key, options) => {
      let bytes = held.get(key)
      let at = options?.range.offset ?? 0
      let end = at + (options?.range.length ?? bytes?.byteLength ?? 0)
      let part = bytes?.slice(at, end)
      return Promise.resolve(
        part
          ? {
            size: bytes!.byteLength,
            etag: String(bytes!.byteLength),
            body: new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(part)
                controller.close()
              },
            }),
            arrayBuffer: () => Promise.resolve(part.buffer as ArrayBuffer),
          }
          : null,
      )
    },
    put: (key, value) => {
      held.set(key, new Uint8Array(value as ArrayBuffer))
      return Promise.resolve(null)
    },
    delete: (keys) => {
      for (let key of [keys].flat()) held.delete(key)
      return Promise.resolve()
    },
    list: ({ prefix, cursor }) => {
      let keys = [...held.keys()].filter((k) => k.startsWith(prefix)).sort()
      let from = Number(cursor ?? 0)
      let objects = keys.slice(from, from + 2)
        .map((key) => ({
          key,
          uploaded: new Date(key.length),
          size: held.get(key)!.byteLength,
        }))
      let truncated = from + 2 < keys.length
      return Promise.resolve({
        objects,
        truncated,
        cursor: truncated ? String(from + 2) : undefined,
      })
    },
  }
}

test('the object backend stores and reads by address', async () => {
  let bucket = fake()
  let store = objectBlobs(bucket)
  assertEquals(await store.has('abc'), false)
  assertEquals(await store.get('abc'), undefined)
  await store.put('abc', encode('a long essay'))
  assertEquals(await store.has('abc'), true)
  assertEquals(decode((await store.get('abc')) as Uint8Array), 'a long essay')
})

test('a prefix namespaces the keys without changing the address', async () => {
  let bucket = fake()
  let store = objectBlobs(bucket, 'bodies/')
  await store.put('abc', encode('hello'))
  assertEquals(bucket.keys(), ['bodies/abc'])
  assertEquals(decode((await store.get('abc')) as Uint8Array), 'hello')
})

test('a whole read streams the object using the GET metadata', async () => {
  let bucket = fake()
  await bucket.put('key', encode('saved'))
  let gets = 0
  let file = await wholeObject({
    get: (key) => {
      gets++
      return bucket.get(key)
    },
  }, 'key')
  assertEquals(file?.size, 5)
  assertEquals(await new Response(file?.body).text(), 'saved')
  assertEquals(gets, 1)
})

test('a whole read resumes at the last byte after the bucket connection drops', async () => {
  let bucket = fake()
  await bucket.put('key', encode('saved'))
  let get = bucket.get, ranges: unknown[] = []
  let lost = Object.assign(Error('Network connection lost.'), {
    retryable: true,
  })
  bucket.get = async (key, options) => {
    ranges.push(options?.range)
    let object = (await get(key, options))!
    if (options) return object
    let first = true
    return {
      ...object,
      body: new ReadableStream<Uint8Array>({
        pull: (controller) => {
          if (!first) return controller.error(lost)
          first = false
          controller.enqueue(encode('sa'))
        },
      }),
    }
  }
  let file = await wholeObject(bucket, 'key', immediate)
  assertEquals(await new Response(file?.body).text(), 'saved')
  assertEquals(ranges, [undefined, { offset: 2, length: 3 }])
})

test('an object-store read fetches only the requested byte span', async () => {
  let bucket = fake()
  let calls: { offset: number; length: number }[] = []
  let get = bucket.get
  bucket.get = (key, options) => {
    if (options) calls.push(options.range)
    return get(key, options)
  }
  let store = objectBlobs(bucket)
  await store.put('abc', encode('a long essay'))
  let object = await store.open?.('abc')
  assertEquals(object?.size, 12)
  assertEquals(
    await new Response(await object!.read({ from: 2, to: 5 })).text(),
    'long',
  )
  assertEquals(calls, [{ offset: 2, length: 4 }])
})

test('a store keyed by name reads, deletes and lists every page', async () => {
  let files = bucketObjects(fake())
  assertEquals(await files.read('a/x'), null)
  await assertRejects(() => files.get('a/x'), Error, 'no object at a/x')
  for (let key of ['a/x', 'a/y', 'a/zz', 'b/x']) {
    await files.put(key, encode(key))
  }
  assertEquals(await files.has('a/y'), true)
  assertEquals(decode(await files.get('a/zz')), 'a/zz')
  assertEquals(await files.list('a/'), ['a/x', 'a/y', 'a/zz'])
  assertEquals(await files.uploaded('a/'), { 'a/x': 3, 'a/y': 3, 'a/zz': 4 })
  assertEquals(
    await files.uploaded('a/', (key, landed) => key != 'a/x' && landed > 3),
    { 'a/zz': 4 },
  )
  await files.delete('a/y')
  assertEquals(await files.list('a/'), ['a/x', 'a/zz'])
  await files.delete(['a/x', 'a/zz'])
  assertEquals(await files.list('a/'), [])
})

test('a store keyed by name deletes a thousand keys in one call', async () => {
  // The keys '0' to '2000': more than two calls' worth.
  let keys = Object.keys(Array(2001).fill(0)), calls: string[][] = []
  let bucket = fake()
  bucket.delete = (batch) => Promise.resolve(void calls.push(batch as string[]))
  await bucketObjects(bucket).delete(keys)
  assertEquals(calls.map((call) => [call[0], call.at(-1), call.length]), [
    ['0', '999', 1000],
    ['1000', '1999', 1000],
    ['2000', '2000', 1],
  ])
})

test('a busy bucket is asked again, and only while busy', async () => {
  let waits: number[] = []
  let asked = (answers: unknown[]) => {
    let n = 0
    let call = () =>
      n < answers.length ? Promise.reject(answers[n++]) : Promise.resolve(n)
    return () => patient(call, (ms) => Promise.resolve(void waits.push(ms)), 3)
  }
  assertEquals(await asked([{ code: 10058 }, { code: 10001 }])(), 2)
  // Each wait doubles from `wait`, jittered by up to half either way.
  let scaled = waits.map((ms, i) => ms / 100 / 2 ** i)
  assertEquals(scaled.map((x) => x >= 0.5 && x < 1.5), [true, true])
  await assertRejects(
    asked([{ code: 10058 }, { code: 10058 }, 'third']),
    'third',
  )
  let wrong = Object.assign(Error('list: no such bucket'), { code: 10006 })
  await assertRejects(asked([wrong, { code: 10058 }]), Error, 'no such bucket')
})

let internal = new Error(
  'head: We encountered an internal error. Please try again. (10001)',
)
let immediate = () => Promise.resolve()

for (
  let [name, error] of [
    ['the binding message', internal],
    ['an HTTP status', Object.assign(new Error('R2 down'), { status: 503 })],
    ['a statusCode', { statusCode: 500 }],
    ['an HTTP message', new Error('get: HTTP 502')],
    ['an unspecified failure', new Error('put: Unspecified error (0)')],
  ] as const
) {
  test(`a bucket retries ${name} and throws the original cause if it stays down`, async () => {
    let calls = 0
    let call = () => {
      calls++
      return Promise.reject(error)
    }
    let got = await patient(call, immediate, 3).catch((e) => e)
    assertEquals([calls, got instanceof BucketUnavailable, got.cause], [
      3,
      true,
      error,
    ])
  })
}

test('a key the bucket cannot name holds nothing', async () => {
  let bucket = fake()
  let invalid = () =>
    Promise.reject(
      new Error('get: The specified object name is not valid. (10020)'),
    )
  bucket.get = invalid
  bucket.head = invalid
  let objects = bucketObjects(bucket, immediate)
  let long = 'x'.repeat(2000)
  assertEquals(
    [
      await objects.has(long),
      await objects.read(long),
      await objects.load(long),
      await objects.open(long),
    ],
    [false, null, null, null],
  )
})

test('bucket HEAD and range GET recover without changing the requested bytes', async () => {
  let bucket = fake()
  let head = bucket.head, get = bucket.get
  let heads = 0, gets = 0
  bucket.head = (key) => ++heads == 1 ? Promise.reject(internal) : head(key)
  bucket.get = (key, opts) =>
    ++gets == 1 ? Promise.reject(internal) : get(key, opts)
  let store = objectBlobs(bucket, '', immediate)
  await store.put('abc', encode('a long essay'))
  let object = await store.open!('abc')
  assertEquals(
    await new Response(await object!.read({ from: 2, to: 5 })).text(),
    'long',
  )
  assertEquals([heads, gets], [2, 2])
})

test('buffered bucket reads retry a body that failed after GET answered', async () => {
  let bucket = fake()
  let get = bucket.get, gets = 0
  await bucket.put('abc', encode('saved'))
  bucket.get = async (key, options) => {
    let object = (await get(key, options))!
    return ++gets == 1
      ? { ...object, arrayBuffer: () => Promise.reject(internal) }
      : object
  }
  assertEquals(
    decode((await bucketObjects(bucket, immediate).read('abc'))!),
    'saved',
  )
  assertEquals(gets, 2)
})

test('a whole read the bucket sits on is asked again, and the first answer wins', async () => {
  let bucket = fake(), time = clock()
  let get = bucket.get, gets = 0
  await bucket.put('abc', encode('saved'))
  let stalled = Promise.withResolvers<void>()
  bucket.get = async (key, options) => {
    if (++gets == 1) await stalled.promise
    return get(key, options)
  }
  let reading = bucketObjects(bucket, immediate, undefined, time).read('abc')
  await tick()
  await time.advance(1000)
  assertEquals(decode((await reading)!), 'saved')
  assertEquals(gets, 2)
  stalled.resolve()
})

// A bucket reached as a Worker reaches one: six reads at a time, each
// answered when `answer` lets the oldest go.
let queued = () => {
  let bucket = fake(), get = bucket.get
  let sent: string[] = [], held: PromiseWithResolvers<void>[] = []
  bucket.get = async (key, options) => {
    sent.push(key)
    let turn = Promise.withResolvers<void>()
    held.push(turn)
    await turn.promise
    return get(key, options)
  }
  return {
    bucket,
    sent,
    answer: (n: number) => held.splice(0, n).forEach((t) => t.resolve()),
  }
}

test('reads waiting for a connection are not asked again, and one the bucket sits on after them is', async () => {
  let { bucket, sent, answer } = queued(), time = clock()
  let objects = bucketObjects(bucket, immediate, undefined, time)
  let keys = Array.from({ length: 20 }, (_, i) => `k${i}`)
  await Promise.all(keys.map((key) => bucket.put(key, encode(key))))
  let reading = Promise.all(keys.map((key) => objects.read(key)))
  await time.advance(1000)
  assertEquals(sent, keys)
  answer(19)
  await tick()
  await time.advance(1000)
  assertEquals(sent.slice(20), ['k19'])
  answer(2)
  assertEquals((await reading).map((bytes) => decode(bytes!)), keys)
})

test('one request’s unanswered reads do not hold back another’s', async () => {
  let { bucket, sent, answer } = queued(), time = clock()
  let request = {}
  let objects = bucketObjects(bucket, immediate, undefined, time, () => request)
  await bucket.put('late', encode('late'))
  let cut = Array.from({ length: 6 }, (_, i) => objects.read(`cut${i}`))
  request = {}
  let reading = objects.read('late')
  await time.advance(1000)
  assertEquals(sent.slice(7), ['late'])
  answer(8)
  assertEquals(decode((await reading)!), 'late')
  await Promise.all(cut)
})

test('a buffered PUT whose acknowledgment failed can safely be sent twice', async () => {
  let bucket = fake()
  let put = bucket.put, puts = 0
  bucket.put = async (key, bytes) => {
    await put(key, bytes)
    if (++puts == 1) throw internal
  }
  let objects = bucketObjects(bucket, immediate)
  await objects.put('abc', encode('saved'))
  assertEquals([puts, decode(await objects.get('abc'))], [2, 'saved'])
})

test('a bucket permission failure is thrown without waiting or resending', async () => {
  let wrong = Object.assign(new Error('head: forbidden (10006)'), {
    status: 403,
  })
  let calls = 0, waits = 0
  let got = await patient(
    () => (calls++, Promise.reject(wrong)),
    () => (waits++, Promise.resolve()),
  ).catch((e) => e)
  assertEquals([calls, waits, got], [1, 0, wrong])
})

test('a resumed stream refuses bytes from a different object version', async () => {
  let bucket = fake(), gets = 0
  let get = bucket.get
  await bucket.put('abc', encode('saved'))
  bucket.get = async (key, opts) => {
    let object = (await get(key, opts))!
    if (++gets > 1) {
      return {
        ...object,
        etag: 'another version',
        body: new ReadableStream<Uint8Array>({
          start: (c) => c.enqueue(encode('ved')),
          cancel: () => Promise.reject(internal),
        }),
      }
    }
    let first = true
    return {
      ...object,
      body: new ReadableStream<Uint8Array>({
        pull: (controller) => {
          if (first) {
            first = false
            controller.enqueue(encode('sa'))
          } else controller.error(internal)
        },
      }),
    }
  }
  let opened = await bucketObjects(bucket, immediate).open('abc')
  await assertRejects(
    async () => new Response(await opened!.read()).text(),
    ObjectChanged,
  )
  assertEquals(gets, 2)
})

let cancelling = async (during: 'retry' | 'get') => {
  let bucket = fake(), gets = 0
  let reached = Promise.withResolvers<void>()
  let resume = Promise.withResolvers<void>()
  let cancelled: unknown[] = []
  await bucket.put('abc', encode('saved'))
  let wait = () => {
    reached.resolve()
    return resume.promise
  }
  bucket.get = async () => {
    let first = ++gets == 1
    if (!first && during == 'get') await wait()
    return {
      size: 5,
      etag: '5',
      body: new ReadableStream<Uint8Array>({
        start: (c) => {
          if (first) c.enqueue(encode('sa'))
        },
        pull: (c) => {
          if (first) c.error(internal)
        },
        cancel: (why) => {
          cancelled.push(why)
        },
      }, { highWaterMark: 0 }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    }
  }
  let objects = bucketObjects(bucket, during == 'retry' ? wait : immediate)
  let object = (await objects.open('abc'))!
  return {
    body: (await object.read()).getReader(),
    reached: reached.promise,
    resume: resume.resolve,
    gets: () => gets,
    cancelled,
  }
}

for (let during of ['retry', 'get'] as const) {
  let fixture = await cancelling(during)
  test(`cancelling a bucket stream during ${during} stops resumed reads`, async () => {
    assertEquals(decode((await fixture.body.read()).value!), 'sa')
    await fixture.reached
    await fixture.body.cancel('client left')
    fixture.resume()
    await tick()
    assertEquals(fixture.gets(), during == 'retry' ? 1 : 2)
    assertEquals(fixture.cancelled, during == 'retry' ? [] : ['client left'])
  })
}

test('fixed bytes are read once for every reader of them, and what is not there is asked again', async () => {
  let store = bucketObjects(fake())
  await store.put('sha/a', encode('a'))
  let reads: string[] = [], read = store.read
  store.read = (key) => (reads.push(key), read(key))
  let once = readOnce(store, (key) => key.startsWith('sha/'))
  await Promise.all([once.read('sha/a'), once.get('sha/a')])
  let opened = await once.open('sha/a')
  assertEquals(await new Response(await opened!.read()).text(), 'a')
  await once.put('sha/b', encode('b'))
  assertEquals(decode((await once.read('sha/b'))!), 'b')
  assertEquals(await once.read('sha/c'), null)
  await store.put('sha/c', encode('c'))
  assertEquals(decode((await once.read('sha/c'))!), 'c')
  await Promise.all([once.read('page'), once.read('page')])
  assertEquals(reads, ['sha/a', 'sha/c', 'sha/c', 'page', 'page'])
})

test('past its room, fixed bytes are read from the store each time', async () => {
  let store = bucketObjects(fake())
  await store.put('sha/a', encode('aa'))
  let reads = 0, read = store.read
  store.read = (key) => (reads++, read(key))
  let once = readOnce(store, () => true, { room: 1 })
  await once.read('sha/a')
  await once.read('sha/a')
  assertEquals(reads, 2)
})
