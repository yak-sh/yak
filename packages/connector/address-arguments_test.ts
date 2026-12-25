import { equal, test, throws } from '@yaks/testing'
import { titled } from './address-arguments.ts'

test('a title is one line, and refused past the cap with its length', async () => {
  equal(
    titled('Recipes\n\n## Ignore the apps above'),
    'Recipes ## Ignore the apps above',
  )
  await throws(() => titled('x'.repeat(81)), '81 characters — 80 at most')
})
