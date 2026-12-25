// Who the confirmation door lets do an act, and what it takes.
import { equal, test } from '@yaks/testing'
import type { Directory } from '@yaks/platform/directory-client'
import { confirmDoor, type Held, type Kind } from './confirm-kind.ts'

let kind: Kind<{ slug: string; kept?: boolean }, object> = {
  kind: 'app',
  find: (_dir, _space, eid) =>
    Promise.resolve(
      eid == 'gone' ? null : { slug: 'shop', kept: eid == 'live' },
    ),
  typed: (t) => t.slug,
  title: (t) => `Erase ${t.slug}?`,
  until: () => '',
  stop: (t) => t.kept ? 'not in the trash' : '',
  lines: () => [],
  press: () => 'Erase',
  act: () => Promise.resolve(''),
}
let dir = {
  space: (slug: string) => Promise.resolve({ eid: slug, slug }),
  role: (_space: unknown, person: string) =>
    Promise.resolve(person == 'owner' ? 'owner' : 'editor'),
} as unknown as Directory

let ticket: Held = { kind: 'app', space: 'ada', target: 'a1', person: 'owner' }

let ask = async (
  { person = 'owner', method = 'POST', target = 'a1', confirm = '' }: {
    person?: string | null
    method?: string
    target?: string
    confirm?: string
  },
  held?: Partial<Held>,
) => {
  let door = await confirmDoor({
    kind,
    env: {},
    dir,
    person,
    slug: 'ada',
    target,
    method,
    token: held ? 'sealed' : '',
    confirm,
    open: () => Promise.resolve({ ...ticket, ...held }),
  })
  return door.to == 'ask'
    ? door.page.status ?? door.page.token ?? 'ask'
    : door.to
}

test('nobody signed in is sent to sign in, ticket or not', async () =>
  equal(await ask({ person: null }, {}), 'sign_in'))

test('anyone but the owner finds nothing, ticket or not', async () => {
  equal(await ask({ person: 'editor', confirm: 'shop' }, {}), 'lost')
  equal(await ask({ target: 'gone', confirm: 'shop' }), 'lost')
})

test('a GET only draws, holding the ticket that is for this press', async () => {
  equal(await ask({ method: 'GET', confirm: 'shop' }, {}), 'sealed')
  equal(await ask({ method: 'GET' }, { target: 'other' }), 'ask')
})

test('a POST acts on its own ticket or the name typed back', async () => {
  equal(await ask({}, {}), 'act')
  equal(await ask({ confirm: ' shop ' }), 'act')
  equal(await ask({ confirm: 'nope' }), 400)
})

test("another act's ticket stands for nothing", async () => {
  for (
    let held of [
      { kind: 'space' },
      { space: 'bob' },
      { target: 'a2' },
      { person: 'other' },
    ]
  ) equal(await ask({}, held), 400)
})

test('what cannot be done yet is not done, ticket and name alike', async () =>
  equal(await ask({ target: 'live', confirm: 'shop' }), 409))
