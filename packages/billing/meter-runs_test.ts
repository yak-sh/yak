// The hour's meter runs, taken by as many workers as were rung for them: every
// space is measured once, and few at a time, since each run writes the one
// directory store that every page load reads.
import { doors, effects as pool } from '@yaks/effects'
import { docs as effectDocs } from '@yaks/effects/vocab'
import { remote, worker } from '@yaks/effects/work'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { stringify } from '@yaks/vocab/wire'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { effects, type Reading, type Upkeep } from './effects.ts'
import { docs } from './vocab.ts'

let vocab = loadVocab([
  ...effectDocs,
  pick(docs[0], ['read_meter']),
  {
    $defs: {
      wake: { component: true, properties: {} },
      sweep: { component: true, properties: { kind: { type: 'string' } } },
      fired: {
        component: true,
        properties: { at: { type: 'string', format: 'date-time' } },
      },
    },
  },
])

test('an hour measures every space once, a few at a time over all its workers', async () => {
  let spaces = Array.from({ length: 40 }, (_, n) => `space${n}`)
  let measured: string[] = [], going = 0, most = 0
  let upkeep = {
    reading: () =>
      Promise.resolve({ value: spaces.map((space): Reading => ({ space })) }),
    space: async ({ space }: Reading) => {
      most = Math.max(most, ++going)
      await new Promise((done) => setTimeout(done, 1))
      going--
      measured.push(space)
      return {}
    },
  } as unknown as Upkeep
  let errors: unknown[] = []
  let report = (error: unknown) => void errors.push(error)
  let fx = pool(vocab, {
    owes: 'declared',
    singleOwner: true,
    defer: true,
    write: (b) => g.apply(b, { trusted: true }),
    report,
  })
  let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
  let served = doors(() => fx)
  let store = remote(async (path, init) => {
    let request = new Request(`http://store${path}`, init)
    let url = new URL(request.url)
    if (url.pathname != '/query') return await served[url.pathname](request, g)
    let q = url.searchParams.get('q')!
    return new Response(stringify(await g.read(q as '.fired')))
  }, { vocab })
  await g.apply([{
    entity: { eid: 'hourly' },
    wake: {},
    sweep: { kind: 'meter' },
    fired: { at: '2026-12-27T00:00:00.000Z' },
  }], { trusted: true })

  // As a full room rings the next (@yaks/durable-object/rung).
  let rooms: Promise<number>[] = []
  let ring = () => {
    if (rooms.length == 10) return
    rooms.push(
      worker(store, effects(null, { upkeep }), { full: ring, report })
        .work(),
    )
  }
  ring()
  for (let n = 0; n < rooms.length; n++) await rooms[n]

  equal(errors, [])
  equal(measured.toSorted(), spaces.toSorted())
  ok(most <= 4, `${most} spaces were measured at once`)
})
