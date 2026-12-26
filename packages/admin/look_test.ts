import { equal, test } from '@yaks/testing'
import { verify } from '@yaks/identity/token'
import { type LookDirectory, lookFor, refusal } from './look.ts'
import type { Action } from './action.ts'

let ADMIN = crypto.randomUUID(), JEFF = crypto.randomUUID()
let BOT = crypto.randomUUID()
let env = { SESSION_SECRET: 'look-secret' }
let platform = { eid: crypto.randomUUID(), slug: 'yak' }

let dir = (owners = [ADMIN, JEFF, BOT]) =>
  ({
    platform: () => Promise.resolve(platform),
    owners: () => Promise.resolve(owners),
    known: (p: string) =>
      Promise.resolve({
        email: `${p}@${p == ADMIN || p == BOT ? 'bot.yak.sh' : 'example.com'}`,
      }),
    personAt: () => Promise.resolve(ADMIN),
  }) as unknown as LookDirectory

let write = () => Promise.resolve([])
let records: Action[] = []
let record =
  (wrote: boolean) => (_write: unknown, _who: unknown, a: Action) => {
    records.push(a)
    return Promise.resolve(wrote)
  }

test('the admin bot looks as the platform owner, recorded before it is sealed', async () => {
  records = []
  let looked = await lookFor(env, dir(), ADMIN, write, record(true))
  equal(looked?.person, JEFF)
  equal(records, [{ operation: 'look', target: JEFF }])
  let claims = await verify(looked!.token, env.SESSION_SECRET!)
  equal([claims?.person, claims?.look, claims?.render], [JEFF, ADMIN, true])
  equal(claims!.exp - Date.now() / 1000 <= 600, true)
})

test('a look nobody can record, asked by anyone else or with no single owner, is not sealed', async () => {
  records = []
  equal(await lookFor(env, dir(), ADMIN, write, record(false)), null)
  equal(await lookFor(env, dir(), JEFF, write, record(true)), null)
  equal(await lookFor(env, dir([ADMIN, BOT]), ADMIN, write, record(true)), null)
  let other = crypto.randomUUID()
  equal(
    await lookFor(env, dir([JEFF, other]), ADMIN, write, record(true)),
    null,
  )
  equal(records.length, 1)
})

let owned = {
  space: (slug: string) => Promise.resolve({ slug }),
  role: (space: { slug: string }) =>
    Promise.resolve(space.slug == 'ada' ? 'owner' : 'viewer'),
} as unknown as LookDirectory
let answered = async (url: string, init?: RequestInit) =>
  (await refusal(new Request(url, init), env, owned, JEFF))?.status ?? null

test('a look reads its person\u2019s own pages and is refused everything else', async () => {
  let at = 'https://yaks.app'
  equal(await answered(`${at}/ada`), null)
  equal(await answered(`${at}/manage/ada`, { method: 'HEAD' }), null)
  equal(
    await Promise.all([
      answered(`${at}/ada`, { method: 'POST' }),
      answered(`${at}/ada`, { headers: { upgrade: 'websocket' } }),
      answered(`${at}/bob`),
      answered(`${at}/manage/bob`),
      answered(`${at}/admin`),
      answered(`${at}/login`),
      answered(`${at}/ada?sample=1`),
      answered('https://bob.yaks.app/'),
    ]),
    Array(8).fill(403),
  )
})
