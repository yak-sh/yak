// Who a request is from, by each credential it can carry, and which of them
// the admin doors take.
import type { Directory } from '@yaks/platform/directory-client'
import { COOKIE } from '@yaks/platform/cookie'
import { equal, test } from '@yaks/testing'
import { kv } from '../workerd/testing.ts'
import { askingOf } from './asking.ts'
import { type Ledger, ledger, mint } from './grants.ts'
import { sign, verify } from './token.ts'

let SECRET = 'asking-test'
let env = { APEX: 'yaks.app', SESSION_SECRET: SECRET, OAUTH_KV: kv() }
let [ada, gone] = [crypto.randomUUID(), crypto.randomUUID()]
let people = new Set<string>([ada, gone])
let rows = new Map<string, object>()
let dir = {
  hasPerson: (eid: string) => Promise.resolve(people.has(eid)),
  stamp: ({ entities }: { entities: { entity: { eid: string } }[] }) => {
    for (let b of entities) {
      rows.set(b.entity.eid, { ...rows.get(b.entity.eid), ...b })
    }
    return Promise.resolve()
  },
  credential: (eid: string, person: string) =>
    Promise.resolve({
      present: people.has(person),
      row: rows.get(eid) ?? null,
    }),
} as unknown as Directory

// An OAuth token here is `oauth-` and its person's eid.
let { asking, adminWho } = askingOf<typeof env>({
  directory: () => dir,
  sessionAt: async (req) => {
    let token = req.headers.get('cookie')!.split(`${COOKIE}=`)[1]
    let claims = await verify(token, SECRET)
    return claims && people.has(claims.person)
      ? { ...claims, via: 'browser' }
      : null
  },
  unwrapped: (_, token) =>
    Promise.resolve(
      token.startsWith('oauth-') ? { person: token.slice(6), grant: 'g' } : {},
    ),
  granted: (_, __, person) => Promise.resolve(people.has(person) ? {} : null),
})

let credentials = async (person: string) => ({
  session: {
    cookie: `${COOKIE}=${await sign({
      person,
      space: null,
      exp: Math.floor(Date.now() / 1000) + 3600,
    }, SECRET)}`,
  },
  oauth: { authorization: `Bearer oauth-${person}` },
  grant: {
    authorization: `Bearer ${
      (await mint(SECRET, ledger(env.OAUTH_KV, dir) as Ledger, { person }))
        .token
    }`,
  },
})
let hers = await credentials(ada), theirs = await credentials(gone)
people.delete(gone)

let request = (headers: Record<string, string>) =>
  new Request('https://yaks.app/api/fee', { headers })
let who = async (headers: Record<string, string>) => {
  let { who, tried } = await asking(env, request(headers))
  return [who?.person, who?.via, tried]
}
let admin = async (headers: Record<string, string>) =>
  (await adminWho(env, request(headers), () => Promise.resolve('owner'))).role

let unread = [
  { authorization: 'Bearer invalid', ...hers.session },
  { authorization: 'Basic invalid', ...hers.session },
]

test('a session, an OAuth token and a grant each name their person', async () => {
  equal(await who(hers.session), [ada, 'session', true])
  equal(await who(hers.oauth), [ada, 'oauth', true])
  equal(await who(hers.grant), [ada, 'grant', true])
  equal(await who({}), [undefined, undefined, false])
})

test('a bearer nobody holds is refused, never read as the cookie beside it', async () =>
  equal(await who(unread[0]), [undefined, undefined, true]))

test('no credential of a person who is gone names anyone', async () => {
  for (let headers of Object.values(theirs)) {
    equal(await who(headers), [undefined, undefined, true])
  }
})

test('an admin door takes a session or an OAuth token', async () =>
  equal([await admin(hers.session), await admin(hers.oauth)], [
    'owner',
    'owner',
  ]))

test('an admin door takes no grant, no other scheme, and no cookie beside either', async () => {
  for (
    let headers of [
      {},
      hers.grant,
      { ...hers.grant, ...hers.session },
      ...unread,
    ]
  ) {
    equal(await admin(headers), null)
  }
})
