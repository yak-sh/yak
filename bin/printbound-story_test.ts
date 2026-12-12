import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { story } from './printbound-story.ts'

test('one idea goes to the writer intact and the complete manuscript comes back in order', async () => {
  let idea = 'A mitten for Nell.\nShe calls her left hand Midge.'
  let draft = await story(({ model, items }) => {
    equal(items.filter((i) => i.kind == 'user'), [{ kind: 'user', text: idea }])
    return Promise.resolve({
      id: 'manuscript',
      model,
      items: [
        { kind: 'assistant', text: 'Midge' },
        { kind: 'assistant', text: '1. Brrr!\n2. “Midge?”' },
      ],
    })
  }, idea)
  equal(draft, 'Midge\n\n1. Brrr!\n2. “Midge?”')
})

test('the writer never hands a cut-off page to the illustrator', async () => {
  await assertRejects(
    () =>
      story(({ model }) =>
        Promise.resolve({
          id: 'partial',
          model,
          items: [{ kind: 'assistant', text: 'Then she' }],
          cut: true,
        }), 'Nell'),
    Error,
    'no complete story',
  )
})
