import { equal, test } from '@yaks/testing'
import { type DraftVocab, unreleased } from './draft-vocab.ts'
import type { Reach } from './store-reach.ts'

let app = (
  slug: string,
  version: number | null,
  role = 'owner',
  guest = false,
) => ({ app: { slug, version, store: slug }, who: { role, guest } }) as Reach

let draft: DraftVocab = {
  doc: {},
  release: { text: 'app_deploy', commands: [] },
  says: (word) => ({ text: word, commands: [], declared: word == 'gift' }),
}

// The app whose draft was read, and whether it speaks for each word.
let meant = async (...where: Reach[]) => {
  let read: string[] = []
  let found = await unreleased(where, ({ app }) => {
    read.push(app.slug)
    return Promise.resolve(draft)
  })
  return [read, ['gift', 'typo'].map((word) => !!found?.says(word))]
}

test('a call means the draft of the app it names, or of the only app never released', async () => {
  equal(await meant(app('new', null)), [['new'], [true, true]])
  equal(await meant(app('live', 2)), [['live'], [true, false]])
  equal(await meant(app('live', 2), app('new', null)), [['new'], [true, true]])
})

test('with several apps never released it asks which, and reads none', async () => {
  equal(await meant(app('a', null), app('b', null)), [[], [true, true]])
})

test('a reader or a guest is told nothing of a draft', async () => {
  equal(await meant(app('new', null, 'viewer')), [[], [false, false]])
  equal(await meant(app('new', null, 'owner', true)), [[], [false, false]])
})

// The refusal report keeps the summary, not the word or the recovery detail.
test('first-release query summaries distinguish draft words from words to check', async () => {
  let found = await unreleased([app('new', null)], () => Promise.resolve(draft))
  equal(
    ['gift', 'typo'].map((word) => {
      let said = found?.says(word)
      return said && found?.summary(said)
    }),
    [
      'The query names a draft-only word. Release the draft with app_deploy, then retry.',
      'The app has no deployed vocabulary for this query. Check the draft vocabulary before deploying.',
    ],
  )
})
