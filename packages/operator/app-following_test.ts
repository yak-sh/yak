// An Operator's call run outside its own object is followed as its session's
// work: whole in its own space, and as any other assistant's elsewhere.
import { equal, test } from '@yaks/testing'
import type { Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { appFollowing, type FollowingCtx } from './app-following.ts'

test("an Operator's release run elsewhere asks its own store, and only tells another space's", async () => {
  let calls: [string, string, unknown][] = []
  let { followed } = appFollowing<
    Record<PropertyKey, never>,
    FollowingCtx<Record<PropertyKey, never>>
  >((_env, space, _who, to, args) => {
    calls.push([space.eid, to, args.talk])
    return Promise.resolve({ task: 't1', made: true, asks: ['words'] })
  })
  let release = async (space: string) => {
    let ctx: FollowingCtx<Record<PropertyKey, never>> = {
      env: {},
      dir: { writers: () => Promise.resolve(new Map()) },
      person: 'ada',
    }
    let one = followed(ctx, { talk: { session: 's1' } }, 'home')
    let at = {
      space: { eid: space, slug: space } as Space,
      app: { eid: 'site', slug: 'site' } as App,
      who: { person: 'ada', role: 'owner' } as Who,
    }
    await one.title(at)
    return await one.released(at, { message: 'Release' })
  }
  equal((await release('home'))?.includes('task "t1"'), true)
  equal(await release('away'), undefined)
  let talk = { session: 's1' }
  equal(calls, [
    ['home', 'app_work_standing', talk],
    ['home', 'app_work_changed', talk],
    ['away', 'app_work_changed', { agent: 'Operator', conversation: 's1' }],
  ])
})
