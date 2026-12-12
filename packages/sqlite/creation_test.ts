// Stable client ids are created through the graph's transactional guard,
// including the existing private-row authority.
import { throws } from '@yaks/testing'
import { assertEquals, assertInstanceOf } from '@std/assert'
import { type Bundle, graph, Refused, Stale, token } from '@yaks/graph'
import type { Was } from '@yaks/graph/bundle'
import { Denied, personal } from '@yaks/member'
import { loadVocab } from '@yaks/vocab'
import { graphTests } from '../graph/testing.ts'

let vocab = loadVocab({
  $defs: {
    note: { component: true, properties: { title: { type: 'string' } } },
    other: { component: true, properties: {} },
    secret: {
      component: true,
      properties: {
        by: { type: 'string', ref: 'entity', death: 'keep' },
        text: { type: 'string' },
      },
    },
  },
})
let create = (eid: string): Bundle => ({
  entity: { eid },
  note: { title: 'Saved draft' },
  $was: { entity: { eid: null } },
})
await graphTests(async ({ store, test }) => {
  let fresh = async () =>
    graph({ vocab, storage: await store(vocab, { number: false }) })
  let saved = await fresh()
  test(`creates a stable id once, then reports its retained identity on retry`, async () => {
    let id = 'd3c11c00-395f-4dbb-a301-66bd5e81e082'
    await saved.apply([create(id)])
    assertEquals((await saved.get([id]))[0].note, { title: 'Saved draft' })
    let error = await throws(() => saved.apply([create(id)]))
    assertInstanceOf(error, Stale)
    assertEquals(error.current, id)
    assertEquals(error.comp, 'entity')
    assertEquals(error.prop, 'eid')
    // A recovered row can be edited under ordinary value guards.
    await saved.apply([{
      entity: { eid: id },
      note: { title: 'Recovered draft' },
      $was: { note: { title: token('Saved draft') } },
    }])
    assertEquals((await saved.get([id]))[0].note, { title: 'Recovered draft' })
  })

  for (let kind of ['unrelated', 'identity', 'tombstone']) {
    let g = await fresh()
    let id = crypto.randomUUID()
    await g.apply([{
      entity: { eid: id },
      ...kind == 'identity' ? {} : { other: {} },
    }])
    if (kind == 'tombstone') {
      await g.apply([{ entity: { eid: id }, $delete: true }])
    }
    let before = await g.get([id])
    test(`first creation collides with an existing ${kind} and rolls back its batch`, async () => {
      assertInstanceOf(
        await throws(() =>
          g.apply([
            { entity: { eid: 'prefix' }, note: { title: 'Must not commit' } },
            create(id),
          ])
        ),
        Stale,
      )
      assertEquals(await g.get([id]), before)
      assertEquals(await g.get(['prefix']), [])
    })
  }

  let buried = await fresh()
  await buried.apply([{
    entity: { eid: 'buried' },
    note: { title: 'Deleted' },
  }])
  await buried.apply([{ entity: { eid: 'buried' }, $delete: true }])
  test(`existence and property guards retain delete-race and revival semantics`, async () => {
    for (
      let was of [
        { entity: { eid: token('buried') } },
        { note: { title: token('Deleted') } },
      ] as Was[]
    ) {
      await buried.apply([{
        entity: { eid: 'buried' },
        note: { title: 'Raced deletion' },
        $was: was,
      }])
      assertEquals((await buried.get(['buried']))[0].tombstone, {})
    }
    await buried.apply([{
      entity: { eid: 'buried' },
      note: { title: 'Revived' },
      $was: { note: { title: null } },
    }])
    assertEquals((await buried.get(['buried']))[0].note, { title: 'Revived' })
  })

  let hidden = await fresh()
  await hidden.apply([
    { entity: { eid: 'alice' }, other: {} },
    { entity: { eid: 'bob' }, other: {} },
    {
      entity: { eid: 'private' },
      secret: { by: 'alice', text: 'Private draft' },
    },
  ])
  hidden.use(personal(vocab, { secret: 'by' }))
  test(`a hidden identity is never treated as absent or disclosed by its guard`, async () => {
    assertEquals(
      await hidden.get(['private'], undefined, { person: 'bob' }),
      [],
    )
    let error = await throws(() =>
      hidden.apply([{
        ...create('private'),
        $actor: { by: 'bob' },
      }])
    )
    assertInstanceOf(error, Denied)
    assertEquals('current' in error, false)
    assertEquals((await hidden.get(['private']))[0].secret, {
      by: 'alice',
      text: 'Private draft',
    })
  })

  let malformed = await fresh()
  test('identity metadata guards still refuse unknown properties', async () => {
    assertInstanceOf(
      await throws(
        () =>
          malformed.apply([{
            ...create('bad'),
            $was: { entity: { eidd: null } },
          }]),
        'entity.eidd',
      ),
      Refused,
    )
    assertInstanceOf(
      await throws(
        () =>
          malformed.apply([{
            ...create('bad'),
            $was: { unknown: { eid: null } },
          }]),
        'unknown component',
      ),
      Refused,
    )
  })
})
