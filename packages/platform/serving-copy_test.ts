// Serving-copy contracts at the synchronous persistence seam: no directory,
// runtime timers or Durable Object boot is needed to exercise revision races.
import { equal, ok, test } from '@yaks/testing'
import {
  KEPT,
  LEASE,
  PAUSED,
  RETIRED,
  ServingCopy,
  type ServingCopyState,
  ServingCopyUnavailable,
} from '@yaks/durable-object/serving-copy'

function fixture(initial?: ServingCopyState, maxAnswers?: number) {
  let snapshot = initial && JSON.stringify(initial)
  let reads = 0, writes = 0, fail = false, at = 0
  let options = {
    maxAnswers,
    clock: { now: () => at },
    persistence: {
      read: (): ServingCopyState | undefined => {
        reads++
        return snapshot === undefined ? undefined : JSON.parse(snapshot)
      },
      write: (state: ServingCopyState) => {
        if (fail) throw new Error('disk unavailable')
        writes++
        snapshot = JSON.stringify(state)
      },
    },
  }
  return {
    copy: new ServingCopy(options),
    restart: () => new ServingCopy(options),
    stats: () => ({ reads, writes }),
    state: (): ServingCopyState | undefined =>
      snapshot === undefined ? undefined : JSON.parse(snapshot),
    fail: (value: boolean) => fail = value,
    pass: (ms: number) => at += ms,
  }
}

function unavailable(copy: ServingCopy, key: string) {
  try {
    copy.get(key)
  } catch (error) {
    if (!(error instanceof ServingCopyUnavailable)) throw error
    equal(error.status, 503)
    return
  }
  throw new Error('Expected serving copy to be unavailable')
}

function diskFailure(fn: () => unknown) {
  try {
    fn()
  } catch (error) {
    if (!(error instanceof Error)) throw error
    equal(error.message, 'disk unavailable')
    return
  }
  throw new Error('Expected persistence failure')
}

test('serving copy: bootstrap zero accepts bodies, including empty deletion', () => {
  let f = fixture()
  equal(f.copy.revision, 0)
  equal(f.copy.put(0, 'app', 'body'), true)
  equal(f.copy.get('app'), 'body')
  equal(f.copy.put(0, 'app', ''), true)
  equal(f.copy.get('app'), '')
  // Bodies are held in memory: a restart begins empty.
  unavailable(f.restart(), 'app')
})

test('serving copy: warm reads do no persistence work', () => {
  let f = fixture()
  f.copy.put(0, 'app', 'body')
  let before = f.stats()
  for (let n = 0; n < 20; n++) equal(f.copy.get('app'), 'body')
  equal(f.stats(), before)
})

test('serving copy: fills, misses, finishes and settles write nothing', () => {
  let f = fixture()
  unavailable(f.copy, 'cold')
  f.copy.put(0, 'warm', 'body')
  unavailable(f.copy, 'cold')
  let revision = f.copy.begin()
  let before = f.stats()
  f.copy.finish(revision)
  f.copy.put(revision, 'warm', 'body')
  f.copy.settle(f.copy.begin(), revision)
  f.copy.publish(revision, 'warm', 'again')
  equal(f.stats().writes - before.writes, 0)
})

test('serving copy: begin fences late fills and clears all previous answers', () => {
  let f = fixture()
  f.copy.put(0, 'app', 'old')
  let late = f.copy.revision
  let revision = f.copy.begin()
  equal(revision, 1)
  unavailable(f.copy, 'app')
  equal(f.state(), { ceiling: 1 + LEASE })
  equal(f.copy.put(late, 'app', 'late'), false)
  equal(f.copy.put(revision, 'app', 'premature'), false)
  equal(f.copy.finish(revision), true)
  equal(f.copy.put(late, 'app', 'late'), false)
  unavailable(f.copy, 'app')
  equal(f.copy.put(revision, 'app', 'current'), true)
  equal(f.copy.get('app'), 'current')
})

test('serving copy: one saved ceiling grants LEASE fences', () => {
  let f = fixture()
  for (let n = 0; n < LEASE + 1; n++) f.copy.begin()
  equal(f.stats().writes, 1)
  f.copy.begin()
  equal([f.stats().writes, f.state()], [2, { ceiling: 2 + 2 * LEASE }])
})

test('serving copy: overlapping begins only finish the newest revision', () => {
  let f = fixture()
  let first = f.copy.begin(), second = f.copy.begin()
  equal([first, second], [1, 2])
  equal(f.copy.finish(first), null)
  equal(f.copy.finish(second + 1), false)
  equal(f.copy.put(second, 'app', 'blocked'), false)
  unavailable(f.copy, 'app')
  equal(f.copy.finish(second), true)
  f.copy.put(second, 'app', 'newest')
  equal(f.copy.finish(first), null)
  equal(f.copy.put(first, 'app', 'older'), false)
  equal(f.copy.get('app'), 'newest')
})

test('serving copy: a restart stands fenced above every fence it granted', () => {
  let f = fixture()
  let first = f.copy.begin()
  f.copy.finish(first)
  f.copy.put(first, 'app', 'old')
  let second = f.copy.begin()
  let restarted = f.restart()
  ok(restarted.revision > second)
  unavailable(restarted, 'app')
  equal(
    [
      restarted.valid(first),
      restarted.finish(first),
      restarted.finish(second),
      restarted.put(first, 'app', 'old'),
      restarted.publish(first, 'app', 'old'),
    ],
    [false, null, null, false, false],
  )
  unavailable(restarted, 'app')
  // The directory, holding no fence, settles it at what it has committed.
  let mended = f.restart()
  ok(mended.settle(mended.revision, first))
  equal([mended.valid(first), mended.put(first, 'app', 'old')], [true, true])
})

test('serving copy: failed begin stays blocked and requires the caller to abort', () => {
  let f = fixture()
  f.copy.put(0, 'app', 'old')
  f.fail(true)
  diskFailure(() => f.copy.begin())
  equal(f.copy.revision, 1)
  unavailable(f.copy, 'app')
  equal(f.copy.put(0, 'app', 'late'), false)
  f.fail(false)
  equal(f.copy.begin(), 2)
  equal(f.state(), { ceiling: 2 + LEASE })
})

test('serving copy: eviction follows fill order, not reads', () => {
  let f = fixture(undefined, 2)
  f.copy.put(0, 'a', 'A')
  f.copy.put(0, 'b', 'B')
  f.copy.get('a')
  f.copy.put(0, 'c', 'C')
  unavailable(f.copy, 'a')
  equal(f.copy.get('b'), 'B')
  equal(f.copy.get('c'), 'C')
  f.copy.put(0, 'b', 'replacement')
  f.copy.put(0, 'd', 'D')
  unavailable(f.copy, 'c')
  equal([f.copy.get('b'), f.copy.get('d')], ['replacement', 'D'])
})

test('serving copy: default bound evicts the oldest of 1000 answers', () => {
  let { copy } = fixture()
  for (let n = 0; n < 1000; n++) copy.put(0, String(n), 'body')
  copy.put(0, 'new', 'new body')
  unavailable(copy, '0')
  equal(copy.get('1'), 'body')
  equal(copy.get('new'), 'new body')
})

test('serving copy: replacing and clearing bodies return room to the copy', () => {
  let { copy } = fixture()
  let large = 'x'.repeat(64 * 1024 - 1)
  for (let n = 0; n < 8; n++) ok(copy.put(0, String(n), large))
  ok(copy.put(0, '0', ''))
  ok(copy.put(0, '8', large))
  unavailable(copy, '1')
  equal(copy.get('0'), '')
  equal(copy.get('2'), large)

  let at = copy.begin()
  ok(copy.finish(at))
  for (let n = 0; n < 8; n++) ok(copy.put(at, String(n), large))
  equal(copy.get('0').length, large.length)
  ok(copy.settle(at, 0))
  for (let n = 0; n < 8; n++) ok(copy.put(0, String(n), large))
  equal(copy.get('0').length, large.length)
})

test('serving copy: configured bound must remain between one and 1000', () => {
  for (let maxAnswers of [0, -1, 1.5, 1001, NaN, Infinity]) {
    let caught = false
    try {
      fixture(undefined, maxAnswers)
    } catch (error) {
      ok(error instanceof RangeError)
      caught = true
    }
    ok(caught)
  }
})

test('serving copy: equal publication has no persistent warm cost', () => {
  let f = fixture()
  equal(f.copy.publish(0, 'private', 'body'), true)
  let before = f.stats()
  for (let i = 0; i < 100; i++) {
    equal(f.copy.publish(0, 'private', 'body'), true)
    equal(f.copy.valid(0), true)
    equal(f.copy.read('private'), { revision: 0, body: 'body' })
  }
  equal(f.stats(), before)
})

test('serving copy: settle finishes a committed fence, rewinds a rolled-back one, spares a newer one', () => {
  let { copy, restart } = fixture({ ceiling: 4 })
  let n = copy.begin()
  ok(copy.settle(n, n))
  ok(copy.valid(n))
  let m = copy.begin()
  ok(copy.settle(m, n))
  ok(copy.valid(n) && !copy.valid(m))
  let k = copy.begin()
  copy.begin()
  equal(copy.settle(k, n), false)
  equal(copy.valid(n), false)
  equal(restart().valid(k + 1), false)
  let ahead = k + 2
  ok(copy.settle(k + 1, ahead))
  equal(copy.current(k + 1), false)
  equal(copy.current(ahead), true)
  let behind = fixture({ ceiling: 2 })
  ok(behind.copy.settle(2, 3))
  ok(behind.copy.current(3))
  equal(behind.restart().publish(2, 'old', 'body'), false)
})

test('serving copy: a retired copy answers nobody and no fence lowers it', () => {
  let f = fixture()
  let { copy } = f
  copy.put(0, '.app', 'body')
  let at = copy.begin()
  copy.begin(RETIRED - 1)
  let revision = copy.revision
  unavailable(copy, '.app')
  equal(
    [
      copy.finish(revision),
      copy.settle(revision, at),
      copy.publish(revision, '.app', 'body'),
      copy.valid(revision),
    ],
    [false, false, false, false],
  )
  unavailable(copy, '.app')
  // Retired, its ceiling is the last revision: it stays retired.
  let restarted = f.restart()
  equal(
    [restarted.revision, restarted.finish(RETIRED), restarted.valid(RETIRED)],
    [RETIRED, false, false],
  )
})

// A copy at revision 3 holding one answer, fenced at 4.
let paused = () => {
  let f = fixture()
  f.copy.begin(2)
  f.copy.finish(3)
  f.copy.put(3, 'app', 'three')
  equal(f.copy.begin(3), 4)
  return f
}

test('serving copy: a fence standing past PAUSED answers from the revision before it', () => {
  let f = paused()
  f.pass(PAUSED - 1)
  unavailable(f.copy, 'app')
  equal(f.copy.valid(3), false)
  f.pass(1)
  equal(f.copy.read('app'), { revision: 3, body: 'three' })
  equal([f.copy.valid(3), f.copy.valid(4)], [true, false])
  equal(f.copy.current(3), false)
  unavailable(f.copy, 'other')
  // A later fence over a paused one keeps what stood before both.
  equal(f.copy.begin(3), 5)
  equal(f.copy.read('app'), { revision: 3, body: 'three' })
})

test('a strict data fence cannot revive a protected answer after a pause or rollback', () => {
  let f = fixture()
  f.copy.put(0, 'app', 'before')
  let pending = f.copy.begin(0, false)
  f.pass(PAUSED)
  unavailable(f.copy, 'app')
  equal(f.copy.settle(pending, 0), true)
  unavailable(f.copy, 'app')
})

test('serving copy: standing answers end with their fence', () => {
  let finished = paused(), settled = paused(), behind = paused()
  let retired = paused(), restarted = paused()
  finished.copy.finish(4)
  settled.copy.settle(4, 4)
  behind.copy.begin(4)
  retired.copy.begin(RETIRED - 1)
  for (let f of [finished, settled, behind, retired]) {
    f.pass(PAUSED)
    unavailable(f.copy, 'app')
  }
  equal(behind.copy.valid(3), false)
  unavailable(restarted.restart(), 'app')
})

test('serving copy: a write rolled back serves the answers that stood aside', () => {
  let f = paused()
  equal(f.copy.settle(4, 3), true)
  equal(f.copy.read('app'), { revision: 3, body: 'three' })
  let g = paused()
  g.copy.settle(4, 2)
  unavailable(g.copy, 'app')
})

test('serving copy: a key keeps its last answer through fences, for KEPT', () => {
  let f = fixture()
  f.copy.put(0, 'app', 'zero')
  let fence = f.copy.begin()
  unavailable(f.copy, 'app')
  equal(f.copy.kept('app'), { revision: 0, body: 'zero' })
  f.copy.finish(fence)
  f.copy.put(fence, 'app', 'one')
  f.copy.settle(fence, fence + 5)
  equal(f.copy.kept('app'), { revision: fence, body: 'one' })
  equal(f.copy.kept('other'), null)
  f.pass(KEPT + 1)
  equal(f.copy.kept('app'), null)
})

test('serving copy: a write that may withdraw access leaves no earlier answer', () => {
  let f = paused()
  f.pass(PAUSED)
  equal(f.copy.read('app'), { revision: 3, body: 'three' })
  let withdrawn = f.copy.begin(3, 'withheld')
  // A later write that withdraws nothing brings none of them back.
  f.copy.begin(withdrawn)
  f.pass(PAUSED)
  unavailable(f.copy, 'app')
  equal([f.copy.valid(3), f.copy.kept('app')], [false, null])
})

test('serving copy: withheld answers serve again only once their write rolled back', () => {
  let rolled = paused(), committed = paused()
  for (let f of [rolled, committed]) {
    let fence = f.copy.begin(3, 'withheld')
    f.pass(PAUSED)
    unavailable(f.copy, 'app')
    f.copy.settle(fence, f == rolled ? 3 : fence)
  }
  equal(rolled.copy.read('app'), { revision: 3, body: 'three' })
  unavailable(committed.copy, 'app')
})

test('serving copy: a retired or restarted copy keeps nothing', () => {
  let f = fixture()
  f.copy.put(0, 'app', 'zero')
  f.copy.begin(RETIRED - 1)
  equal(f.copy.kept('app'), null)
  equal(f.restart().kept('app'), null)
})
