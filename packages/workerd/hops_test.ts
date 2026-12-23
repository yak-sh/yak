// The ambient tally (hops.ts): a hop counts on the tally that is running, the
// header rolls the bucket's verbs into one number, and a nested tally is its
// own. A read is made once a request, until the request writes to the store it
// read, and never outlives the request.
import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import {
  apart,
  counted,
  counts,
  elapsed,
  forget,
  heard,
  HELD,
  holding,
  hop,
  outside,
  recall,
  routed,
  spansOf,
  type Tally,
  tallying,
  traced,
  valuesOnly,
  WAITS,
  writing,
} from './hops.ts'

test('a hop counts on the tally that is running, and nowhere else', () => {
  let tally: Tally = new Map()
  // Outside every `tallying`, a hop is a no-op — a seam called by a script,
  // a boot, or a test is not a request and has nobody to report to.
  hop('hops')
  assertEquals(tally.size, 0)
  tallying(tally, () => {
    hop('hops')
    hop('hops')
    hop('r2.get')
    hop('r2.put', 3)
  })
  // The header's two numbers: store hops as they were named, and every `r2.*`
  // verb summed, since what a caller spent is how many times the bucket was
  // asked and not which verb asked it.
  assertEquals(counts(tally), { hops: 2, r2: 4 })
  hop('hops')
  assertEquals(counts(tally).hops, 2)
})

test('a nested tally is the inner one, and the outer resumes', () => {
  let outer: Tally = new Map()
  let inner: Tally = new Map()
  tallying(outer, () => {
    hop('hops')
    tallying(inner, () => hop('hops'))
    hop('hops')
  })
  assertEquals([counts(outer).hops, counts(inner).hops], [2, 1])
})

// Work a request leaves running past its answer is no hop of the answer's,
// across every await it makes.
test('work apart counts on no tally, after an await as before it', async () => {
  let tally: Tally = new Map()
  await tallying(tally, async () => {
    await apart(async () => {
      hop('hops')
      await Promise.resolve()
      await new Promise((go) => setTimeout(go, 0))
      hop('hops')
    })
    hop('hops')
  })
  assertEquals(counts(tally).hops, 1)
})

// A store read that answers how many times it has been asked.
let asking = () => {
  let asked = 0
  return () => recall('ada/notes', '/vocab', () => Promise.resolve(++asked))
}
let wrote = (store: string) => writing(store, () => Promise.resolve())

test('a request reads once, until it writes to what it read', async () => {
  let read = asking()
  await tallying(new Map(), async () => {
    assertEquals([await read(), await read()], [1, 1])
    await wrote('ada/other')
    assertEquals(await read(), 1)
    await wrote('ada/notes')
    assertEquals([await read(), await read()], [2, 2])
  })
  // Another request asks for itself, and outside every request it is a read.
  await tallying(new Map(), async () => assertEquals(await read(), 3))
  assertEquals([await read(), await read()], [4, 5])
})

test('a value-only write invalidates cached reads without invalidating routes', async () => {
  let store = 'ada/notes'
  let read = asking()
  await tallying(new Map(), async () => {
    assertEquals(await read(), 1)
    let done = () => {}
    let write = valuesOnly(
      store,
      () => writing(store, () => new Promise<void>((r) => done = r)),
    )
    assertEquals(routed(store), 0)
    assertEquals(await read(), 2)
    // A routing write alongside the reservation still moves the route.
    await wrote(store)
    assertEquals(routed(store), 2)
    done()
    await write
    assertEquals(routed(store), 2)
    assertEquals(await read(), 3)
    forget(store)
    assertEquals(routed(store), 3)
  })
})

test('each run of a counted handler reads once, on a count of its own', async () => {
  let read = asking()
  let begun: Tally[] = []
  let { run } = counted(
    { run: async () => [await read(), await read()] },
    (tally) => begun.push(tally),
  )
  assertEquals([await run(), await run()], [[1, 1], [2, 2]])
  assertEquals(begun.length, 2)
})

test('a request that forgets a store reads it again, and only that store', async () => {
  let read = asking()
  await tallying(new Map(), async () => {
    assertEquals(await read(), 1)
    forget('ada/other')
    assertEquals(await read(), 1)
    forget('ada/notes')
    assertEquals([await read(), await read()], [2, 2])
  })
})

test('a read made while a write is in flight is not the answer after it', async () => {
  let read = asking()
  let done = () => {}
  await tallying(new Map(), async () => {
    let write = writing('ada/notes', () => new Promise<void>((r) => done = r))
    assertEquals(await read(), 1)
    done()
    await write
    assertEquals(await read(), 2)
  })
})

test('a fresh asking takes only a fresh answer, which answers every asking after it', async () => {
  let asked = 0
  let read = (fresh = false) =>
    recall('ada/notes', '/vocab', () => Promise.resolve(++asked), fresh)
  await tallying(new Map(), async () => {
    assertEquals([await read(), await read(true), await read()], [1, 2, 2])
    assertEquals(await read(true), 2)
  })
})

test('what a request holds is what it read, until it writes there', async () => {
  let read = asking()
  let held = () => holding<number>('ada/notes', '/vocab')
  assertEquals(held(), undefined)
  await tallying(new Map(), async () => {
    assertEquals(held(), undefined)
    await read()
    assertEquals(await held(), 1)
    assertEquals(holding('ada/notes', '/vocab', true), undefined)
    await wrote('ada/notes')
    assertEquals(held(), undefined)
  })
})

test('a request remembers nothing once it has finished', async () => {
  let read = asking()
  let later: Promise<number[]> | undefined
  await tallying(new Map(), async () => {
    await read()
    later = new Promise((done) =>
      setTimeout(async () => done([await read(), await read()]))
    )
  })
  assertEquals(await later, [2, 3])
})

test('a read that failed is asked again', async () => {
  let asked = 0
  let read = () =>
    recall(
      'ada/notes',
      '/vocab',
      () =>
        ++asked == 1
          ? Promise.reject(new Error('gone'))
          : Promise.resolve(asked),
    )
  await tallying(new Map(), async () => {
    await assertRejects(read, Error, 'gone')
    assertEquals(await read(), 2)
  })
})

test('a failed caller decode cannot evict a newer read', async () => {
  let reject = (_error: Error) => {}
  let count = 0
  let read = (
    fresh = false,
    decode: (value: number) => number | Promise<number> = (value) => value,
  ) =>
    recall('ada/notes', '/vocab', () => Promise.resolve(++count), fresh, decode)
  await tallying(new Map(), async () => {
    let first = read(
      false,
      () => new Promise<number>((_resolve, no) => reject = no),
    )
    let failed = assertRejects(() => first, Error, 'bad body')
    assertEquals(await read(true), 2)
    reject(new Error('bad body'))
    await failed
    assertEquals(await read(), 2)
    assertEquals(count, 2)
  })
})

test('a traced request keeps each wait it made, what it asked and when', async () => {
  let plain: Tally = new Map(), seen: Tally = new Map()
  traced(seen)
  let wait = () => elapsed('directory_wait', () => Promise.resolve(), '/query')
  await tallying(plain, wait)
  await tallying(seen, async () => {
    await wait()
    await elapsed('vault_wait', () => Promise.resolve())
  })
  assertEquals(spansOf(plain), [])
  assertEquals(
    spansOf(seen).map(([name, , , what]) => [name, what]),
    [['directory_wait', '/query'], ['vault_wait', undefined]],
  )
  assertEquals(spansOf(seen).every(([, at, ms]) => at >= 0 && ms >= 0), true)
})

test('a trip traces the wait its store did not hold, begun with the trip', async () => {
  let tally: Tally = new Map(), from = Date.now() - 1000
  traced(tally)
  await tallying(tally, () => {
    heard(
      new Headers({
        [WAITS]: 'serve_wait=4,lower_wait=200',
        [HELD]: '300,0',
      }),
      from,
      'yak/platform /query',
    )
    return Promise.resolve()
  })
  let reach = tally.get('reach_wait')!
  assertEquals(reach >= 700 && reach <= Date.now() - from - 300, true)
  assertEquals(tally.get('serve_wait'), 4)
  let spans = spansOf(tally)
  assertEquals(
    spans.map(([name, , ms, what]) => [name, ms, what]),
    [
      ['lower_wait', 200, 'yak/platform /query'],
      ['reach_wait', reach, 'yak/platform /query'],
      ['reach_confirming_wait', reach, 'yak/platform /query'],
    ],
  )
  assertEquals(spans.every(([, at]) => at <= -900), true)
})

test('a gate the store names is its own, and the rest of the way there is reach', () => {
  assertEquals(outside('20,5000,60', 100), { gate_wait: 60, reach_wait: 20 })
  assertEquals(outside('20,30,60', 100), {
    gate_wait: 60,
    reach_wait: 20,
    reach_confirming_wait: 80,
  })
  assertEquals(outside('20,5000,500', 100), { gate_wait: 80 })
  assertEquals(outside('20,5000', 100), { reach_wait: 80 })
  assertEquals(outside('100,0,0', 100), {})
})
