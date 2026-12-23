import { equal, test } from '@yaks/testing'
import { verify } from '@yaks/platform/token'
import { type LookDirectory, lookFor } from './look.ts'
import type { Action } from '@yaks/admin/action'
import type { Env } from './env.ts'

let ADMIN = crypto.randomUUID(), JEFF = crypto.randomUUID()
let BOT = crypto.randomUUID()
let env = { SESSION_SECRET: 'look-secret' } as Env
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

let records: Action[] = []
let record =
  (wrote: boolean) => (_write: unknown, _who: unknown, a: Action) => {
    records.push(a)
    return Promise.resolve(wrote)
  }

test('the admin bot looks as the platform owner, recorded before it is sealed', async () => {
  records = []
  let looked = await lookFor(env, dir(), ADMIN, record(true))
  equal(looked?.person, JEFF)
  equal(records, [{ operation: 'look', target: JEFF }])
  let claims = await verify(looked!.token, env.SESSION_SECRET!)
  equal([claims?.person, claims?.look, claims?.render], [JEFF, ADMIN, true])
  equal(claims!.exp - Date.now() / 1000 <= 600, true)
})

test('a look nobody can record, asked by anyone else or with no single owner, is not sealed', async () => {
  records = []
  equal(await lookFor(env, dir(), ADMIN, record(false)), null)
  equal(await lookFor(env, dir(), JEFF, record(true)), null)
  equal(await lookFor(env, dir([ADMIN, BOT]), ADMIN, record(true)), null)
  let other = crypto.randomUUID()
  equal(await lookFor(env, dir([JEFF, other]), ADMIN, record(true)), null)
  equal(records.length, 1)
})
