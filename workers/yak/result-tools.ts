// Lend a caller's kept results (@yaks/context/result-scope) this Worker's
// admission, stores and outlasting calls.
import {
  type ResultHost,
  resultStore as storeOf,
} from '@yaks/context/result-scope'
import { docs } from '@yaks/context/result-tools-vocab'
import { runs, slots } from '@yaks/context/tools'
import type { Tool } from '@yaks/graph'
import { loadTools } from '@yaks/graph/tools'
import { aimed } from '@yaks/platform/aim'
import { slotted } from '@yaks/vocab/tools'
import { opened } from './anon.ts'
import { resultDoor } from './build-door.ts'
import { resultOf } from '@yaks/connector/outlasted-call'
import { apart, type Args, type Ctx, inSpace, timedFor } from './tool.ts'

export type { ResultHost }

export let resultStore = (ctx: Ctx, args: Args = {}, local?: ResultHost) =>
  storeOf(
    {
      person: ctx.person,
      door: (...asked) => resultDoor(ctx.env, ...asked),
      publicApp: async (args) => (await opened(ctx, args))[0],
      here: async () =>
        ctx.entered?.space.slug ?? (await ctx.dir.narrowedTo())?.slug ??
          (await ctx.dir.own(ctx.person)).slug,
      enter: async (args) => (await inSpace(ctx, args, false, true)).space,
      spaces: () => ctx.dir.spaces(ctx.person),
      apart,
    },
    args,
    local,
  )

/** The result tools as seen by the same caller that retained their answers. */
export let resultTools = (ctx: Ctx, local?: ResultHost): Tool[] =>
  loadTools(
    docs.map(aimed),
    runs(undefined, {
      reach: {
        query: (args, call) =>
          resultStore(ctx, args, local).query(
            String(args.id),
            String(args.query),
            call,
          ),
        wait: (handle, call) =>
          resultOf(
            ctx.env.OUTLAST,
            ctx.env.SESSION_SECRET,
            handle,
            ctx.person,
            ctx.who,
            call.entity.eid,
            timedFor(ctx, call.entity.eid),
            ctx.env.CLOCK,
          ),
      },
    }),
  ).map((tool) => slotted(tool, slots))
