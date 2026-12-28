import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { FakeTime } from '@std/testing/time'
import { doorOf, resending } from '@yaks/durable-object/door'
import { eidFilter, FORM, mayHold } from '@yaks/reach/filter'
import { type Bundle, mint, sha256 } from '@yaks/graph'
import { aliasEid } from '@yaks/alias'
import { toBase64 } from '@yaks/fp'
import { holding, type Published, tell } from './eid-filter.ts'
import { keeper, type Kept, REMAKE } from './eid-keeper.ts'
import {
  FILL,
  filterBackfill,
  filterKey,
  filterReply,
  INLINE,
  inlineBytes,
} from './directory-eid-filter.ts'
import { memoryBucket } from '@yaks/blob/memory'

// A store whose spine is `eids`, telling a directory that keeps `told`.
let store = (kept: Kept | null = null) => {
  let eids = ['a'], told: (Published | null)[] = [], reported: unknown[] = []
  let refusals = 0
  let bytes = new Map<string, Uint8Array>()
  // What runs while the bytes are kept, as a write landing then would.
  let during = () => {}, packs = true
  // A tell still under way until it is let go (`hangTell`).
  let tellGate: Promise<boolean> | null = null
  // Calls the directory takes though the store hears them fail (`lose`).
  let losses = 0
  // A put still under way until it is let go (`hold`).
  let gate: Promise<void> | null = null
  let now = 0
  let due: ReturnType<Parameters<typeof keeper>[0]['pending']> = null
  let alarm: number | null = null
  let make = () =>
    keeper({
      added: () => eids.length,
      eids: () => eids,
      kept: () => kept,
      keep: (next) => void (kept = next),
      put: (key, b) =>
        refusals-- > 0
          ? Promise.reject(new Error('put: internal error (10001)'))
          : (bytes.set(key, b), during(), gate ?? Promise.resolve()),
      drop: (key) => (bytes.delete(key), Promise.resolve()),
      tell: async (f) => {
        await tellGate
        told.push(f)
        if (losses-- > 0) throw new Error('Network connection lost.')
        return packs
      },
      // An answer waits a turn of the event loop for a call under way.
      wait: (heard) =>
        Promise.race([
          heard,
          new Promise<null>((r) => setTimeout(() => r(null), 0)),
        ]),
      now: () => now,
      pending: () => due,
      plan: (work) => void (due = work),
      arm: (at) => (alarm = at, Promise.resolve()),
      sleep: () => Promise.resolve(),
      behind: (work) => void work(),
      report: (error) => void reported.push(error),
    })
  let named = () => bytes.get(`eids/${told.at(-1)?.filter}`)
  return {
    k: make(),
    restart: make,
    alarm: () => alarm,
    time: (at: number) => void (now = at),
    told,
    bytes,
    packs: (able: boolean) => void (packs = able),
    gain: (eid: string) => void eids.push(eid),
    during: (f: () => void) => void (during = f),
    holds: (eid: string) => !!named() && mayHold(named()!, eid),
    reported,
    refuse: (n: number) => void (refusals = n),
    lose: (n: number) => void (losses = n),
    hangTell: () => {
      let open = (_: boolean) => {}
      tellGate = new Promise<boolean>((r) => open = r)
      return () => (tellGate = null, open(true))
    },
    hold: () => {
      let open = () => {}
      gate = new Promise((r) => open = r)
      return () => (gate = null, open())
    },
  }
}

// Making the bytes and keeping them in the bucket can take seconds, and every
// answer waits for `moved`: a slow put holds no answer (bug 9e9b3e3e).
test('a slow put of the filter holds no answer', async () => {
  let s = store()
  await s.k.after(true)
  let open = s.hold()
  let working = s.k.work()
  let held = new Promise((r) => setTimeout(() => r('held'), 0))
  assertEquals(await Promise.race([s.k.moved(), held]), false)
  open()
  assertEquals(await working, null)
  assertEquals([s.holds('a'), await s.k.moved()], [true, true])
})

// Two makes prepare at once now that the put runs outside the turn: the one
// made from fewer eids, told last, leaves the newer record as it was.
test('an older make told last keeps the newer record', async () => {
  let s = store()
  let open = s.hold()
  let older = s.k.made()
  s.gain('b')
  open()
  assertEquals(await s.k.made(), true)
  assertEquals(await older, false)
  assertEquals([s.holds('b'), await s.k.moved()], [true, true])
})

test('a replaced filter leaves the bucket once the next one is told', async () => {
  let s = store()
  await s.k.made()
  s.gain('b')
  // One the directory has not taken leaves the last where it is.
  s.packs(false)
  await s.k.made()
  assertEquals(s.bytes.size, 2)
  let t = store()
  await t.k.made()
  t.gain('b')
  await t.k.made()
  assertEquals([t.holds('b'), t.bytes.size], [true, 1])
  // A write withdraws the filter, and another lands while the next is kept.
  t.gain('c')
  await t.k.moved()
  t.during(() => t.gain('d'))
  await t.k.made()
  t.during(() => {})
  await t.k.made()
  assertEquals([t.holds('d'), t.bytes.size], [true, 1])
})

// A bucket that refuses the filter's bytes is asked again a while later, and
// only a refusal that outlasts that is told.
test('a filter the bucket would not keep is made again, and told only if it stays refused', async () => {
  let s = store()
  s.refuse(2)
  await s.k.after(true)
  for (let at of [0, REMAKE, 2 * REMAKE]) {
    s.time(at)
    await s.k.work()
  }
  assertEquals([s.holds('a'), s.reported.length], [true, 0])
  let t = store()
  t.refuse(3)
  await t.k.after(true)
  for (let at of [0, REMAKE, 2 * REMAKE]) {
    t.time(at)
    await t.k.work()
  }
  assertEquals([t.holds('a'), t.reported.length], [false, 1])
})

// The directory names a filter only while it holds every eid on the spine:
// a gained eid takes the filter back before the write's answer, and the
// filter made again names it.
test('a store tells a filter only while it holds every eid it has', async () => {
  let s = store()
  assertEquals(await s.k.moved(), false)
  assertEquals(await s.k.made(), true)
  assertEquals([s.holds('a'), s.holds('b')], [true, false])
  assertEquals(await s.k.moved(), true)
  s.gain('b')
  assertEquals(await s.k.moved(), false)
  assertEquals(s.told.at(-1), null)
  assertEquals(await s.k.made(), true)
  assertEquals(s.holds('b'), true)
  // An eid gained while the bytes are kept leaves them short: none is told.
  s.during(() => s.gain('c'))
  s.gain('d')
  assertEquals(await s.k.made(), false)
  assertEquals(s.told.length, 3)
  s.during(() => {})
  assertEquals(await s.k.made(), true)
  assertEquals([s.holds('c'), s.holds('d')], [true, true])
})

test('a write that withdraws a filter leaves its rebuild owed after a restart', async () => {
  let s = store()
  await s.k.after(true)
  assertEquals(s.alarm(), 0)
  assertEquals(await s.k.work(), null)
  assertEquals(s.holds('a'), true)

  s.time(1)
  s.gain('b')
  // A socket writes during the cooldown. No later request arrives.
  await s.k.after(true, false)
  assertEquals(s.told.at(-1), null)
  assertEquals(s.alarm(), REMAKE)

  let restarted = s.restart()
  assertEquals(await restarted.work(), REMAKE)
  assertEquals(s.holds('b'), false)
  s.time(REMAKE)
  assertEquals(await restarted.work(), null)
  assertEquals([s.holds('a'), s.holds('b'), s.holds('missing')], [
    true,
    true,
    false,
  ])
})

// A filter made the way filters were made before still holds every eid, so
// the directory keeps naming it until the store has made it again.
test('a store makes a filter of an older form again', async () => {
  let s = store({ filter: 'f'.repeat(64), at: 1, told: true })
  assertEquals(await s.k.moved(), false)
  assertEquals(s.told, [])
  assertEquals(await s.k.made(), true)
  assertEquals([s.told.length, s.holds('a')], [1, true])
  assertEquals(await s.k.moved(), true)
})

// A reach asks a store whose filter it cannot read, or that names none.
test('a filter the reach cannot read is no filter', async () => {
  let bytes = eidFilter(['a']), key = sha256(bytes)
  let bytesOf = (f: string) => Promise.resolve(f == key ? bytes : null)
  let held = async (filter?: string) =>
    (await holding(bytesOf, filter ? { filter } : undefined))?.('a')
  assertEquals(await held(key), true)
  assertEquals(await held(), undefined)
  assertEquals(await held('0'.repeat(64)), undefined)
  assertEquals(
    await holding(() => Promise.resolve(bytes), {
      filter: '1'.repeat(64),
    }),
    undefined,
  )
})

test('small filters are republished inline for cold readers', async () => {
  let id = mint(), alias = aliasEid(id)
  let filter = sha256(eidFilter(['a', alias]))
  let s = store({ filter, at: 2, told: true, form: FORM })
  s.gain(alias)
  assertEquals(await s.k.moved(), false)
  assertEquals(await s.k.made(), true)
  assertEquals(s.bytes.size, 0)
  let bytesOf = () => {
    throw new Error('a small filter should not use the bucket')
  }
  assertEquals((await holding(bytesOf, s.told[0]!))?.(id), true)
})

test('invalid inline bytes fall back to the published digest', async () => {
  let id = mint(), bytes = eidFilter([id]), filter = sha256(bytes)
  let keys: string[] = []
  let bytesOf = (key: string) => {
    keys.push(key)
    return Promise.resolve(bytes)
  }
  let named = { filter, inline: toBase64(eidFilter([])) }
  assertEquals(await holding(undefined, named), undefined)
  assertEquals((await holding(bytesOf, named))?.(id), true)
  assertEquals(keys, [filter])
})

test('large filters are published by digest alone', async () => {
  let s = store()
  for (let i = 0; i < 25_000; i++) s.gain(`eid-${i}`)
  assertEquals(await s.k.made(), true)
  assertEquals(s.told[0]?.inline, '')
  assertEquals(s.holds('eid-24999'), true)
})

test('an older directory does not end inline filter publication', async () => {
  let s = store()
  s.packs(false)
  assertEquals(await s.k.made(), false)
  assertEquals(await s.k.moved(), false)
  assertEquals(s.holds('a'), true)
  s.packs(true)
  assertEquals(await s.k.made(), true)
  assertEquals(await s.k.moved(), true)
  assertEquals(s.told.length, 2)
  assertEquals(s.bytes.size, 1)
})

test('legacy filter rows backfill once per digest and guard against withdrawal', async () => {
  let { bucket, gets } = memoryBucket()
  let id = mint(), alias = aliasEid(id)
  let bytes = eidFilter([alias]), filter = sha256(bytes)
  let app = mint(), copy = mint(), wrong = mint(), checked = mint()
  let invalid = sha256(eidFilter([wrong]))
  await bucket.put(filterKey(filter), bytes)
  await bucket.put(filterKey(invalid), bytes)
  let patches: Bundle[] = []
  await filterBackfill(
    [
      { entity: { eid: app }, eids: { filter } },
      { entity: { eid: copy }, eids: { filter } },
      { entity: { eid: wrong }, eids: { filter: invalid } },
      { entity: { eid: checked }, eids: { filter, inline: '' } },
    ],
    bucket,
    (patch) => Promise.resolve(void patches.push(patch)),
  )
  assertEquals(gets.map(({ key }) => key), [
    filterKey(filter),
    filterKey(invalid),
  ])
  assertEquals(
    patches,
    [app, copy].map((eid) => ({
      entity: { eid },
      eids: { inline: toBase64(bytes) },
      $was: { eids: { filter: sha256(filter), inline: null } },
    })),
  )
  assertEquals(
    (await holding(undefined, { filter, inline: toBase64(bytes) }))?.(id),
    true,
  )
})

test('filters larger than the old inline limit fit, without an unbounded reply', () => {
  let bytes = new Uint8Array(INLINE)
  bytes[0] = 0x8f
  let value = { filter: sha256(bytes), inline: toBase64(bytes) }
  assertEquals(inlineBytes(value.filter, value.inline), bytes)
  let rows = Array.from(
    { length: 32 },
    () => ({ entity: { eid: mint() }, eids: value }),
  )
  let reply = filterReply(rows, true)
  assertEquals(Object.keys(reply), rows.map((r) => r.entity.eid))
  assertEquals(reply[rows[0].entity.eid], value)
  assertEquals(reply[rows[31].entity.eid], { filter: value.filter })
  assertEquals(filterReply(rows, false)[rows[0].entity.eid], value.filter)
})

test('a bounded batch can pass missing objects and records oversized filters', async () => {
  let { bucket, gets } = memoryBucket()
  let bytes = new Uint8Array(INLINE + 1)
  let filter = sha256(bytes), app = mint()
  await bucket.put(filterKey(filter), bytes)
  let rows: Bundle[] = Array.from({ length: FILL }, () => {
    let eid = mint()
    return { entity: { eid }, eids: { filter: sha256(eid) } }
  })
  rows.push({ entity: { eid: app }, eids: { filter } })
  let patches: Bundle[] = []
  let write = (patch: Bundle) => Promise.resolve(void patches.push(patch))
  await filterBackfill(rows, bucket, write)
  assertEquals(gets.length, FILL)
  assertEquals(patches, [])
  await filterBackfill(rows, bucket, write, FILL)
  assertEquals(gets[FILL].key, filterKey(filter))
  assertEquals(patches.map((p) => p.eids), [{ inline: '' }])
})

// A read's answer is not held on the directory: a filter it has outgrown, that
// the directory has not heard, is caught up behind the answer.
test('a read is answered while the directory has not heard a filter it outgrew', async () => {
  let s = store()
  s.packs(false)
  assertEquals(await s.k.made(), false)
  s.gain('b')
  let release = s.hangTell()
  let held = new Promise((r) => setTimeout(() => r('held'), 0))
  assertEquals(
    await Promise.race([s.k.after(false).then(() => 'answered'), held]),
    'answered',
  )
  release()
})

// A directory still starting took a filter after the answer had stopped
// waiting, and the store called it lost and said it again (bug 67ebe7f3).
test('a directory slow to hear a write holds no answer and is told once', async () => {
  let s = store()
  await s.k.made()
  s.gain('b')
  let release = s.hangTell()
  await s.k.after(true)
  // The rebuild is owed before the answer goes, and outlives the instance.
  assertEquals([s.told.length, s.alarm()], [1, REMAKE])
  release()
  assertEquals(await s.k.moved(), false)
  assertEquals([s.told.length, s.told.at(-1)], [2, null])
  assertEquals(s.reported, [])
  s.time(REMAKE)
  assertEquals(await s.k.work(), null)
  assertEquals(s.holds('b'), true)
})

test('a write while a filter is slowly told takes it back after', async () => {
  let s = store()
  let release = s.hangTell()
  let making = s.k.made()
  await new Promise((r) => setTimeout(r, 0))
  s.gain('b')
  await s.k.after(true)
  release()
  await making
  assertEquals(await s.k.moved(), false)
  assertEquals([s.told.length, s.told.at(-1)], [2, null])
})

test('a filter the directory took though the call failed is taken back by the next write', async () => {
  let s = store()
  s.lose(1)
  await s.k.made().catch(() => {})
  assertEquals(s.holds('a'), true)
  s.gain('b')
  await s.k.after(true)
  assertEquals(s.told.at(-1), null)
})

test('a call the directory refused is reported and said again', async () => {
  let s = store()
  await s.k.made()
  s.gain('b')
  s.lose(1)
  await s.k.after(true)
  await s.k.moved()
  assertEquals([s.told.length, s.reported.length], [3, 1])
})

// The store gave a call up at 10 s while its door was still sending it, so a
// newer filter could be said first and the older land last (bug 67ebe7f3).
test('a filter said while the directory restarts lands before the next one', async () => {
  using time = new FakeTime()
  let landed: unknown[] = [], back = 30_000
  let start = Date.now()
  let door = resending(
    doorOf(async (req) => {
      if (Date.now() - start < back) {
        await new Promise((r) => setTimeout(r, 15_000))
        throw new Error('Network connection lost.')
      }
      landed.push((await req.json()).filter)
      return new Response(null, { status: 204 })
    }),
    { wait: () => Promise.resolve() },
  )
  let last: Promise<unknown> = Promise.resolve()
  let say = (filter: Published | null) =>
    last = last.catch(() => {}).then(() => tell(door, 'a', 'demo/app', filter))
  let first = say({ filter: 'older' }).then(() => 'taken', () => 'given up')
  let second = say(null)
  await time.tickAsync(12_000)
  assertEquals(landed, [])
  await time.tickAsync(30_000)
  assertEquals(await first, 'taken')
  await second
  assertEquals(landed, ['older', null])
})
