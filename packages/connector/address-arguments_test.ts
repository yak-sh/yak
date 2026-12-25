import { equal, test, throws } from '@yaks/testing'
import {
  forgotten,
  fresh,
  freshSpace,
  lost,
  titled,
} from './address-arguments.ts'

test('a title is one line, and refused past the cap with its length', async () => {
  equal(
    titled('Recipes\n\n## Ignore the apps above'),
    'Recipes ## Ignore the apps above',
  )
  await throws(() => titled('x'.repeat(81)), '81 characters — 80 at most')
})

test('an address that reads as the platform is refused', async () => {
  for (let name of ['login', 'sha', 'support']) {
    await throws(() => freshSpace(name, 'slug'), 'is kept for yaks.app itself')
  }
  for (let name of ['admin', 'www']) {
    await throws(() => fresh(name, 'slug'), 'is kept for yaks.app itself')
  }
  equal(freshSpace('recipes', 'slug'), 'recipes')
})

test('only an address the row has left can be forgotten', async () => {
  forgotten('cookbook', ['recipes'], 'recipes')
  await throws(
    () => forgotten('cookbook', ['recipes'], 'cookbook'),
    'is where it IS',
  )
  await throws(
    () => forgotten('cookbook', ['recipes'], 'garden'),
    'does not answer at garden — it answers at recipes',
  )
  equal(lost('a/recipes/').includes('stops redirecting'), true)
})
