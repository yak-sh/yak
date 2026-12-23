// The daily trash sweep marks every app's referrers (written.ts `pruned`)
// app by app, each a page at a time that seeks past the last. Asked of every
// app at once, each 32-deploy page read and sorted every deploy there was:
// 965,421 rows and 50 s of the directory's alarm at 04:29Z, 15,874 switched
// rows in one statement (bug 73244693).
import { type Row } from '@yaks/platform/directory-row'
import { equal, ok, test } from '@yaks/testing'
import { answers, graph } from '@yaks/graph'
import { batch } from '@yaks/query'
import { storage } from '@yaks/sqlite'
import { archetypes } from '@yaks/archetype'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { numbered } from '@yaks/platform/manifest-words'
import { directoryRows } from './directory.ts'
import type { App } from '@yaks/platform/directory-types'
import { pruned } from '@yaks/platform/written'

let vocab = platformVocab()
let id = (kind: number, i: number) =>
  `${kind}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`
let at = (i: number) =>
  new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString()

// A directory of apps holding `deploys[i]` deploys each, every one moved to
// once, with the steps each read took.
let platform = async (deploys: number[]) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab, {
    number: numbered(vocab),
    counts: 'eager',
  })
  store.install()
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  let k = 0
  let rows = [
    { entity: { eid: id(9, 0) }, space: { slug: 'ada', store: 'ada' } },
    ...deploys.flatMap((n, a) => [
      {
        entity: { eid: id(1, a) },
        app: { space: id(9, 0), slug: `a${a}`, store: `ada/a${a}` },
      },
      {
        entity: { eid: id(6, a) },
        written: { app: id(1, a), path: 'index.html', sha: `w${a}`, at: at(a) },
      },
      ...Array.from({ length: n }, (_, v) => [
        {
          entity: { eid: id(4, ++k) },
          deploy: {
            app: id(1, a),
            version: v + 1,
            source: `ada/.releases/a${a}/v${v + 1}`,
            files: JSON.stringify({ 'index.html': `s${k}` }),
          },
        },
        {
          entity: { eid: id(5, k) },
          switched: { app: id(1, a), source: `ada/.releases/a${a}/m${v + 1}` },
        },
      ]).flat(),
    ]),
  ]
  for (let i = 0; i < rows.length; i += 500) {
    await g.apply(rows.slice(i, i + 500), { trusted: true })
  }
  driver.query({ t: 'analyze' })
  let reads: number[] = []
  let dir = directoryRows({
    batch: async (q) => {
      let before = steps()
      let all = await answers(g, batch(q)) as Row[][]
      reads.push(steps() - before)
      return all.map((rows) =>
        rows.map((row) => ({ ...row, policy: { revision: 0 } }))
      )
    },
    query: async (q) => {
      let before = steps()
      let out = (await g.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision: 0 },
      }))
      reads.push(steps() - before)
      return out
    },
    apply: () => Promise.resolve([]),
  })
  let app = (a: number) =>
    ({ eid: id(1, a), slug: `a${a}`, version: 1, source: null }) as never as App
  return { dir, reads, app }
}

// The sweep over every app, with the steps it read in all and in its
// heaviest read.
let swept = async (deploys: number[]) => {
  let { dir, reads, app } = await platform(deploys)
  // Each release's index names no files: what is asked here is the directory.
  let blobs = {
    uploaded: () => Promise.resolve({}),
    read: () => Promise.resolve(new TextEncoder().encode('{}')),
  }
  await pruned(
    dir as never,
    blobs as never,
    deploys.map((_, a) => ({ prefix: `ada/a${a}/`, app: app(a) })),
    Date.now(),
    () => Promise.resolve(),
  )
  return {
    all: reads.reduce((a, b) => a + b, 0),
    most: Math.max(...reads),
    hops: reads.length,
  }
}

let apps = (n: number, each = 4) => Array.from({ length: n }, () => each)

test("the sweep reads each app's rows once, however many apps there are", async () => {
  let few = await swept(apps(40)), many = await swept(apps(160))
  ok(many.all < few.all * 5, `${few.all} -> ${many.all} steps`)
  ok(many.most < few.most * 1.5, `${few.most} -> ${many.most} in one read`)
  // an app's deploys, moves and drafts in one request, and what it wrote
  equal([few.hops, many.hops], [80, 320])
})

test("an app's deploys are read a page at a time, each page its own rows", async () => {
  let few = await swept([300]), many = await swept([900])
  ok(many.all < few.all * 4, `${few.all} -> ${many.all} steps`)
  ok(many.most < few.most * 1.5, `${few.most} -> ${many.most} in one read`)
})

test("what an app's history serves is read whole across its pages", async () => {
  let { dir, app } = await platform([70, 3])
  let pins = await dir.pins(app(0))
  equal(pins.deploys, 70)
  equal(pins.shas.size, 70)
  equal(pins.sources.length, 140)
  equal(pins.sources.filter((s) => !s.startsWith('ada/.releases/a0/')), [])
  equal((await dir.deploys(app(0))).map((v) => v.version).slice(0, 3), [
    70,
    69,
    68,
  ])
  equal((await dir.deploys(app(0), 40)).length, 40)
})
