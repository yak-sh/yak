// What the number tools (@yaks/phone/number-tools) are lent for one caller.
import { near, placesOf } from '@yaks/friends/located'
import type { Numbering } from '@yaks/phone/number-tools'
import type { Who } from '@yaks/platform/caller'
import type { PhoneLine } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { legacySeat, ownerSeats } from '@yaks/platform/owner-seats'
import { platformSpace } from '@yaks/platform/names'
import { manageAt } from '@yaks/platform/routes'
import { requested } from './confirm.ts'
import { reserved } from './model-spend.ts'
import { callbackOf } from './number-door.ts'
import { releaseStatus } from './number-release.ts'
import { searched } from './number-search.ts'
import { binnedNumber, trashedNumber } from './number-trash.ts'
import { claimVoice } from './number-voice.ts'
import { carrier } from './numbers.ts'
import { phones } from './phones.ts'
import { type Ctx, noApp } from './tool.ts'
import { kept } from './whereabouts.ts'

/** The directory's rows and the caller, as the number tools hand them back. */
export type NumberRows = { space: Space; app: App; line: PhoneLine; who: Who }

export let numberHost = (ctx: Ctx): Numbering<NumberRows> => {
  let { env } = ctx
  return {
    ...carrier(env),
    // A getter, since reacquiring a target replaces the caller's directory.
    get directory() {
      return ctx.dir
    },
    person: ctx.person,
    seat: async (space) =>
      legacySeat(await ctx.dir.read(ownerSeats(space.eid))),
    settings: (space) => manageAt(space.slug, 'settings', env),
    pools: platformSpace,
    phones: () => phones(env),
    searched: (via, find) => searched(env, via, find),
    reserved: (space, dollars, order) =>
      reserved(
        env,
        space,
        (left) => dollars <= left ? { dollars } : null,
        order,
        { what: 'texts' },
      ),
    claimVoice: (line, seat) => claimVoice(env, line)(seat),
    callback: (via, own, number) => callbackOf(env, via, own, number),
    near: async () =>
      ctx.person
        ? near(await placesOf(await kept(env), ctx.person))
        : undefined,
    missing: (space, slug, apps) => noApp(ctx, space, slug, apps),
    trash: (line, who) => binnedNumber(env, ctx.dir, line, who),
    confirming: (space, line) =>
      requested(
        env,
        ctx.dir,
        space,
        ctx.person,
        trashedNumber,
        line.eid,
        line,
      ),
    releasing: (line) => releaseStatus(env, line),
  }
}
