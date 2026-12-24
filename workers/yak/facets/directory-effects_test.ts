// The directory's facet names each effect before the module that handles it is
// loaded, so an effect added there and not named here would never run.
import { equal, test } from '@yaks/testing'
import { working } from './directory-effects.ts'
import { owned } from './directory-work.ts'
import type { Options } from './store.ts'

test('the facet names every effect the Worker handles for the directory', () => {
  let bound = { STORE: {}, BUILDER: {}, WIRE: {}, RASTER: {}, BLOBS: {} }
  for (let env of [{}, bound]) {
    let at = { meta: true, env, graph: {} } as unknown as Options['store']
    equal(working(at.env).sort(), Object.keys(owned(at)).sort())
  }
})
