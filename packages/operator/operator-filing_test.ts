// task_list's `.in=` reads one app's work, or the space's, from the store that
// keeps it.
import { equal, test, throws } from '@yaks/testing'
import { listedUnder } from './operator-filing.ts'
import { type Operating, working } from './operator-tools.ts'

let [home, away] = [{ eid: 'h', slug: 'home' }, { eid: 'a', slug: 'away' }]
let at = (space: typeof home, slug: string, guest?: true) => ({
  space,
  app: { slug },
  role: 'owner',
  guest,
})
let reach = [
  at(home, 'recipes'),
  at(away, 'garden'),
  at(away, 'notes'),
  at({ eid: 'x', slug: 'else' }, 'notes', true),
]
let query = (query: string) =>
  listedUnder('task_list', { query }, home, reach).query

test("another space's app is listed by its address", () => {
  equal(query('.a|.b .in=garden'), query('.a|.b&.in=away/garden'))
  equal(
    String(query('.task.status=done&.in=garden')).includes('away/garden'),
    true,
  )
})

test('an app named alone lists its open tasks, and a space named alone is no query', () => {
  equal(String(query('.in=recipes')).startsWith('.task.status=open&'), true)
  equal(query('.in=home'), undefined)
})

test('a name of no app, or of two, is refused with what to write', async () => {
  await throws(async () => await query('.in=nope'), 'Leave .in out')
  await throws(async () => await query('.in=notes'), '.in=<space>/notes')
})

test('a connected list reads the space its .in names', async () => {
  let asked: unknown[] = []
  let host = {
    person: 'p',
    directory: {
      reachable: () => Promise.resolve(reach),
      seats: () =>
        Promise.resolve(
          [home, away].map((space) => ({ space, role: 'owner' })),
        ),
    },
    space: ({ space }: { space?: string }) =>
      Promise.resolve({
        space: space == 'away' ? away : home,
        who: { role: 'owner' },
      }),
    call: (space: typeof home, _: unknown, __: string, args: object) => {
      asked.push([space.slug, (args as { query?: string }).query])
      return Promise.resolve([])
    },
  } as unknown as Operating
  for (let said of ['away', 'away/garden', 'else/notes']) {
    let query = `.task.status=done&.in=${said}`
    await working(host, 'task_list', { query }, false)
  }
  equal(asked.map((a) => (a as string[])[0]), ['away', 'away', 'home'])
  equal((asked[0] as string[])[1], '.task.status=done')
  equal((asked[1] as string[])[1], '.task.status=done&.filed.domain=garden')
})
