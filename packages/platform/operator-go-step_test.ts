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
  let draft = mint(), other = mint()
  let offered = (
    to: Parameters<typeof goUrl>[0],
    page?: string,
    app?: string,
    shows?: string,
  ) =>
    alreadyShown(
      to,
      goUrl(to, 'jeff', 'https://yaks.app/'),
      page == null ? undefined : { page, ...shows ? { draft: shows } : {} },
      app,
    )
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
      offered(
        { kind: 'draft', app: 'dice', draft },
        'https://jeff.yaks.app/dice/',
        'dice',
      ),
      offered(
        { kind: 'draft', app: 'dice', draft },
        'https://jeff.yaks.app/dice/~k3f9x2ab7q1z/',
        'dice',
        draft,
      ),
      offered(
        { kind: 'draft', app: 'dice', draft },
        'https://jeff.yaks.app/dice/~k3f9x2ab7q1z/',
        'dice',
        other,
      ),
    ],
    [true, false, false, true, false, false, false, true, false],
  )
})

test("a write to a draft offers the draft, opened from the app's page at the page the person is on", () => {
  let session = mint(), input = mint(), draft = mint()
  let rows: Bundle[] = [
    { entity: { eid: input }, entry: { session, seq: 1 }, intake: {} },
  ]
  // A call to app_files and its result as the store keeps it: the answer's
  // bundles under `result`, the draft in the value of one's `output`.
  let files = (args: object) => {
    let call = mint()
    rows.push({
      entity: { eid: call },
      entry: { session, seq: rows.length + 1 },
      call: { to: toolEid('app_files'), args: { app: 'messages', ...args } },
    }, {
      entity: { eid: mint() },
      entry: { session, seq: rows.length + 2 },
      result: {
        call,
        value: {
          result: [{
            entity: { eid: '$said' },
            output: { source: call, value: { draft, path: 'lists.html' } },
          }],
        },
      },
    })
  }
  files({ op: 'read', path: 'lists.html' })
  equal(goSteps(rows, 0, 'locustgrove')[0].to, {
    kind: 'app',
    app: 'messages',
  })
  files({ path: 'lists.html', content: '<h1>Lists</h1>' })
  files({ op: 'patch', path: 'lists.html', find: 'a', replace: 'b' })
  let [go, ...more] = goSteps(rows, 0, 'locustgrove')
  equal([go.to, go.at, more], [
    { kind: 'draft', app: 'messages', draft },
    session + ':5',
    [],
  ])
  let at = 'https://locustgrove.yaks.app/messages/'
  let opened = (here: string) =>
    goUrl(go.to, 'locustgrove', 'https://yaks.app/', undefined, false, {
      app: 'messages',
      at,
      here,
    }).href
  equal(
    [
      opened(at + 'lists/11?sort=new'),
      opened(at + '~k3f9x2ab7q1z/lists/11'),
      opened(at),
    ],
    [
      `https://yaks.app/manage/account/reach/draft-preview?app=messages&draft=${draft}&space=locustgrove&path=lists%2F11%3Fsort%3Dnew`,
      `https://yaks.app/manage/account/reach/draft-preview?app=messages&draft=${draft}&space=locustgrove&path=lists%2F11`,
      `https://yaks.app/manage/account/reach/draft-preview?app=messages&draft=${draft}&space=locustgrove`,
    ],
  )
  equal(
    goPath(go.to, 'locustgrove'),
    goPath({ kind: 'app', app: 'messages' }, 'locustgrove'),
  )
})
