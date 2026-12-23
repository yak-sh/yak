// The platform sweeps must seek platform component sets, not scan world rows.
import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { archetypes } from '@yaks/archetype'
import { type Comp, graph } from '@yaks/graph'
import { compile } from '@yaks/sql'
import { parse } from '@yaks/query'
import { mem } from '../../packages/sqlite/testing.ts'
import { compSql, storage } from '@yaks/sqlite'
import { appVocab } from './vocab.ts'
import { appDerived } from '@yaks/platform/manifest-words'
import { catalog } from '../../packages/sqlite/catalog.ts'

let browser = '00000000-0000-4000-8000-000000000001'

test('platform boot sweeps and single session reads never scan entity', async () => {
  let d = mem(), v = appVocab()
  let derived = appDerived(v)
  let s = storage(d, v, { derived })
  s.install()
  // The plans are read off compile, past the store, so every table stands.
  s.raise()
  let g = graph({ storage: s, vocab: v, plugins: [archetypes()] })
  g.apply([{
    entity: { eid: 'village' },
    session: {},
    $actor: { via: browser },
  }])
  g.apply([{ entity: { eid: 'village' }, session: { actor: 'village' } }])
  for (
    let q of [
      '.session.status=pending,running,queued (.entries.using|.entries.ask)|.dispatch.status=active,queued,waiting',
      '(.created.via !created.by|.updated.via !updated.by)',
    ]
  ) {
    let stmt = compile(parse(q), v, { derived, archetypes: catalog(d) })
    let plan = d.query({ t: 'explain query plan', of: stmt }).map((r) =>
      String(r.detail)
    ).join('\n')
    assert(!plan.includes('SCAN entity'), plan)
  }
  let stmt = compSql(v, 'session', 'village', derived)
  let plan = d.query({ t: 'explain query plan', of: stmt }).map((r) =>
    String(r.detail)
  ).join('\n')
  assert(!plan.includes('SCAN session'), plan)
  assertEquals(
    ((await g.get(['village'], ['session']))[0].session as Comp).status,
    'empty',
  )
})

test('guest attribution seeks nullable reference keys without scanning stamp indexes', () => {
  let d = mem(), v = appVocab(), derived = appDerived(v)
  let s = storage(d, v, { derived })
  s.install()
  // The plan is read off compile, past the store, so the tables it names
  // stand.
  s.raise(['created', 'updated'])
  let g = graph({ storage: s, vocab: v, plugins: [archetypes()] })
  g.apply([{
    entity: { eid: 'guest-write' },
    doc: { title: 'Kept' },
    $actor: { via: browser },
  }])
  // Exercise the catalog fallback a store with unclassified identities uses.
  d.query({
    t: 'update',
    table: 'entity',
    set: { archetype: { t: 'lit', v: null } },
  })
  let q = '(.created.via !created.by|.updated.via !updated.by)'
  let stmt = compile(parse(q), v, { derived, archetypes: catalog(d) })
  let plan = d.query({ t: 'explain query plan', of: stmt }).map((r) =>
    String(r.detail)
  ).join('\n')
  assert(!plan.includes('SCAN entity'), plan)
  assert(!plan.includes('SCAN created'), plan)
  assert(!plan.includes('SCAN updated'), plan)
})
