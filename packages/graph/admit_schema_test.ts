// A schema admission plugin reads a property's declaration from the document
// that owns it, including an extension of a component declared elsewhere.

import { assertEquals, assertRejects } from '@std/assert'
import { loadVocab } from '@yaks/vocab'
import { Refused } from './admit.ts'
import { admitSchema } from './admit_schema.ts'
import { graph } from './graph.ts'
import { graphTests } from './testing.ts'

let moves = loadVocab([
  {
    $defs: {
      move: { component: true, type: 'object', properties: {} },
    },
  },
  {
    $defs: {
      // $ids as `deno task vocab` mints them, one inside another.
      move: {
        $id: 'urn:uuid:4e1c7a2d-9b3f-4f6e-8a5d-0c2b9e7f1a36',
        component: true,
        extends: true,
        properties: {
          reach: {
            $id: 'urn:uuid:8f0d2b6e-3c1a-4b8e-9d1f-2a7c5e4b3f10',
            type: 'number',
            minimum: 0,
            maximum: 3,
            validate: true,
          },
        },
      },
    },
  },
])

let joints = loadVocab({
  $defs: {
    joints: {
      component: true,
      type: 'object',
      properties: {
        nodes: {
          type: 'array',
          validate: true,
          tree: { key: 'id', parent: 'up' },
          items: { type: 'object' },
        },
      },
    },
  },
})

await graphTests(async ({ test, store }) => {
  let moved = graph({
    storage: await store(moves),
    vocab: moves,
    plugins: [admitSchema(moves)],
  })
  await moved.apply([{ entity: { eid: 'move-1' }, move: { reach: 2 } }])
  test('schema admission validates an extension property', async () => {
    await assertRejects(
      async () =>
        await moved.apply([{
          entity: { eid: 'move-1' },
          move: { reach: 4 },
        }]),
      Refused,
    )
  })

  // Which trees are well formed is tree()'s, in admit_schema.ts.
  let nodes = [{ id: 'root' }, { id: 'child', up: 'root' }]
  let jointed = graph({
    storage: await store(joints),
    vocab: joints,
    plugins: [admitSchema(joints)],
  })
  await jointed.apply([{ entity: { eid: 'tree' }, joints: { nodes } }])
  test('schema admission keeps an ordered tree through partial writes', async () => {
    await assertRejects(
      async () =>
        await jointed.apply([{
          entity: { eid: 'tree' },
          joints: { nodes: [{ id: 'child', up: 'root' }, { id: 'root' }] },
        }]),
      Refused,
      'parents must precede',
    )
    assertEquals((await jointed.get(['tree']))[0].joints, { nodes })
  })
})
