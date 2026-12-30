import { errors } from './app-errors-tool.ts'
import { trackedHit } from './app-hit.ts'
import { equal, test, throws } from '@yaks/testing'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { short } from '@yaks/id'
import { FIXED, FIXING, repair, repairMessages } from './app-recovery.ts'

let space = { slug: 'garden', eid: mint() }
let app = { slug: 'seeds', eid: mint() }
let owner = mint()
let directory = {
  appAt: () => Promise.resolve({ space, app }),
  owners: () => Promise.resolve([owner]),
}
let report = (message: string, version = 1): Bundle => ({
  entity: { eid: mint() },
  error: { version, tags: { request: 'page /seeds' } },
  exception: { value: message },
  during: { app: app.eid, space: space.eid },
})
let reopened: string[] = []
let send = (seen: string[], rows: Bundle[], away = false) =>
  repair(
    space.eid,
    rows,
    directory,
    () => Promise.resolve(false),
    (target, person, ask) => {
      equal([target.eid, person], [space.eid, owner])
      seen.push(ask.options.id)
      return away ? Promise.reject(Error('offline')) : Promise.resolve()
    },
    (_, { eid }) => Promise.resolve(reopened.push(eid)),
  )

test('a failed delivery retries, repeats share work and later releases get a fresh repair', async () => {
  let seen: string[] = []
  let failure = report('failed')
  await throws(() => send(seen, [failure], true), 'offline')
  await send(seen, [failure, report('failed'), report('failed', 2)])
  equal(seen.length, 3)
  equal(seen[0], seen[1])
  equal(seen[1] == seen[2], false)
  let status = async (rows: Bundle[], active: string[]) =>
    (await repairMessages(
      space.eid,
      rows,
      (ids) => Promise.resolve(ids.filter((id) => active.includes(id))),
    )).get(app.eid)
  equal(await status([failure], []), undefined)
  equal(await status([failure], [seen[2]]), undefined)
  equal(await status([failure], [seen[1]]), FIXING)
  let fixed = { ...failure, archived: { reason: 'Fixed by yaks.app' } }
  equal(await status([fixed], []), FIXED)
  equal(await status([report('another issue'), fixed], []), undefined)
})

test('a burst of distinct app failures reaches the Operator in full', async () => {
  let seen: string[] = []
  await send(seen, Array.from({ length: 12 }, (_, i) => report('failure ' + i)))
  equal(new Set(seen).size, 12)
})

test("a failure already asked about still opens its app's task again, once a delivery", async () => {
  let seen: string[] = [], failure = report('again')
  await send(seen, [failure])
  reopened.length = 0
  await send(seen, [failure, report('again')])
  equal([seen.length, reopened], [1, [app.eid]])
})

test('a visitor’s words are retrieved as error evidence, never included in the repair ask', async () => {
  let words = 'Unusual visitor-provided wording'
  let occurrence = report(words)
  await repair(
    space.eid,
    [occurrence],
    directory,
    () => Promise.resolve(false),
    (_, __, { say }) => {
      equal(say.includes(words), false)
      equal(say.includes('app_errors'), true)
      return Promise.resolve()
    },
    () => Promise.resolve(),
  )
  let result = await errors({ app: () => Promise.resolve({ space }) }, {
    archive: () => Promise.resolve(0),
    open: () =>
      Promise.resolve([{
        app,
        hit: trackedHit({ ...occurrence, exception: { value: words } }),
      }]),
    words: () => Promise.resolve([]),
    icon: () => Promise.resolve(undefined),
  }, {})
  equal(result.heard, true)
  equal(result.text.includes(words), true)
})

test('the id a repair names reads its error, whichever repeat came first', async () => {
  let at = (row: Bundle, at: string) => ({
    ...row,
    error: { ...row.error as Comp, at },
  })
  let first = at(report('repeats'), '2026-12-30T06:36:47.202Z')
  let newest = at(report('repeats'), '2026-12-30T06:36:47.387Z')
  let other = at(report('unrelated'), '2026-12-30T06:36:48.000Z')
  let answer = async (error?: string) =>
    (await errors({ app: () => Promise.resolve({ space }) }, {
      archive: () => Promise.resolve(0),
      open: () =>
        Promise.resolve(
          [first, newest, other].map((row) => ({ app, hit: trackedHit(row) })),
        ),
      words: () => Promise.resolve([]),
      icon: () => Promise.resolve(undefined),
    }, { error })).text
  let read = async (error?: string) =>
    (await answer(error)).split('\n').filter((l) => l.startsWith('- '))
  let asked = ''
  await repair(
    space.eid,
    [first, newest],
    directory,
    () => Promise.resolve(false),
    (_, __, { say }) => {
      asked = /error: "(#\w+)"/.exec(say)![1]
      return Promise.resolve()
    },
    () => Promise.resolve(),
  )
  equal(asked, short(first.entity.eid))
  equal((await read()).some((l) => l.includes(asked)), false)
  let lines = await read(asked)
  equal(lines.length, 1)
  equal(lines[0].startsWith(`- ${asked} `), true)
  equal(lines[0].includes('repeats (2 times'), true)
  equal((await answer(asked)).includes('other open errors: 1;'), true)
  equal((await answer()).includes('other open errors'), false)
  equal(await read(short(mint())), [])
})
