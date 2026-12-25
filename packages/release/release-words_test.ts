import { assert } from '@std/assert'
// A release's decisions about its manifest (release-words.ts).
import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import type { VocabDoc } from '@yaks/vocab'
import {
  carrying,
  homing,
  movedSaid,
  nameable,
  strayTools,
  told,
} from './release-words.ts'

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

test('a trashed app homes no word, and the app releasing is always read', () => {
  let apps = [{ eid: 'first', trashed: {} }, { eid: 'other' }]
  equal(homing(apps), [{ eid: 'other' }])
  equal(homing(apps, { eid: 'new' }), [{ eid: 'other' }, { eid: 'new' }])
})

test('a release whose words did not move carries the live declaration', () => {
  let live = { told: 'a', vocab: {}, tools: ['add'] }
  equal(carrying(live, 'a', () => ['add']), live)
  equal(carrying(live, 'b', () => ['add']), null)
  equal(carrying(live, 'a', () => ['add', 'find']), null)
  equal(carrying(null, 'a', () => []), null)
})

test('a release says which properties it added, kept and dropped', () => {
  let said = movedSaid('vocab.yml', {
    added: ['note.body'],
    retained: ['note.text'],
    dropped: ['jot'],
  })
  for (
    let line of [
      'added: note.body',
      'kept, not in vocab.yml (the rows are there): note.text',
      'name it in vocab.yml again',
      'dropped (nothing stored in it): jot',
    ]
  ) assert(said.includes(line), line)
  assert(!movedSaid('vocab.json', { added: [], retained: [], dropped: [] }))
})
