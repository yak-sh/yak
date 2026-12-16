import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools/result'
import { goSteps } from './operator-go-step.ts'
import { alreadyShown, destination, goPath, goUrl } from './operator-go.ts'

test('the first successful navigation of a turn travels on its live step', () => {
  let session = mint(), input = mint(), task = mint()
  let rows: Bundle[] = []
  let add = (eid: string, parts: Partial<Bundle>) =>
    rows.push({
      entity: { eid },
      entry: { session, seq: rows.length + 1 },
      ...parts,
    })
  let called = (name: string, args: object, refused = false) => {
    let call = mint()
    add(call, { call: { to: toolEid(name), args } })
    add(mint(), { result: { call }, ...refused ? { refusal: {} } : {} })
  }
  add(input, { intake: {} })
  called('go_to', { kind: 'entity', entity: task }, true)
  called('app_new', { slug: 'recipes' })
  let since = rows.length
  called('go_to', { kind: 'entity', entity: task })
  equal(goSteps(rows, 0, 'club'), [{
    turn: input,
    at: session + ':' + since,
    to: { kind: 'app', app: 'recipes' },
    following: 'started',
  }])
  equal(goSteps(rows, since, 'club'), [])
  let next = mint()
  add(next, { intake: {} })
  called('go_to', { kind: 'entity', entity: task })
  equal(goSteps(rows, since, 'club')[0]?.turn, next)
})

test('navigation addresses are composed from typed platform destinations', () => {
  let task = mint()
  equal(destination({ kind: 'app', app: '//elsewhere.test' }), undefined)
  equal(destination({ kind: 'manage', tab: '../other' }), undefined)
  equal(
    goPath({ kind: 'entity', entity: task }, 'club'),
    '/club/tasks?item=' + task,
  )
  equal(
    goPath({ kind: 'manage', tab: 'people' }, 'club'),
    '/manage/club/people',
  )
  equal(
    goPath(destination({ kind: 'manage', tab: 'invite' })!, 'club'),
    '/manage/account/invite',
  )
  equal(
    goPath({ kind: 'chat', app: 'recipes' }, 'club', task),
    '/club/operator?app=recipes',
  )
})

test("a view of the app the panel sits in opens in that app; any other opens the platform's page", () => {
  let home = { app: 'dice', at: 'https://jeff.yaks.app/dice/' }
  let at = (to: Parameters<typeof goUrl>[0], phone = false, inApp = true) =>
    goUrl(
      to,
      'jeff',
      'https://yaks.app/',
      undefined,
      phone,
      inApp ? home : undefined,
    ).href
  equal(
    [
      at({ kind: 'app', app: 'dice' }),
      at({ kind: 'app', app: 'dice' }, true),
      at({ kind: 'app', app: 'notes' }),
      at({ kind: 'chat', app: 'dice' }),
      at({ kind: 'app', app: 'dice' }, true, false),
    ],
    [
      'https://jeff.yaks.app/dice/',
      'https://jeff.yaks.app/dice/',
      'https://yaks.app/jeff/operator?app=notes',
      'https://yaks.app/jeff/operator?app=dice',
      'https://yaks.app/jeff/operator?app=dice#app',
    ],
  )
})

test('a destination the person already sees is no offer', () => {
  let here = goUrl({ kind: 'manage', tab: 'apps' }, 'jeff', 'https://yaks.app/')
    .href
  let offered = (
    to: Parameters<typeof goUrl>[0],
    page?: string,
    app?: string,
  ) => alreadyShown(to, goUrl(to, 'jeff', 'https://yaks.app/'), page, app)
  equal(
    [
      offered({ kind: 'manage', tab: 'apps' }, here),
      offered({ kind: 'manage', tab: 'people' }, here),
      offered({ kind: 'manage', tab: 'apps' }),
      offered(
        { kind: 'app', app: 'dice' },
        'https://jeff.yaks.app/dice/',
        'dice',
      ),
      offered(
        { kind: 'app', app: 'notes' },
        'https://jeff.yaks.app/dice/',
        'dice',
      ),
      offered(
        { kind: 'chat', app: 'dice' },
        'https://jeff.yaks.app/dice/',
        'dice',
      ),
    ],
    [true, false, false, true, false, false],
  )
})
