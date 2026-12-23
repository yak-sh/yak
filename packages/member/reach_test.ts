import { graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { directoryMembership } from './directory.ts'
import { appStanding, grantNames, reachLine } from './reach.ts'

let vocab = loadVocab({
  $defs: {
    ...directoryMembership,
    space: { component: true, type: 'object' },
    person: { component: true, type: 'object' },
    trashed: { component: true, type: 'object' },
    app: {
      component: true,
      type: 'object',
      properties: { space: { type: 'string', ref: 'entity' } },
    },
  },
})
let g = graph({ storage: ram(vocab), vocab })
let entity = (eid: string) => ({ eid })
await g.apply([
  { entity: entity('person'), person: {} },
  { entity: entity('home'), space: {} },
  { entity: entity('other'), space: {} },
  { entity: entity('invited'), space: {} },
  {
    entity: entity('seat'),
    member: { space: 'home', person: 'person', role: 'editor' },
  },
  {
    entity: entity('pending'),
    invite: { to: 'invited', person: 'person', role: 'owner' },
  },
  { entity: entity('notes'), app: { space: 'home' } },
  { entity: entity('gone'), app: { space: 'home' }, trashed: {} },
  { entity: entity('calendar'), app: { space: 'other' } },
  { entity: entity('contacts'), app: { space: 'other' } },
  { entity: entity('book'), app: { space: 'invited' } },
  {
    entity: entity('grant'),
    grant: { app: 'calendar', person: 'person', access: 'scheduler' },
  },
], { trusted: true })

let reached = async (withGrants: boolean) =>
  (await g.read(reachLine('person', {
    withGrants,
    space: line`.space`,
    app: line`!trashed`,
  }))).map((r) => r.entity.eid).sort()

test('reach reads live apps in accepted spaces, without pending invites', async () => {
  equal(await reached(false), ['home', 'notes', 'seat'])
})

test('reach with app grants reads the granted app but not its siblings', async () => {
  equal(await reached(true), [
    'calendar',
    'grant',
    'home',
    'notes',
    'other',
    'seat',
  ])
})

test('reach preserves named grants and distinguishes a guest from a member', () => {
  let names = grantNames([{
    grant: { app: { eid: 'calendar' }, access: 'scheduler' },
  }])
  equal(appStanding(null, names.get('calendar')), {
    role: 'viewer',
    roles: ['scheduler'],
    guest: true,
  })
  equal(appStanding('owner', names.get('calendar')), { role: 'owner' })
})
