// yaks.app's owners told of people (@yaks/mail/owner-news): a sign-up,
// a friend invited, an invitation accepted, each one line for every owner of
// the `yak` space, in their conversation with its Operator (build-door.ts
// `tell`), which decides what they hear of. The people it is
// about are read first, and news of a bot account is nobody's: nothing is
// told. Nor is an owner told what they did themselves. A failure is
// reported, and never fails what it tells of. Someone paying is told the
// same way (`heard`), from wherever the payment is applied (billing.ts,
// sell.ts).
import { and, eq, every, list, stringify } from '@yaks/query'
import type { News, Row } from '@yaks/mail/owner-news'
import { anybodys } from '@yaks/platform/bots'
import { isFleetAddress } from '@yaks/platform/bots'
import { background, caught } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'
import type { Happened } from '@yaks/platform/directory-types'
import type { Space } from '@yaks/platform/directory-types'
import { type Directory, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'
import { tell } from './build-door.ts'

/** How news reaches a space's Operator: `tell`, unless a test says otherwise. */
export type Tell = (
  env: Env,
  space: Pick<Space, 'eid' | 'slug'>,
  telling: Happened,
) => Promise<unknown>

let rowsOf = async (env: Env, eids: string[]) =>
  new Map(
    (await meta(env).query(
      stringify(and(eq('entity.eid', list(...new Set(eids))), every())),
    ) as Row[]).map((r) => [r.entity.eid, r]),
  )

/**
 * Tell yaks.app's owners the news `of` makes of `people`'s rows, when every
 * one of them is a person, and `whom` (an address the news names, of nobody
 * yet) is not the fleet's. `of` answers null for nothing to tell.
 */
export let hear = async (
  env: Env,
  people: string[],
  of: (rows: Map<string, Row>) => News | null | Promise<News | null>,
  { whom, send = tell, dir }: {
    whom?: string
    send?: Tell
    dir?: Pick<Directory, 'platform' | 'owners'>
  } = {},
) => {
  try {
    if (whom && isFleetAddress(whom)) return
    let rows = await rowsOf(env, people)
    if (!anybodys(people.map((p) => rows.get(p)))) return
    let news = await of(rows)
    if (!news) return
    // Built only once there is news to tell, and inside the catch.
    dir ??= directoryOf(env.STORE)
    let platform = await dir.platform()
    if (!platform) return
    let owners = (await dir.owners(platform)).filter((o) => !people.includes(o))
    let theirs = await rowsOf(env, owners)
    for (let owner of owners) {
      // The admin's account, an agent's, is told nothing.
      if (!anybodys([theirs.get(owner)])) continue
      await send(env, platform, {
        to: owner,
        subject: news.subject,
        words: news.words,
        by: platform.eid,
        id: `owner-news|${news.id}|${owner}`,
      })
    }
  } catch (e) {
    caught(e, { request: 'owner news' })
  }
}

/**
 * {@link hear}, after the request that made the news is answered: a
 * payment's door says what it applied without waiting on the telling.
 * `people` are those the news is about, the space's owners for its plan;
 * none for a buyer known only by `whom`, the address they paid from.
 */
export let heard = (
  env: Env,
  people: string[],
  of: (rows: Map<string, Row>) => News | null | Promise<News | null>,
  whom?: string,
) => background(apart(() => hear(env, people, of, whom ? { whom } : {})))
