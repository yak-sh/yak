/// <reference lib="deno.ns" />
import { cleanup, equal, test, throws } from '@yaks/testing'
import { graph, Refused } from '@yaks/graph'
import { after } from '@yaks/fp'
import { restoreTrash, restoring } from '@yaks/graph/trash'
import { graphTests } from '../graph/testing.ts'
import { loadVocab } from '@yaks/vocab'
import { preparedDriver, snapshot } from './testing.ts'
import { trashSql } from './trash.ts'

let vocab = loadVocab({
  $defs: {
    note: {
      component: true,
      journal: false,
      trash: true,
      properties: {
        title: { type: 'string' },
        bytes: { type: 'string', contentEncoding: 'base64' },
        metadata: { type: 'object' },
      },
    },
    child: {
      component: true,
      properties: {
        parent: { type: 'string', ref: 'entity', death: 'cascade' },
      },
    },
    loose: {
      component: true,
      properties: {
        parent: { type: 'string', ref: 'entity', death: 'detach' },
      },
    },
  },
})
let opened = () => {
  let driver = preparedDriver(snapshot(vocab))
  cleanup(() => driver[Symbol.dispose]())
  return driver
}
await graphTests(async ({ store, test }) => {
  let make = () => store(vocab, { number: false })
  let s = await make(), g = graph({ storage: s, vocab })
  let bytes = new Uint8Array([0, 255, 3])
  await g.apply([
    {
      entity: { eid: 'parent' },
      note: {
        title: 'Precious',
        bytes,
        metadata: { $bytes: 'ordinary JSON', encoding: 'base64' },
      },
    },
    { entity: { eid: 'child' }, child: { parent: 'parent' } },
    { entity: { eid: 'loose' }, loose: { parent: 'parent' } },
  ])
  test(`trash keeps unjournaled bytes and every side of a death cascade`, async () => {
    await g.apply([{ entity: { eid: 'parent' }, $delete: true }])
    equal((await g.get(['parent']))[0].tombstone, {})
    let [entry] = await s.trash!(['parent'])
    equal(entry.bundles.map((b) => b.entity.eid).sort(), [
      'child',
      'loose',
      'parent',
    ])
    equal(entry.bundles.find((b) => b.entity.eid == 'parent')!.note, {
      title: 'Precious',
      bytes,
      metadata: { $bytes: 'ordinary JSON', encoding: 'base64' },
    })
    await restoreTrash(g, entry)
    equal((await g.get(['child']))[0].child, { parent: 'parent' })
    equal((await g.get(['loose']))[0].loose, { parent: 'parent' })
    equal(
      (await g.get(['parent']))[0].note,
      entry.bundles.find((b) => b.entity.eid == 'parent')!.note,
    )
  })

  let part = await make(), edit = graph({ storage: part, vocab })
  await edit.apply([{
    entity: { eid: 'part' },
    note: { title: 'Original', bytes },
  }])
  test(`cleared properties and components retain the transaction's first image`, async () => {
    await part.tx((tx) =>
      after(
        tx.patch([{ entity: { eid: 'part' }, note: { title: null } }]),
        () => tx.patch([{ entity: { eid: 'part' }, note: null }]),
      )
    )
    let [entry] = await part.trash!(['part'])
    equal(entry.bundles.length, 1)
    equal(entry.bundles[0].note, { title: 'Original', bytes })
  })

  let two = loadVocab({
    $defs: {
      note: { component: true, properties: { title: { type: 'string' } } },
      claim: { component: true, properties: { by: { type: 'string' } } },
    },
  })
  let claims = await store(two, { number: false })
  let claimed = graph({ storage: claims, vocab: two })
  await claimed.apply(['ask', 'both', 'later', 'gone'].map((eid) => ({
    entity: { eid },
    note: { title: 'Long' },
    claim: { by: 'me' },
  })))
  let release = (eid: string) => ({ entity: { eid }, claim: { by: null } })
  let copy = async (eid: string) => {
    let [entry] = await claims.trash!([eid])
    let { entity: _, ...rest } = entry.bundles[0]
    return rest
  }
  test(`a cleared property keeps its component, not the row, and restores`, async () => {
    await claimed.apply([release('ask')])
    equal(await copy('ask'), { $partial: true, claim: { by: 'me' } })
    let [entry] = await claims.trash!(['ask'])
    await restoreTrash(claimed, entry)
    let [back] = await claimed.get(['ask'])
    equal([back.note, back.claim], [{ title: 'Long' }, { by: 'me' }])
  })
  test(`a row cleared then deleted in one transaction is kept whole, as it first stood`, async () => {
    await claims.tx((tx) =>
      after(
        tx.patch([release('both')]),
        () =>
          after(
            tx.patch([{ entity: { eid: 'both' }, note: null }]),
            () => tx.remove([{ eid: 'both' }]),
          ),
      )
    )
    equal((await claims.trash!(['both'])).length, 1)
    equal(await copy('both'), { note: { title: 'Long' }, claim: { by: 'me' } })
  })
  test(`a partial copy never brings back a row deleted since`, async () => {
    await claimed.apply([release('later')])
    let [entry] = await claims.trash!(['later'])
    await claimed.apply([{ entity: { eid: 'later' }, $delete: true }])
    let notices: string[] = []
    await restoreTrash(claimed, entry, { notice: (n) => notices.push(n) })
    equal((await claimed.get(['later']))[0].tombstone, {})
    equal(notices.length, 1)
  })
  test(`a deletion restored beside an earlier partial copy returns the whole row`, async () => {
    await claimed.apply([release('gone')])
    let [part] = await claims.trash!(['gone'])
    await claimed.apply([{ entity: { eid: 'gone' }, $delete: true }])
    let whole = (await claims.trash!(['gone'])).find((t) => t.id != part.id)!
    await restoreTrash(claimed, [part, whole])
    equal((await claimed.get(['gone']))[0].note, { title: 'Long' })
  })

  let rolled = await make(), dry = graph({ storage: rolled, vocab })
  await dry.apply([{ entity: { eid: 'kept' }, note: { title: 'Keep' } }])
  test(`a rolled-back deletion creates no trash`, async () => {
    await dry.apply([{ entity: { eid: 'kept' }, $delete: true }], {
      check: true,
    })
    equal(await rolled.trash!(['kept']), [])
    equal((await dry.get(['kept']))[0].note, { title: 'Keep' })
  })
  let booked = await make(), books = graph({ storage: booked, vocab })
  await books.apply([{ entity: { eid: 'run' }, note: { title: 'Done' } }])
  test(`a book erases bookkeeping and keeps no copy or grave of it`, async () => {
    equal(await books.book([{ entity: { eid: 'run' }, $delete: true }]), [
      'run',
    ])
    equal(await books.get(['run']), [])
    equal(await booked.trash!(['run']), [])
  })
  let cleaning = await make(), clean = graph({ storage: cleaning, vocab })
  await clean.apply([{
    entity: { eid: 'cleanup' },
    note: { title: 'Recover me' },
  }])
  test(`delete and prune housekeeping succeed while trash holds its identity`, async () => {
    await clean.apply([{ entity: { eid: 'cleanup' }, $delete: true }, {
      entity: { eid: 'cleanup' },
      $prune: true,
    }], { trusted: true })
    await cleaning.tx((tx) => tx.prune!(['cleanup']))
    equal((await clean.get(['cleanup']))[0].tombstone, {})
    let [entry] = await cleaning.trash!(['cleanup'])
    await restoreTrash(clean, entry)
    equal((await clean.get(['cleanup']))[0].note, { title: 'Recover me' })
  })

  let pages = await make(), paged = graph({ storage: pages, vocab })
  await paged.apply(
    ['a', 'b', 'c'].map((eid) => ({ entity: { eid }, note: { title: eid } })),
  )
  for (let eid of ['a', 'b', 'c']) {
    await paged.apply([{ entity: { eid }, $delete: true }])
  }
  test(`every retained transaction remains discoverable by cursor and exact id`, async () => {
    let first = await pages.trash!(undefined, { limit: 2 })
    let next = await pages.trash!(undefined, {
      after: first.at(-1)!.id,
      limit: 2,
    })
    equal(first.length, 2)
    equal(next.length, 1)
    equal(new Set([...first, ...next].map((r) => r.id)).size, 3)
    equal((await pages.trash!(undefined, { id: next[0].id }))[0], next[0])
  })

  let racing = await make(), raced = graph({ storage: racing, vocab })
  await raced.apply([{ entity: { eid: 'racing' }, note: { title: 'Before' } }])
  await raced.apply([{ entity: { eid: 'racing' }, $delete: true }])
  let [raceEntry] = await racing.trash!(['racing'])
  let recovered = await restoring(raced, raceEntry)
  await raced.apply([{
    entity: { eid: 'racing' },
    note: { title: 'Later revival' },
  }])
  test(`a restore cannot overwrite a revival that raced its read`, async () => {
    await throws(() => raced.apply(recovered), /moved since/)
    equal((await raced.get(['racing']))[0].note, { title: 'Later revival' })
  })

  let purging = await make(), purge = graph({ storage: purging, vocab })
  await purge.apply(
    ['chosen', 'unrelated'].map((eid) => ({
      entity: { eid },
      note: { title: eid },
    })),
  )
  await purge.apply(
    ['chosen', 'unrelated'].map((eid) => ({ entity: { eid }, $delete: true })),
  )
  test(`a deliberate entity purge keeps unrelated rows in the same trash group`, async () => {
    await purging.purgeTrash!(['chosen'])
    equal(await purging.trash!(['chosen']), [])
    let [entry] = await purging.trash!(['unrelated'])
    equal(entry.bundles.map((b) => b.entity.eid), ['unrelated'])
  })
})

let stamp = {
  component: true,
  properties: {
    at: { type: 'string', stamped: true },
    by: { type: 'string', stamped: true },
  },
}
let stampedVocab = loadVocab({
  $defs: {
    note: { component: true, properties: { text: { type: 'string' } } },
    created: stamp,
    updated: stamp,
  },
})
let actor = '7d02f71c-d815-4aad-baea-57121b96be97'
let author = '4a858b73-45dc-4b7f-a04b-936577750b0d'
await graphTests(async ({ store: make, test }) => {
  let store = await make(stampedVocab, { number: false })
  let authorized: boolean[] = []
  let stamped = graph({
    storage: store,
    vocab: stampedVocab,
    actor: { by: author },
    plugins: [{
      name: 'permission',
      hooks: {
        precondition: (bundles, _tx, _err, context) => {
          if (bundles.some((b) => b.$restore)) {
            authorized.push(context?.trusted === true)
          }
          return bundles
        },
      },
    }],
  })
  await stamped.apply([{
    entity: { eid: 'original' },
    note: { text: 'Keep original authorship' },
  }], { now: '2026-01-01T00:00:00.000Z' })
  let original = (await stamped.get(['original']))[0].created
  await stamped.apply([{ entity: { eid: 'original' }, $delete: true }])
  let [entry] = await store.trash!(['original'])
  test('archive admission keeps original creation and stamps the restore under ordinary permissions', async () => {
    let patches = (await restoring(stamped, entry)).map((b) => ({
      ...b,
      $actor: { by: actor },
    }))
    await stamped.apply(patches, { now: '2026-02-01T00:00:00.000Z' })
    let [back] = await stamped.get(['original'])
    equal(back.created, original)
    equal(back.updated, { at: '2026-02-01T00:00:00.000Z', by: actor })
    equal(authorized, [false])
  })
  test('a restore marker never admits invented server-owned values', async () => {
    await throws(
      () =>
        stamped.apply([{
          entity: { eid: 'original' },
          $restore: entry.id,
          created: { at: '2099-01-01T00:00:00.000Z' },
        }]),
      /server-owned/,
    )
  })
  let refused = graph({
    storage: store,
    vocab: stampedVocab,
    plugins: [{
      name: 'permission',
      hooks: {
        precondition: (bundles) => {
          if (bundles.some((b) => b.$restore)) {
            throw new Refused('not permitted')
          }
          return bundles
        },
      },
    }],
  })
  test('verified before-images still pass ordinary write authorization', async () => {
    await throws(
      () =>
        refused.apply([{
          entity: { eid: 'original' },
          $restore: entry.id,
          note: { text: 'Forbidden' },
        }]),
      /not permitted/,
    )
  })

  let manyStore = await make(stampedVocab, { number: false }),
    many = graph({ storage: manyStore, vocab: stampedVocab })
  await many.apply([{ entity: { eid: 'first' }, note: { text: 'First' } }], {
    now: '2026-01-01T00:00:00.000Z',
  })
  await many.apply([{ entity: { eid: 'second' }, note: { text: 'Second' } }], {
    now: '2026-01-02T00:00:00.000Z',
  })
  await many.apply([{ entity: { eid: 'first' }, $delete: true }])
  await many.apply([{ entity: { eid: 'second' }, $delete: true }])
  test('one restore spanning deletion groups retains each original creation source', async () => {
    let entries = await manyStore.trash!()
    await restoreTrash(many, entries)
    equal((await many.get(['first', 'second'])).map((b) => b.created), [
      { at: '2026-01-01T00:00:00.000Z' },
      { at: '2026-01-02T00:00:00.000Z' },
    ])
  })
})

// A page of the newest deletions reads them off an index in that order: the
// box sorted all 815,722 saved rows, bodies and all, for a page of 20 (37 s).
test('a page of the newest saved deletions sorts nothing', () => {
  let driver = opened()
  let sorts = (page = {}) =>
    driver.query({ t: 'explain query plan', of: trashSql(undefined, page) })
      .some((r) =>
        /^SCAN _yaks_trash$|TEMP B-TREE FOR ORDER BY/.test(
          String(r.detail),
        ) && r.parent != 0
      )
  equal([
    sorts(),
    sorts({ after: 'b1' }),
    sorts({ before: { id: 'b', at: 'a' } }),
  ], [false, false, false])
})
