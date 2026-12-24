// Bind the space tools to the caller and the Worker's storage and mail.
import { vouched } from '@yaks/platform/caller'
import { ticket } from '@yaks/directory/erase'
import type { SpaceReach } from '@yaks/directory/space-mutations-tools'
import { refuse } from '@yaks/tools/arguments'
import { attachmentStream } from './attachments.ts'
import { trashSpace, untrashSpace } from './erase.ts'
import { logoed } from './logo.ts'
import { mail } from './mail.ts'
import { payments } from './payments.ts'
import { sellingAt } from './sell.ts'
import { type Ctx, owns, reacquire, renew, spaceBin } from './tool.ts'
import { asCaller } from '@yaks/platform/caller'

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
