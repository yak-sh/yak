// A release's decisions about its manifest (release-words.ts).
import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import type { VocabDoc } from '@yaks/vocab'
import { nameable, strayTools, told } from './release-words.ts'

let lent = (...props: string[]): VocabDoc[] => [{
  $defs: {
    tmux: {
      component: true,
      properties: Object.fromEntries(
        props.map((p) => [p, { type: 'string' }]),
      ),
    },
  },
}]

test('a property a package adds is told at the next release', async () => {
  let say = (docs: VocabDoc[]) => told({}, [], {}, docs)
  equal(await say(lent('pane')), await say(lent('pane')))
  equal(await say(lent('pane')) == await say(lent('pane', 'grew')), false)
})

test('a command may name a word its app borrows', () => {
  equal(nameable(lent(), { book: 'reading-list' }), ['tmux', 'book'])
})

test('a command file apart from the manifest is refused', async () => {
  await strayTools(() => Promise.resolve(false), 'vocab.json')
  await assertRejects(
    () => strayTools((f) => Promise.resolve(f == 'tools.json'), 'vocab.json'),
    Error,
    'tools.json is not read',
  )
})
