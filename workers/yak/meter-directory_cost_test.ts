// Hourly jobs used the same fully hydrated space listing as user-facing
// pages. Keep their read cost independent of those page-only components.
import { type Row } from '@yaks/platform/directory-row'
import { equal, ok, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { storage } from '@yaks/sqlite'
import { stepping } from '../../packages/sqlite/testing.ts'
import { directoryRows } from './directory.ts'
import { platformVocab } from './vocab.ts'
import { numbered } from '@yaks/platform/manifest-words'

let vocab = platformVocab()

let fixture = async () => {
  let { driver, steps } = stepping()
  let db = storage(driver, vocab, { number: numbered(vocab), counts: 'eager' })
  db.install()
  let g = graph({ storage: db, vocab })
  for (let from = 0; from < 510; from += 100) {
    let rows: Bundle[] = Array.from(
      { length: Math.min(100, 510 - from) },
      (_, offset) => {
        let i = from + offset, slug = `space-${i}`
        return {
          entity: { eid: derivedEid(slug) },
          space: { slug, store: `handle-${i}` },
          doc: { title: `Title ${i}` },
          operator: { name: `Operator ${i}`, voice_speed: 'normal' },
          plan: { tier: i % 2 ? 'free' : 'plus', customer: `customer-${i}` },
          meter: { files: i, bytes: i * 3 },
          budget: { dollars: 10 },
          starter: { dollars: 1 },
          overage: { cap: 5, spent: 4, billed: 0 },
          ...(i % 10 === 0
            ? { trashed: { at: '2026-12-01T00:00:00.000Z' } }
            : {}),
        }
      },
    )
    await g.apply(rows, { trusted: true, stamp: false })
  }
  driver.query({ t: 'analyze' })
  let dir = directoryRows({
    query: async (line) =>
      (await g.read(line) as Row[]).map((r) => ({
        ...r,
        policy: { revision: 0 },
      })),
    apply: () => Promise.resolve([]),
  })
  let start = steps()
  let all = await dir.all(), wide = steps() - start
  start = steps()
  let metered = await dir.meteredSpaces(), narrow = steps() - start
  return { all, metered, wide, narrow }
}

let { all, metered, wide, narrow } = await fixture()

test('the hourly jobs keep their space facts across pages without loading whole spaces', () => {
  equal(all.length, 510)
  equal(metered.map((s) => s.eid), all.map((s) => s.eid))
  for (let [i, projected] of metered.entries()) {
    let full = all[i]
    equal(
      projected,
      Object.fromEntries(
        Object.keys(projected).map((
          key,
        ) => [key, full[key as keyof typeof full]]),
      ),
    )
  }
  console.log(`SQLite steps across 510 spaces: ${wide} -> ${narrow}`)
  ok(narrow < wide * 0.75, `expected fewer SQLite steps: ${wide} -> ${narrow}`)
})
