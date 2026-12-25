// A retired app's borrowed words (rehomed.ts), over a space held in maps.
import { equal, test } from '@yaks/testing'
import type { App, Space } from '@yaks/platform/directory-types'
import type { VocabDoc } from '@yaks/vocab'
import type { Declaration } from './declaration.ts'
import { rehomed } from './rehomed.ts'

let fire = { component: true, properties: { village: { type: 'string' } } }
let marker = { component: true }

// A space of apps, each with what it declared and what it borrows. `lent` is
// what a borrower's own release declared of the words it uses.
let space = (
  apps: Record<string, { vocab?: VocabDoc; uses?: Record<string, string> }>,
  lent: VocabDoc = {},
) => {
  let all = Object.keys(apps).map((slug, i) =>
    ({ eid: slug, slug, version: 1, born: `2026-01-0${i + 1}` }) as App
  )
  let kept: Record<string, Declaration & { uses: Record<string, string> }> = {}
  return {
    kept,
    retire: (slug: string) =>
      rehomed(
        { slug: 'flame' } as Space,
        all.find((a) => a.slug == slug)!,
        {
          apps: () => Promise.resolve(all),
          declared: (a) =>
            Promise.resolve({ vocab: apps[a.slug].vocab ?? {}, tools: {} }),
          uses: (a) => Promise.resolve(apps[a.slug].uses ?? {}),
          released: () => Promise.resolve(lent),
          redeclare: (a, _, declaration, uses) => {
            kept[a.slug] = { ...declaration, uses }
            return Promise.resolve()
          },
        },
      ),
  }
}

test("a retired home's word goes to its first borrower", async () => {
  let s = space({
    probe: { vocab: { $defs: { fire } } },
    vale: { uses: { fire: 'probe' } },
    moor: { uses: { fire: 'probe' } },
  })
  let patches = await s.retire('probe')
  equal([s.kept.vale.vocab.$defs, s.kept.vale.uses], [{ fire }, {}])
  equal(s.kept.moor.uses, { fire: 'vale' })
  // Each borrower's new declaration is selected beside the retiring app.
  equal(patches.map((p) => p.entity.eid), ['probe', 'vale', 'moor'])
})

test("a marker the home's declaration lost is recovered", async () => {
  let s = space(
    {
      home: { vocab: { $defs: { fire } } },
      reader: { uses: { marked_page: 'home' } },
    },
    { $defs: { marked_page: marker } },
  )
  await s.retire('home')
  equal(s.kept.reader.vocab.$defs, { marked_page: marker })
})

test('retiring an app nobody borrows from moves nothing', async () => {
  let s = space({ probe: { vocab: { $defs: { fire } } }, vale: {} })
  equal([await s.retire('probe'), s.kept], [[], {}])
})
