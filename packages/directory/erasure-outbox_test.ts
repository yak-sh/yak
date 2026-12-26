// Erasures recorded for a restored backup to leave out, over a graph in memory.
import type { Attempt, Handler } from '@yaks/effects'
import type { Exclusion } from '@yaks/backup/exclusions'
import { type Bundle, graph } from '@yaks/graph'
import { spineDoc } from '@yaks/kernel/vocab'
import { ram } from '@yaks/ram'
import { equal, test, throws } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { ended } from '@yaks/workerd/ended'
import { effects } from './effects.ts'
import { outbox } from './erasure-outbox.ts'
import { sweepDoc } from './sweep-vocab.ts'

let vocab = loadVocab([
  spineDoc,
  pick(sweepDoc, ['backup_erasure', 'backup_erasure_head']),
  { $defs: { claim: { component: true, properties: {} } } },
])
let app = (id: string) => ({ kind: 'app', id })
let fixture = (room?: number) => {
  let g = graph({ vocab, storage: ram(vocab) })
  let apply = (rows: Bundle[]) => g.apply(rows, { trusted: true })
  let time = { now: 1_000 }
  let box = outbox(
    { read: (q) => g.read(q), apply },
    { now: () => time.now, room },
  )
  let through = async () => (await box.cut('d')).through
  let send = async () => {
    let event = (await box.next())!
    await box.sent(event.id)
    return event
  }
  // The drain, publishing through `exclude`, as its pool would run it once.
  let reports: string[] = []
  let drain = async (exclude: (event: Exclusion) => Promise<unknown>) => {
    let { send_erasures } = effects(null, {
      erasures: {
        exclude: (event) => ended(() => exclude(event)),
        report: (error) => reports.push((error as Error).message),
        clock: { now: () => time.now },
      },
    })
    try {
      await (send_erasures as Handler)(
        ...[
          { kind: 'created', entity: { eid: 'x' }, name: 'backup_erasure' },
          g,
          apply,
          { progressed: () => Promise.resolve() } as unknown as Attempt,
        ] as unknown as Parameters<Handler>,
      )
    } catch (error) {
      return (error as { retry?: unknown }).retry
    }
  }
  return { g, apply, box, time, through, send, drain, reports }
}

test('a cut stops before an erasure sent but still deleting', async () => {
  let { box, through, send, g } = fixture()
  equal(await through(), 0)
  await box.record('a', [app('a')])
  equal((await send()).seq, 1)
  equal(await through(), 0)
  await box.finish('a')
  equal(await through(), 1)
  equal(await g.read('.backup_erasure'), [])
})

test('a cut stops before an erasure gone but not sent', async () => {
  let { box, through, send } = fixture()
  await box.record('a', [app('a')])
  await box.record('b', [app('b')])
  await box.finish('a')
  await box.finish('b')
  equal(await through(), 0)
  await send()
  equal(await through(), 1)
  await send()
  equal(await through(), 2)
})

test('the claim and its record land together or not at all', async () => {
  let { box, g } = fixture()
  await box.record('a', [app('a')], [{ entity: { eid: 'a' }, claim: {} }])
  equal((await g.read('.claim')).length, 1)
  await throws(() =>
    box.record('b', [app('b')], [
      { entity: { eid: 'b' }, unheard_of: {} } as Bundle,
    ])
  )
  equal((await g.read('.backup_erasure')).length, 1)
  await box.record('c', [app('c')])
  equal(
    (await g.read('.backup_erasure&.order=backup_erasure.seq'))
      .map((b) => (b.backup_erasure as { seq: number }).seq),
    [1, 2],
  )
})

test('an erase asked again records only what is new', async () => {
  let { box, send } = fixture()
  await box.record('s', [app('a')])
  await box.record('s', [app('a')])
  await box.record('s', [app('a'), app('b')])
  equal((await send()).addresses, [app('a')])
  equal((await send()).addresses, [app('b')])
  equal(await box.next(), undefined)
})

test('erasures recorded at once are numbered without a gap', async () => {
  let { box, send } = fixture()
  await Promise.all(['a', 'b', 'c'].map((id) => box.record(id, [app(id)])))
  let sent = [await send(), await send(), await send()]
  equal(sent.map((event) => event.seq), [1, 2, 3])
  equal(sent.map((event) => event.addresses[0].id).toSorted(), ['a', 'b', 'c'])
})

test('a large erasure is split, its claim with the last part', async () => {
  let { box, send, g } = fixture(60)
  let all = ['a', 'b', 'c', 'd', 'e'].map(app)
  await box.record('s', all, [{ entity: { eid: 's' }, claim: {} }])
  equal((await g.read('.claim')).length, 1)
  let got = []
  while (await box.next()) got.push(...(await send()).addresses)
  equal(got, all)
})

test('an outage is waited out, and what it held goes in order', async () => {
  let { box, time, drain, reports, through } = fixture()
  await box.record('a', [app('a')])
  await box.record('b', [app('b')])
  let taken: number[] = []
  let down = () => Promise.reject(new Error('no answer'))
  equal(await drain(down), { after: 60_000 })
  equal(reports, [])
  time.now += 2 * 60 * 60_000
  equal(await drain(down), { after: 600_000 })
  equal(reports, ['backup erasure 1 is still unsent'])
  equal(
    await drain((event) => Promise.resolve(taken.push(event.seq))),
    undefined,
  )
  equal(taken, [1, 2])
  await box.finish('a')
  await box.finish('b')
  equal(await through(), 2)
})

test('an exclusion taken but not marked is sent again as itself', async () => {
  let { box, drain } = fixture()
  await box.record('a', [app('a')])
  let first = await box.next()
  let again: unknown
  await drain((event) => Promise.resolve(again = event))
  equal(again, first)
})

test('nothing is published where no publisher is lent', () => {
  equal('send_erasures' in effects(null), false)
})

test('a restored directory goes on from the tail, never back', async () => {
  let { box, through, send } = fixture()
  await box.record('a', [app('a')])
  await box.resume(7)
  equal([await through(), await box.next()], [7, undefined])
  await box.resume(3)
  await box.record('b', [app('b')])
  equal((await send()).seq, 8)
})

test('an erasure cut off is found until it finishes', async () => {
  let { box, time } = fixture()
  await box.record('a', [app('a')])
  equal(await box.unfinished(time.now), [])
  let [left] = await box.unfinished(time.now + 1)
  equal(await box.at(left.eid), { ...left, of: 'a', addresses: [app('a')] })
  await box.finish('a')
  equal(await box.unfinished(time.now + 1), [])
})
