import { equal, ok, test, throws } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { type Payload, restore, type Root, type SourceEntry } from './mod.ts'
import {
  type Night,
  type Nightly,
  type Receipt,
  step,
  STEP_MS,
  TRIES,
} from './nightly.ts'

let identity = await generateIdentity()
let recipient = await identityToRecipient(identity)
let DAY = 86_400_000, START = Date.parse('2026-03-01T01:00:00Z')

let file = (name: string, value = name): SourceEntry => ({
  name,
  revision: value,
  open: () => new Blob([value]).stream(),
})

// A host over memory. `pages` is one source's entries by page; `slow` passes a
// step's time on each page, so every step takes one.
let world = (pages: SourceEntry[][], slow = false) => {
  let now = START, tag = 0
  let state: string | undefined
  let objects = new Map<string, Uint8Array>()
  let cache = new Map<string, Payload>()
  let roots: Root[] = [], told: Receipt[] = [], opened: number[] = []
  let w = {
    pages,
    roots,
    told,
    opened,
    objects,
    get now() {
      return now
    },
    pass: (ms: number) => now += ms,
    night: () => state && JSON.parse(state) as Night,
    host: {
      id: 'fleet',
      compatibility: 'v1',
      sources: [{
        id: 'files',
        compatibility: 'v1',
        page: (cursor) => {
          let at = Number(cursor ?? 0)
          opened.push(at)
          if (slow) now += STEP_MS
          return Promise.resolve({
            entries: w.pages[at],
            next: at + 1 < w.pages.length ? String(at + 1) : undefined,
          })
        },
      }],
      destination: {
        put: (_name, body) => {
          let version = crypto.randomUUID()
          objects.set(version, body)
          return Promise.resolve(version)
        },
      },
      anchor: () => ({
        record: (root) => {
          roots.push(root)
          return Promise.resolve()
        },
      }),
      recipients: () => Promise.resolve([recipient]),
      cut: () => Promise.resolve({ ledger: 'fleet', through: 0, at: now }),
      saved: {
        read: () =>
          Promise.resolve(
            state ? { value: JSON.parse(state), tag: String(tag) } : undefined,
          ),
        write: (value, was) => {
          if ((was ?? '0') != String(tag)) return Promise.resolve(undefined)
          state = JSON.stringify(value)
          return Promise.resolve(String(++tag))
        },
      },
      work: () => ({
        get: () => Promise.resolve(undefined),
        put: () => Promise.resolve(),
      }),
      reuse: {
        get: (key) => Promise.resolve(cache.get(key)),
        put: (key, payload) => {
          cache.set(key, payload)
          return Promise.resolve()
        },
      },
      tell: (receipt) => {
        told.push(receipt)
        return Promise.resolve()
      },
      clock: { now: () => now },
    } as Nightly,
  }
  return w
}
type World = ReturnType<typeof world>

let through = async (w: World) => {
  let at = await step(w.host)
  while (at.more) at = await step(w.host)
  return at
}
let opening = async (w: World, root = w.roots.at(-1)!) => {
  let read = {
    get: (_: string, version: string) =>
      Promise.resolve(w.objects.get(version)!),
  }
  let restored = await restore(
    root,
    { source: 'fleet' },
    read,
    { read: () => Promise.resolve(root) },
    identity,
    {
      destination: read,
      witness: {
        through: () => Promise.resolve(0),
        get: () => Promise.resolve(undefined),
      },
    } as Parameters<typeof restore>[5],
    w.host.clock!.now!,
  )
  let got: Record<string, string> = {}
  for await (let entry of restored.entries) {
    got[entry.name] = await new Response(entry.body).text()
  }
  return { inventory: restored.inventory, got }
}

test('a night made a step at a time restores whole', async () => {
  let w = world([[file('a'), file('b')], [], [file('c')]], true)
  equal((await step(w.host)).more, true)
  equal(w.roots.length, 0)
  equal((await through(w)).status, 'complete')
  equal((await opening(w)).got, { a: 'a', b: 'b', c: 'c' })
  equal(w.opened, [0, 1, 2])
  equal(w.told.map(({ night, status }) => [night, status]), [
    ['2026-03-01', 'complete'],
  ])
})

test('a night is made once, and only today is ever begun', async () => {
  let w = world([[file('a')]])
  await through(w)
  equal((await step(w.host)).more, false)
  equal(w.roots.length, 1)
  w.pass(9 * DAY)
  await through(w)
  equal(w.told.map((r) => r.night), ['2026-03-01', '2026-03-10'])
})

test('a run cut off before the root goes on from its last page', async () => {
  let w = world([[file('a')], [file('b')]])
  let { put } = w.host.destination
  let page = w.host.sources[0].page
  w.host.sources[0].page = (cursor, work) =>
    cursor ? Promise.reject(new Error('cut')) : page(cursor, work)
  await throws(() => step(w.host), 'cut')
  w.host.sources[0].page = page
  let sent = 0
  w.host.destination.put = (...args) => {
    sent++
    return put(...args)
  }
  await through(w)
  equal(w.opened, [0, 1])
  // `b`, its inventory page, the branch over both pages, and the root.
  equal(sent, 4)
  equal((await opening(w)).got, { a: 'a', b: 'b' })
})

test('a run cut off after the root anchors that same root', async () => {
  let w = world([[file('a')]])
  let { anchor } = w.host
  w.host.anchor = () => ({ record: () => Promise.reject(new Error('cut')) })
  await throws(() => step(w.host), 'cut')
  let root = w.night() && (w.night() as Night).root
  ok(root)
  let anchored: string[] = []
  w.host.anchor = (night) => {
    anchored.push(night)
    return anchor(night)
  }
  w.pass(86_400_000)
  await step(w.host)
  equal(anchored, ['2026-03-01'])
  equal(w.roots, [root])
})

test('a receipt that was not heard is sent again', async () => {
  let w = world([[file('a')]])
  let { tell } = w.host
  w.host.tell = () => Promise.reject(new Error('deaf'))
  await throws(() => step(w.host), 'deaf')
  w.host.tell = tell
  await through(w)
  equal(w.told.length, 1)
  equal(w.roots.length, 1)
})

test('one entry that cannot be copied leaves the rest restorable', async () => {
  let w = world([[file('a'), {
    name: 'full',
    open: () => Promise.reject(new Error('no room')),
    unavailable: () => 'too full',
  }], [file('b')]])
  equal((await through(w)).status, 'incomplete')
  let { inventory, got } = await opening(w)
  equal(inventory.missing, 1)
  equal(got, {
    a: 'a',
    b: 'b',
    'backup/missing': JSON.stringify([{ name: 'full', reason: 'too full' }]),
  })
  equal([w.told[0].status, w.told[0].missing], ['incomplete', 1])
})

test('a night that keeps failing is told at once and still finishes', async () => {
  let w = world([[{
    ...file('a'),
    open: () => Promise.reject(new Error('down')),
  }]])
  for (let i = 0; i <= TRIES; i++) await throws(() => step(w.host), 'down')
  equal(w.told.map((r) => r.status), ['failed'])
  w.pages[0] = [file('a')]
  await through(w)
  equal(w.told.map((r) => r.status), ['failed', 'complete'])
})

test('a night more than a day past its cut fails, and today begins', async () => {
  let w = world([[file('a')], [file('b')]], true)
  await step(w.host)
  w.pass(DAY + 1)
  let late = await step(w.host)
  equal([late.night, late.status, late.more], ['2026-03-01', 'failed', true])
  equal(w.roots.length, 0)
  equal((await through(w)).night, '2026-03-02')
})

test('two runs at once cannot both move a night on', async () => {
  let w = world([[file('a')]])
  let runs = await Promise.allSettled([step(w.host), step(w.host)])
  equal(runs.filter((r) => r.status == 'fulfilled').length, 1)
  equal(w.roots.length, 1)
})

test('parts are reused until their 13th day, then copied from the source now', async () => {
  let w = world([[file('kept'), file('gone')]])
  let reads = 0
  let kept = { ...file('kept'), open: () => (reads++, file('kept').open()) }
  w.pages[0] = [kept, file('gone')]
  await through(w)
  w.pages[0] = [kept]
  w.pass(12 * DAY)
  await through(w)
  equal(reads, 1)
  w.pass(2 * DAY)
  await through(w)
  equal(reads, 2)
  equal((await opening(w)).got, { kept: 'kept' })
})

test('a night expires after 12 days even when every part was newly written', async () => {
  let w = world([[file('a')]])
  await through(w)
  equal(w.told.at(-1)?.expiresAt, new Date(START + 12 * DAY).toISOString())
  w.pass(12 * DAY)
  await throws(() => opening(w), 'expired')
})
