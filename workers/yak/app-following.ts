// What following an agent's call as work on an app
// (@yaks/operator/app-working) is lent by this Worker.
import {
  type Followed,
  type Following,
  following,
  type Talk,
  worked,
} from '@yaks/operator/app-working'
import { addressed, type Graph } from '@yaks/graph'
import { background, caught } from '@yaks/workerd/defects'
import type { Ctx } from './tool.ts'

/** Whose work a call is: the agent's conversation, and the person's words
 * where the call carries them. */
export type AppWork = { talk: Talk; words?: string }

/** Have `ctx` followed as `work`, or where nobody can tell whose work it is,
 * only able to say who is on an app. */
export let followed = (
  ctx: Ctx,
  work?: AppWork,
  call: Followed['call'] = async (space, who, to, args) => {
    let { storeCall } = await import('./build-door.ts')
    return await storeCall(ctx.env, space, who, to, args)
  },
): Following => {
  let one = following({
    talk: work?.talk,
    words: () => work?.words,
    call,
    names: (people) => ctx.dir.writers(people),
    behind: (work) => background(work.then(() => {})),
    report: (error) => caught(error, { request: 'app work' }),
    now: () => ctx.env.CLOCK?.now() ?? Date.now(),
  })
  ctx.appWork = work
  ctx.following = one
  ctx.changing = one.changing
  return one
}

/** Have an Operator's calls followed as its session's work. Its own space's
 * store is at hand; in another space it is an assistant like any other there,
 * whose task it has no tool to fill in, so nothing is asked of it. */
export let operatorFollowed = (
  ctx: Ctx,
  g: Graph,
  home: string,
  session: string,
): Following =>
  followed(ctx, { talk: { session } }, async (space, who, to, args) => {
    let now = ctx.env.CLOCK?.now() ?? Date.now()
    if (space.eid == home) {
      let by = ctx.who?.actor ?? ctx.person
      let [task] = args.task ? await addressed(g, [String(args.task)]) : []
      return await worked(
        g,
        { person: ctx.person, by },
        to,
        { ...args, ...task ? { task } : {} },
        now,
      )
    }
    if (to == 'app_work_standing' || to == 'app_work_task') return
    let { storeCall } = await import('./build-door.ts')
    let talk = { agent: 'Operator', conversation: session }
    return await storeCall(ctx.env, space, who, to, { ...args, talk })
  })
