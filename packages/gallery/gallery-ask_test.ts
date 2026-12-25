import { equal, test } from '@yaks/testing'
import { ask } from './gallery-ask.ts'

type Args = Parameters<typeof ask>

let space = { eid: 's1', slug: 'ada' } as Args[1]
let published = { name: 'recipes', version: 1 }
let letters: unknown[] = [], stamped: unknown[] = []
let asking = {
  person: 'ada',
  site: {},
  directory: {
    platform: () => Promise.resolve({ eid: 'meta' }),
    owners: () => Promise.resolve(['ada']),
    nameAt: () => Promise.resolve('Ada'),
  },
  gallery: {
    picture: () => Promise.resolve(true),
    letter: () => {
      letters.push('owner')
      return Promise.resolve(() => [])
    },
    stamp: (body: unknown) => Promise.resolve(void stamped.push(body)),
  },
} as unknown as Args[0]

test('asking for the gallery writes the review letter once', async () => {
  let app = { eid: 'a1', slug: 'recipes', published }
  await ask(asking, space, app as Args[2])
  equal([letters.length, stamped.length], [1, 1])
  let waiting = { ...app, gallery: { askedAt: '2026-01-01' } }
  await ask(asking, space, waiting as Args[2])
  equal([letters.length, stamped.length], [1, 1])
})
