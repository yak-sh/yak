import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import {
  expendable,
  IDLE,
  idleAccounts,
  idleSpaces,
  type Row,
} from './idle-spaces.ts'

let now = Date.parse('2026-10-11T12:00:00Z')
let at = (age: number) => new Date(now - age).toISOString()
let old = { created: { at: at(IDLE) } }
let fixture = (): Row[] => [
  { entity: { eid: 'space' }, space: { slug: 'probe' }, ...old },
  { entity: { eid: 'app' }, app: { space: 'space' }, ...old },
  {
    entity: { eid: 'seat' },
    member: { space: 'space', person: 'bot' },
    ...old,
  },
  { entity: { eid: 'bot' }, email: { address: 'probe@bot.yak.sh' } },
]
let selected = (edit: (rows: Row[]) => void = () => {}) => {
  let rows = fixture()
  edit(rows)
  return idleSpaces(rows, now)
}

test('only an unpublished test space with seven days of recorded inactivity goes', () => {
  assertEquals(selected(), ['space'])
  for (let i of [0, 1, 2]) {
    assertEquals(selected((rows) => rows[i].used = { at: at(IDLE - 1) }), [])
    assertEquals(selected((rows) => delete rows[i].created), [])
  }
  assertEquals(selected((rows) => rows[1].published = { name: 'probe' }), [])
  assertEquals(selected((rows) => rows.splice(2, 1)), ['space'])
  for (let address of ['admin@bot.yak.sh', 'person@example.com', '']) {
    assertEquals(selected((rows) => rows[3].email = { address }), [])
  }
  assertEquals(
    selected((rows) =>
      rows.push({
        entity: { eid: 'human' },
        email: { address: 'person@example.com' },
      }, {
        entity: { eid: 'seat2' },
        member: { space: 'space', person: 'human' },
        ...old,
      })
    ),
    [],
  )
  assertEquals(
    selected((rows) =>
      rows.push({
        entity: { eid: 'grant' },
        grant: { app: 'app', person: 'unknown' },
        ...old,
      })
    ),
    [],
  )
})

test('a space already in the trash is not selected again', () => {
  assertEquals(selected((rows) => rows[0].trashed = { at: at(0) }), [])
})

test('use expires after seven days and missing evidence keeps the space', () => {
  assertEquals(selected((rows) => rows[0].used = { at: at(IDLE) }), ['space'])
  assertEquals(selected((rows) => rows[0].used = {}), [])
  assertEquals(selected((rows) => rows[0].used = { at: at(0) }), [])
})

test('platform and reviewer spaces survive whatever their members', () => {
  assertEquals(
    selected((rows) => rows[0].space = { slug: 'renamed', store: 'yak' }),
    [],
  )
  for (
    let slug of [
      'checks',
      'admin',
      'yourname',
      'claude-review',
      'claude-review-2',
      'grok-review',
      'grok-review-2',
      'chata',
      'chatb',
    ]
  ) assertEquals(selected((rows) => rows[0].space = { slug }), [])
})

let quietly = { created: { at: at(IDLE) } }
let person = (eid: string, address: string, over: Partial<Row> = {}): Row => ({
  entity: { eid },
  person: {},
  email: { address },
  ...quietly,
  ...over,
})
let seat = (space: string, who: string): Row => ({
  entity: { eid: `${space}-${who}` },
  member: { space, person: who },
})
let idled = (...rows: Row[]) => idleAccounts(rows, now)

test('an idle test account goes, and a person or fixture never does', () => {
  assertEquals(
    idled(
      person('bot', 'probe@bot.yak.sh'),
      person('guest', 'roster-guest-1@probe.invalid'),
      person('human', 'person@example.com'),
      person('admin', 'admin@bot.yak.sh'),
      person('demo', 'yourname@bot.yak.sh'),
      person('review', 'claude-review@bot.yak.sh'),
      person('grok', 'grok-review@bot.yak.sh'),
      // The address a platform letter was for is nobody's account.
      { ...person('letter', 'hello@bot.yak.sh'), person: undefined },
    ),
    ['bot', 'guest'],
  )
  assertEquals(expendable('yourname@bot.yak.sh'), false)
  assertEquals(expendable('chata@bot.yak.sh'), false)
})

test('an account in use stays, and missing evidence keeps it', () => {
  let bot = 'probe@bot.yak.sh'
  let recent = { at: at(IDLE - 1) }
  assertEquals(idled(person('bot', bot, { used: recent })), [])
  assertEquals(idled(person('bot', bot, { signed_in: recent })), [])
  assertEquals(idled(person('bot', bot, { created: {} })), [])
})

test('a seat in a standing test space keeps an account, any other seat does not', () => {
  let bot = person('bot', 'probe@bot.yak.sh')
  let human = person('human', 'person@example.com')
  let space = (eid: string, slug: string): Row => ({
    entity: { eid },
    space: { slug },
  })
  assertEquals(idled(bot, space('s', 'probe'), seat('s', 'bot')), [])
  assertEquals(
    idled(
      bot,
      human,
      space('s', 'shared'),
      seat('s', 'bot'),
      seat('s', 'human'),
    ),
    ['bot'],
  )
  assertEquals(idled(bot, space('s', 'yourname'), seat('s', 'bot')), ['bot'])
})
