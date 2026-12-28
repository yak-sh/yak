// The sign-in link (@yaks/identity/link): what a pass is worth and how it ends.
// A letter's one click dies with the code it carries, a standing link lives to
// its expiry unless somebody takes it back, and neither survives a foreign
// secret. Nothing here imports a Cloudflare name, so the whole contract holds
// in plain Deno; the door it hangs on is held through the Worker
// (identity_test.ts).
import { test } from '@yaks/testing'
import { kv } from '../../packages/workerd/testing.ts'
import { line } from '@yaks/query'
import type { Rows } from '@yaks/identity/grants'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { seal } from '@yaks/platform/seal'
import {
  DAYS,
  links,
  MOST,
  onceLink,
  passOf,
  revoke,
  stand,
  whose,
} from '@yaks/identity/link'
import { held } from '../../packages/identity/testing.ts'
import { mac, mint, spend } from '@yaks/identity/signin'
import {
  type RemovalHost,
  removeAddress,
  restorable,
  restoreAddress,
} from '@yaks/identity/address-removal'
import { addressesIn } from '@yaks/identity/addresses'
import { keyed } from '@yaks/key'
import { letterRows } from './mail-host.ts'
import type { Letter } from '@yaks/mail/directory-letter'

let SECRET = 'a probe secret'
let ELSE = 'somebody else’s secret'
let ME = 'me@yaks.app'

// Import and derive both keys once; each link still signs and verifies its
// own payload in the test, including verification under the foreign key.
await seal('link', {}, SECRET)
await seal('link', {}, ELSE)

let [P1, P2] = [crypto.randomUUID(), crypto.randomUUID()]

// The directory's rows in memory, behind the three calls a shelf makes.
let rows = await held(
  [P1, P2].map((eid) => ({ entity: { eid }, person: {} })),
)
let dir: Rows = {
  read: (q) => rows.at.query(q as never),
  stamp: ({ entities }) => rows.at.apply(entities!),
  credential: async (eid, person) => {
    let found = await rows.at.query(line`.entity.eid=${[eid, person]}`)
    let at = (id: string) => found.find((r) => r.entity.eid == id) ?? null
    return {
      owner: at(person),
      present: !!at(person)?.person,
      row: at(eid),
    }
  },
} as Rows

let book = () => links(kv(), dir)!

test('a letter’s link carries the code, and what it was finishing', async () => {
  let url = await onceLink(SECRET, {
    email: ME,
    code: '123456',
    q: 'a=b',
    back: 'https://yaks.app/manage/billing?space=jeff',
  })
  let t = new URL(url).searchParams.get('t')!
  let pass = await passOf(t, SECRET)
  assertEquals(pass?.once?.email, ME)
  assertEquals(pass?.once?.code, '123456')
  // The authorize request in flight rides in the seal, so a leaked link cannot
  // be re-aimed at a stranger's page.
  assertEquals(pass?.once?.q, 'a=b')
  assertEquals(pass?.once?.back, 'https://yaks.app/manage/billing?space=jeff')
  assert(!url.includes('a=b'))
  assertEquals(await passOf(t, ELSE), null)
})

test('following the link spends the code, and nothing spends it twice', async () => {
  let { at } = await held([])
  let code = (await mint(at, SECRET, ME))!
  let t = new URL(await onceLink(SECRET, { email: ME, code })).searchParams
    .get('t')!
  let pass = await passOf(t, SECRET)
  assert(await spend(at, SECRET, pass!.once!.email, pass!.once!.code))
  // The same link again, and the code it was said as: both dead.
  assertEquals(await spend(at, SECRET, ME, code), null)
})

test('a standing link lives to its expiry, and not past it', async () => {
  let now = Date.now()
  let { standing, url } = await stand(SECRET, book(), { person: P1 }, now)
  assertEquals(standing.exp, Math.floor(now / 1000) + DAYS * 86_400)
  assert(url.startsWith('https://yaks.app/login/link?t='))
  assertEquals(
    (await passOf(new URL(url).searchParams.get('t')!, SECRET))?.standing?.id,
    standing.id,
  )
})

test('a standing link needs its row: revoked, expired, or somebody else’s', async () => {
  let shelf = book()
  let now = Date.now()
  let { standing } = await stand(SECRET, shelf, { person: P1, days: 2 }, now)
  assertEquals(await whose(standing, shelf, now), P1)
  // Past its own expiry it opens nothing, row or no row.
  assertEquals(await whose(standing, shelf, now + 3 * 86_400_000), null)
  // A pass naming another person finds no row at all: the person is in the key.
  assertEquals(await whose({ ...standing, person: P2 }, shelf, now), null)
  // Nowhere to write one down is nowhere to take it back from.
  assertEquals(await whose(standing, null, now), null)
  // Revoked by the front of its id, and dead the moment the row goes.
  assertEquals(await revoke(shelf, P1, standing.id.slice(0, 4)), [
    standing.id,
  ])
  assertEquals(await whose(standing, shelf, now), null)
  assertEquals(await revoke(shelf, P1, 'nothing'), [])
})

test('a life outside the ceiling is refused, never clamped', async () => {
  let shelf = book()
  for (let days of [0, -1, MOST + 1]) {
    await assertRejects(() => stand(SECRET, shelf, { person: P1, days }))
  }
  assert((await stand(SECRET, shelf, { person: P1, days: MOST })).standing)
})

test('nothing but a well-formed pass under this secret opens', async () => {
  assertEquals(await passOf('', SECRET), null)
  assertEquals(await passOf('not a token', SECRET), null)
  // Sealed by us, and still not a pass: neither half is whole.
  for (
    let junk of [
      {},
      { once: { email: ME } },
      { standing: { id: 'a', person: 'p1' } },
    ]
  ) assertEquals(await passOf(await seal('link', junk, SECRET), SECRET), null)
  // And a store row is not a link: what it keeps is a mac, never the digits.
  assert((await mac(ME, '123456', SECRET)) != '123456')
  assertEquals(links(kv(), undefined), null)
})

// A person signed in by two emails and a number, who takes the main one off.
let removing = async () => {
  let person = crypto.randomUUID()
  let dir = await held([
    {
      entity: { eid: person },
      person: {},
      email: { address: 'new@x.test' },
      phone: { number: '+12695550142' },
    },
    keyed('signin_email', person, 'old@x.test'),
  ])
  let letters: Letter[] = [], texts: { to: string; words: string }[] = []
  let host: RemovalHost = {
    store: dir.at,
    secret: SECRET,
    env: {},
    letterRows: (l) => (letters.push(l), letterRows(l, {})),
    text: (to, words) => Promise.resolve(!!texts.push({ to, words })),
  }
  let code = (await mint(dir.at, SECRET, 'new@x.test'))!
  let said = await removeAddress(host, person, 'New@x.test')
  let pass = (words: string) =>
    new URL(/https:\S+/.exec(words)![0]).searchParams.get('t')!
  let all = async () =>
    (await addressesIn((q) => dir.at.query(q), person)).map((a) => a.address)
  return { person, dir, host, letters, texts, code, said, pass, all }
}

let took = await removing()
let tookLeft = await took.all()
let tookSpent = await spend(took.dir.at, SECRET, 'new@x.test', took.code)
test('an address taken off ends the code sent to it and tells the ones that remain', () => {
  assertEquals(tookLeft, ['old@x.test', '+12695550142'])
  assertEquals(tookSpent, null)
  assertEquals(took.letters.map((l) => l.to), ['old@x.test'])
  assertEquals(took.texts.map((t) => t.to), ['+12695550142'])
  assert(took.said.startsWith('new@x.test no longer signs you in.'))
})

let undone = await removing()
let undoPass = undone.pass(undone.letters[0].body)
let undoNamed = await restorable(undone.host, undoPass)
let undoOpened = await undone.all()
await restoreAddress(undone.host, undoPass)
let undoBack = await undone.all()
test('the link a remaining address was sent puts it back once, by the press and not the opening', async () => {
  assertEquals(undoNamed, 'new@x.test')
  assertEquals(undoOpened, ['old@x.test', '+12695550142'])
  assertEquals(undoBack, ['new@x.test', 'old@x.test', '+12695550142'])
  await assertRejects(() => restoreAddress(undone.host, undoPass))
  assertEquals(await passOf(undoPass, SECRET), null, 'it signs nobody in')
})

let chained = await removing()
await removeAddress(chained.host, chained.person, 'old@x.test')
test('a link in a mailbox taken off since puts nothing back, and the last address stays', async () => {
  await assertRejects(() =>
    restoreAddress(chained.host, chained.pass(chained.letters[0].body))
  )
  await assertRejects(
    () => removeAddress(chained.host, chained.person, '+12695550142'),
    Error,
    'only address',
  )
  assertEquals(await chained.all(), ['+12695550142'])
  assertEquals(
    await restoreAddress(chained.host, chained.pass(chained.texts[0].words)),
    'new@x.test',
  )
})
