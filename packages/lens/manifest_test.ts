// A manifest's steps across deploys: a rollback keeps the newest, and one
// stamped behind a landed step refuses.
import { equal, test, throws } from '@yaks/testing'
import { versions } from './described.ts'
import { lensDocAt, retainedLenses } from './manifest.ts'

let name = 'throwaway/lens-recipes'
let old = {
  $defs: { recipe: { properties: { title: { type: 'string' } } } },
}
let titles = {
  lens: true,
  step: 20261003140000,
  ops: [{ rename: { from: 'recipe.title', to: 'doc.title' } }],
}
let second = {
  $defs: {
    recipe: { properties: {} },
    titles,
    heading_step: {
      lens: true,
      step: 20261004102000,
      ops: [{ rename: { from: 'doc.title', to: 'heading.text' } }],
    },
  },
}

test('a rollback keeps the newest declared step', () => {
  let rollback = retainedLenses(second, old)
  equal(Object.values(versions([lensDocAt(name, rollback)])), [
    20261004102000,
  ])
})

test('a new step stamped behind a landed one refuses', () => {
  throws(() =>
    retainedLenses(second, {
      $defs: {
        ...second.$defs,
        late_branch: { ...titles, step: 20261003150000 },
      },
    })
  )
})
