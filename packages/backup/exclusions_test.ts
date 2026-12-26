import { equal, ok, test, throws } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { backup, type Cut, restore, type Root } from './mod.ts'
import {
  type Exclusion,
  HOLD_MS,
  publishing,
  type Receipt,
  type Witness,
} from './exclusions.ts'

let DAY = 86_400_000
let start = Date.parse('2026-01-01')
let identity = await generateIdentity()
let recipient = await identityToRecipient(identity)

let bucket = () => {
  let objects = new Map<string, { body: Uint8Array; expiresAt: string }>()
  return {
    objects,
    down: false,
    put(name: string, body: Uint8Array, expiresAt: string) {
      if (this.down) return Promise.reject(new Error('destination is down'))
      let version = crypto.randomUUID()
      objects.set(`${name}/${version}`, { body, expiresAt })
      return Promise.resolve(version)
    },
    get(name: string, version: string) {
      let object = objects.get(`${name}/${version}`)
      return object
        ? Promise.resolve(object.body)
        : Promise.reject(new Error('missing exact version'))
    },
  }
}

let witnessing = () => {
  let receipts = new Map<number, Receipt>(), tail = 0
  let witness: Witness = {
    through: () => Promise.resolve(tail),
    get: (_, seq) => Promise.resolve(receipts.get(seq)),
    record: (_, receipt) => {
      if (receipts.get(receipt.seq)?.id == receipt.id) return Promise.resolve()
      if (receipt.seq != tail + 1) return Promise.reject(new Error('gap'))
      receipts.set(tail = receipt.seq, receipt)
      return Promise.resolve()
    },
  }
  return { receipts, witness }
}

let fixture = () => {
  let time = { at: start }
  let clock = {
    now: () => time.at,
    after: () => {
      throw new Error('no test here waits')
    },
  }
  let nights = bucket(), log = bucket(), { receipts, witness } = witnessing()
  let publish = publishing('site', log, witness, [recipient], { clock })
  let pinned: Root | undefined
  let anchor = {
    record: (root: Root) => {
      pinned = root
      return Promise.resolve()
    },
    read: () => Promise.resolve(pinned),
  }
  let night = (cut?: Cut, during?: () => unknown) =>
    backup(
      {
        id: 'site',
        compatibility: 'v1',
        entries: (async function* () {
          yield { name: 'a', open: () => new Blob(['a']).stream() }
          await during?.()
          yield { name: 'b', open: () => new Blob(['b']).stream() }
        })(),
      },
      nights,
      anchor,
      [recipient],
      { clock, cut, expiresAt: new Date(start + 12 * DAY).toISOString() },
    )
  let open = (root: Root, evidence = true) =>
    restore(
      root,
      { source: 'site' },
      nights,
      anchor,
      identity,
      evidence ? { destination: log, witness } : undefined,
      clock.now,
    )
  return { time, log, receipts, witness, publish, night, open, anchor }
}

let gone = (seq: number, id = `app-${seq}`): Exclusion => ({
  seq,
  id: `event-${seq}`,
  at: start,
  addresses: [{ kind: 'app', id }],
})
let cut = (through = 0): Cut => ({ ledger: 'site', through, at: start })

test('an older night leaves out what was erased during and after it', async () => {
  let f = fixture()
  await f.publish(gone(1))
  let root = await f.night(cut(1), () => f.publish(gone(2)))
  await f.publish(gone(3))
  let { exclusions } = await f.open(root)
  equal(exclusions?.through, 3)
  equal(exclusions?.addresses.map((a) => a.id), ['app-2', 'app-3'])
  ok(exclusions?.omits('app', 'app-3'))
  ok(!exclusions?.omits('app', 'app-1'))
  ok(!exclusions?.omits('space', 'app-3'))
})

test('an exclusion refused by an outage is sent later, in order', async () => {
  let f = fixture()
  let root = await f.night(cut())
  f.log.down = true
  await throws(() => f.publish(gone(1)), 'destination is down')
  await throws(() => f.publish(gone(2)), 'earlier backup exclusion is unsent')
  f.log.down = false
  await f.publish(gone(1))
  await f.publish(gone(2))
  equal((await f.open(root)).exclusions?.addresses.length, 2)
})

test('a receipt whose answer was lost is not sent twice', async () => {
  let f = fixture()
  let record = f.witness.record
  f.witness.record = async (ledger, receipt) => {
    await record(ledger, receipt)
    throw new Error('answer lost')
  }
  await throws(() => f.publish(gone(1)), 'answer lost')
  await f.publish(gone(1))
  equal(f.log.objects.size, 1)
  await throws(
    () => f.publish({ ...gone(1), id: 'other' }),
    'another backup exclusion',
  )
})

test('a restore is refused when any evidence is missing', async () => {
  let f = fixture()
  let root = await f.night(cut())
  await f.publish(gone(1))
  await f.publish(gone(2))
  await throws(() => f.open(root, false), 'needs the exclusions')
  let receipt = f.receipts.get(1)!
  f.receipts.delete(1)
  await throws(() => f.open(root), 'exclusion 1 has no receipt')
  f.receipts.set(1, { ...f.receipts.get(2)!, seq: 1 })
  await throws(() => f.open(root), 'does not match its receipt')
  f.receipts.set(1, receipt)
  f.log.objects.delete(`${receipt.root.name}/${receipt.root.version}`)
  await throws(() => f.open(root), 'missing exact version')
  let ahead = fixture()
  let later = await ahead.night(cut(4))
  await throws(() => ahead.open(later), 'behind the cut')
})

test('an exclusion that lands while the log is read is included', async () => {
  let f = fixture()
  let root = await f.night(cut())
  await f.publish(gone(1))
  let get = f.log.get.bind(f.log), landed = false
  f.log.get = async (name, version) => {
    let body = await get(name, version)
    if (!landed) {
      landed = true
      await f.publish(gone(2))
    }
    return body
  }
  equal((await f.open(root)).exclusions?.through, 2)
})

test('a run more than a day past its cut anchors nothing', async () => {
  let f = fixture()
  await throws(
    () => f.night(cut(), () => f.time.at += DAY + 1),
    'more than a day past its cut',
  )
  equal(await f.anchor.read(), undefined)
  await throws(() => f.night(cut()), 'more than a day past its cut')
  f.time.at = start
  await f.night(cut(), () => f.time.at += DAY)
  ok(await f.anchor.read())
})

test('an exclusion outlives a night begun as it was sent', async () => {
  let f = fixture()
  await f.publish(gone(1))
  let [{ expiresAt }] = f.log.objects.values()
  equal(Date.parse(expiresAt), start + HOLD_MS)
  // A run may last a day past its cut, and its root is kept 12 more.
  ok(Date.parse(expiresAt) > start + 13 * DAY)
})
