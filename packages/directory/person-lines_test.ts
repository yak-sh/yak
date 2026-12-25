import { equal, test } from '@yaks/testing'
import { ACCOUNT, CHAT_LINKS, FRIENDS } from '@yaks/platform/account-rows'
import { appDrafted } from '@yaks/platform/names'
import { connectionsMoved } from '@yaks/connections/connections-page'
import { friendSide } from '@yaks/platform/friend-relationship'
import { allowancesLine, planLine } from '@yaks/selling/payment-rows'
import { personChanges, presenceWatches } from './person-lines.ts'
import { blockers } from '@yaks/connections/blockers'
import { SIDE_SPACES, sideApps } from '@yaks/dashboard/side-rows'
import { spaceApps } from '@yaks/dashboard/space-apps'
import { spaceSettings } from '@yaks/dashboard/space-pages'
import { UPDATE_WAITING } from '@yaks/dashboard/update-waiting'

let lines = [
  ACCOUNT,
  SIDE_SPACES,
  sideApps('one'),
  sideApps('two'),
  spaceApps('one'),
  spaceApps('two'),
  connectionsMoved('one'),
  connectionsMoved('two'),
  appDrafted('this'),
  appDrafted('that'),
]

test("a skin choice refreshes only that person's account", () => {
  let changes = personChanges([
    { entity: { eid: 'ada' }, desk_skin: { name: 'pencil' } },
  ])
  let refreshed = (person: string) =>
    lines.filter((line) =>
      changes.affects(line, new Set(), { owners: new Set(), person })
    )
  equal(refreshed('ada'), [ACCOUNT])
  equal(refreshed('bea'), [])
})

test('a release that closes a draft refreshes its app and space listings', () => {
  let change = personChanges([
    {
      entity: { eid: 'this' },
      app: { source: 'second', version: 2, fence: null },
      last_deploy: {},
    },
    {
      entity: { eid: 'version' },
      deploy: { app: 'this', version: 2, draft: 'taken' },
    },
    { entity: { eid: 'taken' }, tombstone: {} },
  ])
  equal(change.scopedApps, ['this'])
  equal(lines.filter((line) => change.affects(line, new Set(['one']))), [
    sideApps('one'),
    spaceApps('one'),
    connectionsMoved('one'),
    appDrafted('this'),
  ])
})

test('the commit a release is made of refreshes only its app and space listings', () => {
  let change = personChanges([
    { entity: { eid: 'this' }, app: { commit: 'c0ffee', git_slug: 'this' } },
  ])
  equal(change.scopedApps, ['this'])
  equal(lines.filter((line) => change.affects(line, new Set(['one']))), [
    sideApps('one'),
    spaceApps('one'),
    connectionsMoved('one'),
    appDrafted('this'),
  ])
})

test('a deletion alongside a release still refreshes other views', () => {
  let change = personChanges([
    { entity: { eid: 'this' }, app: { version: 2 } },
    {
      entity: { eid: 'version' },
      deploy: { app: 'this', version: 2, draft: 'taken' },
    },
    { entity: { eid: 'taken' }, tombstone: {} },
    { entity: { eid: 'unrelated' }, tombstone: {} },
  ])
  equal(change.affects(SIDE_SPACES, new Set(['one'])), true)
})

test('moving an app refreshes the views that depended on its old address', () => {
  let change = personChanges([
    { entity: { eid: 'this' }, app: { space: 'two', source: 'second' } },
  ])
  equal(change.scopedApps, [])
  equal(
    lines.filter((line) => change.affects(line, new Set())),
    lines.slice(0, -1),
  )
})

test('switching the front page refreshes the settings and app list for that space', () => {
  let change = personChanges([
    { entity: { eid: 'this' }, home: null },
    { entity: { eid: 'that' }, home: {} },
  ])
  equal(change.scopedApps, ['this', 'that'])
  equal(
    [spaceSettings('one'), spaceSettings('two'), ...lines.slice(0, 6)]
      .filter((line) => change.affects(line, new Set(['one']))),
    [spaceSettings('one'), sideApps('one'), spaceApps('one')],
  )
})

test("model spending refreshes only the paying space's payment views", () => {
  let changes = personChanges([
    { entity: { eid: 'call' }, model_reservation: null, cost: { dollars: 1 } },
    {
      entity: { eid: 'one' },
      meter: { models: 2 },
      overage: { spent: 1 },
      trend: {},
    },
  ])
  let allowances = allowancesLine('one'), plan = planLine('one')
  let watching = [
    ...lines,
    FRIENDS,
    UPDATE_WAITING,
    allowances,
    plan,
    allowancesLine('two'),
    planLine('two'),
  ]
  equal(watching.filter((line) => changes.affects(line, new Set())), [
    allowances,
    plan,
  ])
})

test('credential changes refresh Connections and the linked account views', () => {
  let changes = personChanges([
    {
      entity: { eid: 'key' },
      connection: { account: 'ada@mail.test' },
      secret: { name: 'connection:key', value: '[set]' },
    },
  ])
  let scope = { owners: new Set(['ada']), person: 'ada' }
  equal(
    [...lines, CHAT_LINKS].filter((line) =>
      changes.affects(line, new Set(), scope)
    ),
    [connectionsMoved('one'), connectionsMoved('two'), CHAT_LINKS],
  )
  equal(changes.credentials, ['key'])
  equal(
    changes.affects(CHAT_LINKS, new Set(), { ...scope, person: 'bea' }),
    false,
  )
})

test('a vault seal settling refreshes Connections for connection rows', () => {
  let changes = personChanges([
    { entity: { eid: 'key' }, provisional: null },
  ])
  equal(changes.credentials, ['key'])
  equal(changes.affects(connectionsMoved('one'), new Set()), false)
  equal(
    changes.affects(connectionsMoved('one'), new Set(), {
      owners: new Set(['one']),
    }),
    true,
  )
})

test('a presence update refreshes the Friends watches of confirmed friends', async () => {
  let yes = { decided: { verdict: 'approved' } }
  let change = personChanges([
    {
      entity: { eid: 'presence' },
      whereabouts: { person: 'ada', state: 'here' },
    },
  ])
  let affected = await presenceWatches(() => [
    friendSide('ada', 'bea', yes),
    friendSide('bea', 'ada', yes),
    friendSide('ada', 'cy', yes),
  ], change.presence)
  equal(
    ['ada', 'bea', 'cy', 'dee'].filter((person) =>
      affected(FRIENDS, { person })
    ),
    ['bea'],
  )
  equal(affected(SIDE_SPACES, { person: 'bea' }), false)
})

test('a step marked done or a donation grant moves the space’s blockers', () => {
  for (
    let b of [
      { entity: { eid: 'n' }, done: { at: 'now', by: 'ada' } },
      {
        entity: { eid: 'l' },
        donation_loan: { lender: 'one', borrower: 'two' },
      },
    ]
  ) equal(personChanges([b]).affects(blockers('one'), new Set()), true)
})

test('a key given, or refused by its service, moves Connections and blockers', () => {
  for (
    let b of [
      {
        entity: { eid: 'k' },
        secret: { name: 'connection:k', value: '[set]' },
      },
      { entity: { eid: 'k' }, refused: { reason: 'Revoked.' }, answered: null },
      { entity: { eid: 'k' }, answered: {}, refused: null },
    ]
  ) {
    let changes = personChanges([b])
    equal(changes.affects(blockers('one'), new Set()), true)
    equal(changes.affects(connectionsMoved('one'), new Set()), true)
    equal(changes.credentials, ['k'])
  }
})
