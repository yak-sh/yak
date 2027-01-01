// Bind the space tools to the caller and the Worker's storage and mail.
import type { Comp } from '@yaks/graph'
import { vouched } from '@yaks/platform/caller'
import { ticket } from '@yaks/directory/erase'
import type { SpaceReach } from '@yaks/directory/tools'
import { refuse } from '@yaks/tools/arguments'
import { attachmentStream } from './build-door.ts'
import { trashSpace, untrashSpace } from './erase.ts'
import { logoed } from './logo.ts'
import { mail } from './mail-host.ts'
import { payments } from './payments.ts'
import { sellingAt } from './sell.ts'
import { type Ctx, inSpace, owns, reacquire, renew, spaceBin } from './tool.ts'
import { asCaller } from '@yaks/platform/caller'

// How a call that waits for an owner's yes is filed with the space's Operator,
// where another assistant made it. The Operator's doors load this file, so
// they are asked for here.
export let asksOperator = (ctx: Ctx) =>
  ctx.person && !ctx.app
    ? async (space: { slug: string }, tool: string, args: Comp) => {
      let at = await inSpace(ctx, { space: space.slug }, true)
      let { operatorsHost } = await import('./operator-tools.ts')
      return String(await operatorsHost(ctx).call(at.space, at.who, tool, args))
    }
    : undefined

export let spaceToolReach = (
  ctx: Ctx,
  reported: SpaceReach['reported'],
): SpaceReach => ({
  host: ctx.env,
  person: ctx.person,
  caller: asCaller(ctx, 'owner'),
  get dir() {
    return ctx.dir
  },
  own: (args) => owns(ctx, args),
  bin: (args) => spaceBin(ctx, args),
  approved: !!ctx.approved,
  // The Operator's own call asks before it runs.
  ask: ctx.surface == 'operator' ? undefined : asksOperator(ctx),
  minted: async (eid) => {
    renew(ctx)
    let space = await ctx.dir.at(eid)
    if (!space) throw refuse('missing', 'the new space no longer exists')
    return ctx.reopen
      ? (await reacquire(ctx, space, undefined, true)).space
      : space
  },
  reported,
  attachment: (space, id, who) => attachmentStream(ctx.env, space, id, who),
  logo: (space, input, who) =>
    logoed(ctx.env, ctx.dir, space, input, vouched(who)),
  trash: (space, who) => trashSpace(ctx.env, ctx.dir, space, who),
  restore: (space, who) => untrashSpace(ctx.env, ctx.dir, space, who),
  eraseTicket: ctx.env.SESSION_SECRET
    ? (space, forever) =>
      ticket(space, ctx.person, ctx.env.SESSION_SECRET!, forever)
    : undefined,
  mail: mail(ctx.env),
  payments: () => payments(ctx.env),
  selling: () => sellingAt(ctx.env),
})
