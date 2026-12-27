import { equal, test, throws } from '@yaks/testing'
import { refusalWords } from '@yaks/tools/errors'
import { loadVocab } from '@yaks/vocab'
import { type RoleReach, runs, type Target } from './app-role-tools.ts'

let vocab = loadVocab([{
  $defs: {
    paper: {
      component: true,
      type: 'object',
      properties: { area: { type: 'string' } },
    },
  },
}])

// role_set over an app whose draft answers `said` of a word it is asked about.
let setting = (said?: string) => {
  let asked: string[] = []
  let target = {
    address: 'ada/garden',
    vocab: () => Promise.resolve(vocab),
    drafted: (word: string) => {
      asked.push(word)
      return Promise.resolve(said ? refusalWords(said) : undefined)
    },
  } as unknown as Target
  let reach: RoleReach = {
    roles: { target: () => Promise.resolve(target), address: String },
  }
  let set = async (query: string) => {
    let args = {
      name: 'grower',
      title: 'Grower',
      level: 'viewer',
      abilities: [{ act: 'read', query }],
    }
    await runs(null, { reach }).role_set(
      { call: { args } } as never,
      {} as never,
    )
  }
  return { asked, set }
}

let drafted = setting('.plants is in the draft.')
let absent = setting()
let shaped = setting('.paper is in the draft.')

test('role_set says what the draft holds of a word the live app lacks', async () => {
  await throws(
    () => drafted.set('.plants'),
    'live vocabulary of ada/garden. .plants is in the draft.',
  )
  equal(drafted.asked, ['plants'])
})

test('role_set names the app it read when no draft answers for the word', () =>
  throws(() => absent.set('.plants'), 'live vocabulary of ada/garden.'))

test('role_set asks the draft nothing about a query it refuses for its shape', async () => {
  await throws(
    () => shaped.set('.paper .limit=1'),
    'without shaping the answer',
  )
  equal(shaped.asked, [])
})
