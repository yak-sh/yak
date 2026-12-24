// Every writer meets reference admission, including stamps and rule outputs.
import { equal, ok } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { loadVocab } from '@yaks/vocab'
import { unnamed } from '@yaks/id'
import { graph } from './graph.ts'
import { Refused } from './errors.ts'
import type { Comp } from './bundle.ts'
import type { Plugin } from './plugin.ts'
import { after } from '@yaks/fp'
import { graphTests } from './testing.ts'

let target = '00000000-0000-4000-8000-000000000001'
let words = loadVocab({
  $defs: {
    doc: { component: true, properties: { title: { type: 'string' } } },
    trigger: { component: true },
    link: {
      component: true,
      properties: { to: { type: 'string', ref: 'entity' } },
    },
    created: {
      component: true,
      properties: {
        by: { type: 'string', ref: 'entity', stamped: true },
        via: { type: 'string', ref: 'entity', stamped: true },
        at: { type: 'string', stamped: true },
      },
    },
  },
})
await graphTests(async ({ test, store, adapter }) => {
  let make = async () => graph({ vocab: words, storage: await store(words) })

  for (
    let source of ['actor', 'declared', 'rule', 'hook', 'hook-actor'] as const
  ) {
    if (source == 'declared' && adapter == 'd1') continue
    test(`${source} resolves a title at the shared write door`, async () => {
      let g = await make()
      await g.apply([{ entity: { eid: target }, doc: { title: 'Ada' } }])
      let plugin: Plugin = { name: source }
      let journalActor: unknown
      if (source == 'hook-actor') {
        plugin.hooks = {
          normalize: (bs) =>
            bs.map((b) => ({ ...b, $actor: { by: 'Ada', via: 'Ada' } })),
          journal: (bs) => {
            journalActor = bs[0].$actor
            return bs
          },
        }
      }
      if (source == 'declared') {
        plugin.declared = [{
          name: 'link',
          match: '$x .trigger !link; $x +link.to=Ada',
        }]
      }
      if (source == 'rule') {
        plugin.rules = [{
          phase: 'stamp',
          match: '.trigger +link',
          produce: { link: { to: 'Ada' } },
        }]
      }
      if (source == 'hook') {
        plugin.hooks = {
          journal: (b, tx) =>
            after(
              tx.patch([{ entity: { eid: 'record' }, link: { to: 'Ada' } }]),
              () => b,
            ),
        }
      }
      g.use(plugin)
      let out = await g.apply([{
        entity: { eid: 'record' },
        trigger: {},
        ...source == 'actor' ? { $actor: { by: 'Ada', via: 'Ada' } } : {},
      }])
      let row = (await g.get(['record']))[0]
      if (source == 'actor' || source == 'hook-actor') {
        equal((row.created as Comp).by, target)
        equal((row.created as Comp).via, target)
        equal((out[0].created as Comp).by, target)
        if (source == 'hook-actor') {
          equal(journalActor, {
            by: target,
            via: target,
          })
        }
      } else equal((row.link as Comp).to, target)
      equal(await g.get(['Ada']), [])
    })
  }

  for (
    let value of [
      'server',
      'yak',
      '',
      'a643388444',
      'https://github.com/yaksh/yaks',
    ]
  ) {
    test(`unresolved writer reference ${JSON.stringify(value)} rolls back`, async () => {
      let g = await make()
      g.use({
        name: 'writer',
        rules: [{
          phase: 'stamp',
          match: '.trigger +link',
          produce: { link: { to: value } },
        }],
      })
      await assertRejects(
        async () => await g.apply([{ entity: { eid: 'record' }, trigger: {} }]),
        Refused,
      )
      equal(await g.get(['record', value]), [])
    })
  }

  test('a reference that names nothing is refused naming its property', async () => {
    let refused = await assertRejects(
      async () =>
        await (await make()).apply([{
          entity: { eid: target },
          link: { to: 'a name' },
        }]),
      Refused,
    )
    equal(
      [refused.message, refused.comp, refused.prop],
      [
        `link.to takes an entity's id or name: ${unnamed('a name')}`,
        'link',
        'to',
      ],
    )
  })

  test('actor aliases resolve before stamps and a missing actor is refused', async () => {
    let g = await make()
    let out = await g.apply([{
      entity: { eid: '$actor' },
      doc: { title: 'Writer' },
      $actor: { by: '$actor' },
    }])
    equal((out[0].created as Comp).by, out[0].entity.eid)
    await assertRejects(
      async () =>
        await g.apply([{
          entity: { eid: 'record' },
          trigger: {},
          $actor: { by: 'server' },
        }]),
      Refused,
    )
    ok(!(await g.get(['record'])).length)
  })

  // A browser's door names the person and, when it knows none, no instrument.
  let unaided = await make()
  await unaided.apply([{ entity: { eid: target }, doc: { title: 'Ada' } }])

  test('an actor with no instrument stamps who wrote it', async () => {
    let [out] = await unaided.apply([{
      entity: { eid: 'note' },
      doc: { title: 'said' },
      $actor: { by: target, via: undefined },
    }])
    equal((out.created as Comp).by, target)
  })

  test('a reference written as the entity it names stores its eid', async () => {
    let g = await make()
    await g.apply([
      { entity: { eid: target }, doc: { title: 'Ada' } },
      { entity: { eid: 'note' }, link: { to: { eid: target } } },
    ])
    equal((await g.get(['note']))[0].link, { to: target })
  })

  test('stamps follow numeric timestamp declarations', async () => {
    let vocab = loadVocab({
      $defs: {
        item: { component: true, properties: { n: { type: 'number' } } },
        created: {
          component: true,
          properties: { at: { type: 'number', stamped: true } },
        },
        updated: {
          component: true,
          properties: { at: { type: 'number', stamped: true } },
        },
      },
    })
    let g = graph({ vocab, storage: await store(vocab) })
    let now = '2026-10-12T12:00:00.000Z'
    let [created] = await g.apply(
      [{ entity: { eid: 'item' }, item: { n: 1 } }],
      {
        now,
      },
    )
    equal((created.created as Comp).at, Date.parse(now))
    let [updated] = await g.apply(
      [{ entity: { eid: 'item' }, item: { n: 2 } }],
      {
        now,
      },
    )
    equal((updated.updated as Comp).at, Date.parse(now))
  })
})
