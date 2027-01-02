// Following a caller's tool calls as work on an app (./app-working.ts), over
// the calls to a space's store a host lends.
import type { AppWork } from '@yaks/connector/outlasted-call'
import { system } from '@yaks/fp'
import { addressed, type Graph } from '@yaks/graph'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import { background, caught } from '@yaks/workerd/defects'
import {
  type Followed,
  type Following,
  following,
  worked,
} from './app-working.ts'

/** The caller whose calls are followed, told what follows them. */
export type FollowingCtx<E> = {
  env: E
  dir: Pick<Directory, 'writers'>
  person: string
  who?: { actor?: string }
  appWork?: AppWork
  following?: Following
  changing?: Following['changing']
}

/** One call of a space's store, as the kernel makes it. */
export type StoreCall<E> = (
  env: E,
  space: Space,
  who: Who,
  to: string,
  args: Record<string, unknown>,
) => Promise<unknown>

export type AppFollowing<C> = {
  /** Have `ctx` followed as `work`, or where nobody can tell whose work it is,
   * only able to say who is on an app. An Operator's call run outside its own
   * object is followed as the work of its session in `home`, its space. */
  followed: (ctx: C, work?: AppWork, home?: string) => Following
  /** Have an Operator's calls followed as its session's work. Its own space's
   * store is at hand; in another space it is an assistant like any other there,
   * whose task it has no tool to fill in, so nothing is asked of it. */
  operatorFollowed: (
    ctx: C,
    g: Graph,
    home: string,
    session: string,
  ) => Following
}

/** Following over the store calls a host lends. */
export let appFollowing = <
  E extends { CLOCK?: { now: () => number } },
  C extends FollowingCtx<E>,
>(storeCall: StoreCall<E>): AppFollowing<C> => {
  let now = (ctx: C) => (ctx.env.CLOCK ?? system).now()
  let follow = (
    ctx: C,
    work: AppWork | undefined,
    call: Followed['call'],
  ): Following => {
    let one = following({
      talk: work?.talk,
      words: () => work?.words,
      call,
      names: (people) => ctx.dir.writers(people),
      behind: (work) => background(work.then(() => {})),
      report: (error) => caught(error, { request: 'app work' }),
      now: () => now(ctx),
    })
    ctx.appWork = work
    ctx.following = one
    ctx.changing = one.changing
    return one
  }
  // An Operator's call about an app in a space that is not its own.
  let away = async (
    ctx: C,
    session: string,
    ...[space, who, to, args]: Parameters<Followed['call']>
  ) => {
    if (to == 'app_work_standing' || to == 'app_work_task') return
    let talk = { agent: 'Operator', conversation: session }
    let out = await storeCall(ctx.env, space, who, to, { ...args, talk })
    // Where its task stands is not answered, so nothing is asked of it.
    return to == 'app_work_changed' ? undefined : out
  }
  return {
    followed: (ctx, work, home) => {
      let session = home && work?.talk && 'session' in work.talk
        ? work.talk.session
        : undefined
      return follow(
        ctx,
        work,
        (...asked) =>
          session && asked[0].eid != home
            ? away(ctx, session, ...asked)
            : storeCall(ctx.env, ...asked),
      )
    },
    operatorFollowed: (ctx, g, home, session) =>
      follow(ctx, { talk: { session } }, async (space, who, to, args) => {
        if (space.eid == home) {
          let at = now(ctx)
          let by = ctx.who?.actor ?? ctx.person
          let [task] = args.task ? await addressed(g, [String(args.task)]) : []
          return await worked(
            g,
            { person: ctx.person, by },
            to,
            { ...args, ...task ? { task } : {} },
            at,
          )
        }
        return await away(ctx, session, space, who, to, args)
      }),
  }
}
