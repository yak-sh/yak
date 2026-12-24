// What the Operator tools (@yaks/operator/operator-tools) are lent for one
// caller: this Worker's doors to a space's Operator.
import type { Bundle } from '@yaks/graph'
import { type Operating, working } from '@yaks/operator/operator-tools'
import {
  storeApply,
  storeCall,
  storeHistory,
  storeOpen,
  storeRemove,
  storeSettle,
} from './build-door.ts'
import { type Args, type Ctx, inSpace } from './tool.ts'

export let operatorsHost = (
  ctx: Ctx,
  reported?: Operating['reported'],
): Operating => {
  let { call, activityLink } = ctx
  return {
    person: ctx.person,
    // A getter, since reacquiring a target replaces the caller's directory.
    get directory() {
      return ctx.dir
    },
    space: (args, write) => inSpace(ctx, args, write, true),
    remote: ctx.remote,
    call: async (space, who, to, args) => {
      if (to != 'task_new' && to != 'task_update') {
        return await storeCall(ctx.env, space, who, to, args, {
          talk: ctx.talk,
        })
      }
      // A client with an older tool list says the request with any call.
      let request = args.request ?? ctx.appWork?.words
      let out = await storeCall(ctx.env, space, who, to, {
        ...args,
        ...request ? { request } : {},
      }, { talk: ctx.talk })
      // Their machine keeps the words too.
      if (typeof args.request == 'string') {
        ctx.saying?.(args.request, space.slug)
      }
      await ctx.following?.tasked(space, who, to, args, out as Bundle[])
      return out
    },
    apply: (space, who, rows) => storeApply(ctx.env, space, who, rows),
    read: (space, who, asked) => storeHistory(ctx.env, space, who, asked),
    remove: (space, who, ids) => storeRemove(ctx.env, space, who, ids),
    open: (space, who) => storeOpen(ctx.env, space, who),
    settle: (space, who, ids, reason) =>
      storeSettle(ctx.env, space, who, ids, reason),
    link: call && activityLink
      ? (space, open) => activityLink(call, space, open)
      : undefined,
    reported,
  }
}

/** A tool on the space's tasks and goals, run in its Operator's store. */
export let operatorWork = (
  ctx: Ctx,
  name: string,
  args: Args,
  write: boolean,
): Promise<Bundle[]> => working(operatorsHost(ctx), name, args, write)
