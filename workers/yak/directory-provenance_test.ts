// Who made and last put live each app of a space (directory.ts
// `provenance`) is read off the apps alone: a page reads it again on every
// directory write that moves its lines, so its cost must not grow with the
// releases the apps have had.
import { type Row } from '@yaks/platform/directory-row'
import { equal, ok, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { directoryDerived } from '@yaks/directory/directory-derived'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { directoryRows, walkTo } from './directory.ts'

let vocab = platformVocab()
let { driver, steps } = stepping()
let store = storage(driver, vocab, { derived: directoryDerived })
store.install()
let g = graph({ storage: store, vocab })
let dir = directoryRows({
  query: async (q) =>
    (await g.read(q) as Row[]).map((row) => ({
      ...row,
      policy: { revision: 0 },
    })),
  apply: () => Promise.resolve([]),
})

// A space of three apps, each released `releases` times, the last by bo.
let space = (slug: string, releases: number) => [
  { entity: { eid: slug }, space: { slug, store: slug } },
  ...[1, 2, 3].flatMap((n) => {
    let app = `${slug}-${n}`
    return [
      {
        entity: { eid: app },
        app: { space: slug, slug: app, version: releases, store: app },
        created: { at: '2026-01-01', by: 'ada' },
        last_deploy: { at: '2026-03-01', by: 'bo' },
      },
      ...Array.from({ length: releases }, (_, v) => ({
        entity: { eid: `${app}-${v}` },
        deploy: { app, version: v + 1 },
        created: { at: '2026-02-01', by: 'ada' },
      })),
    ]
  }),
]
await g.apply([
  { entity: { eid: 'ada' }, person: {}, doc: { title: 'Ada' } },
  { entity: { eid: 'bo' }, person: {}, doc: { title: 'Bo' } },
  ...space('few', 1),
  ...space('many', 300),
], { trusted: true })

let read = async (slug: string) => {
  let from = steps()
  let { of, writers } = await dir.provenance(walkTo(slug, slug))
  return { of, writers, steps: steps() - from }
}

test('who put each app live costs the same however many releases it had', async () => {
  let [few, many] = [await read('few'), await read('many')]
  ok(many.steps < few.steps + 10, `${many.steps} steps, ${few.steps} for few`)
  equal(many.of.get('many-2'), {
    made: { at: '2026-01-01', by: 'ada' },
    deployed: { at: '2026-03-01', by: 'bo' },
  })
  equal([...many.writers.values()].sort(), ['Ada', 'Bo'])
})
