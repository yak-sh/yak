// Fixed store compositions survive unrelated app declarations in the isolate.
import { assertStrictEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { shapeOf } from './store-schema.ts'

let fixed = (['directory', 'git', 'app'] as const).map((kind) =>
  [kind, shapeOf(kind, null)] as const
)
for (let i = 0; i < 17; i++) {
  shapeOf(
    'app',
    JSON.stringify({
      $defs: {
        [`cache_item_${i}`]: { properties: { label: { type: 'string' } } },
      },
    }),
  )
}

test('fixed store shapes survive a burst of app vocabularies', () => {
  for (let [kind, held] of fixed) {
    assertStrictEquals(shapeOf(kind, null), held)
  }
})

test('an undeclared app and an empty declaration share one shape', () => {
  assertStrictEquals(shapeOf('app', '{}'), shapeOf('app', null))
  assertStrictEquals(
    shapeOf('app', '{"$defs":{}}'),
    shapeOf('app', null),
  )
})
