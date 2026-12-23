// What the number tools (@yaks/platform/number-tools) are lent for one caller.
import { near, placesOf } from '@yaks/platform/located'
import type { Numbering } from '@yaks/platform/number-tools'
import { requested } from './confirm.ts'
import { reserved } from './model-spend.ts'
import { callbackOf } from './number-door.ts'
import { releaseStatus } from './number-release.ts'
import { searched } from './number-search.ts'
import { binnedNumber, trashedNumber } from './number-trash.ts'
import { claimVoice } from './number-voice.ts'
import { carrying } from './numbers.ts'
import { phones } from './phones.ts'
import { type Ctx, noApp } from './tool.ts'
import { kept } from './whereabouts.ts'

export let numberHost = (ctx: Ctx): Numbering => {
  let { env } = ctx
  let { directory: _, ...carrier } = carrying(env)
  return {
    ...carrier,
    // A getter, since reacquiring a target replaces the caller's directory.
    get directory() {
      return ctx.dir
    },
    person: ctx.person,
    site: env,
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
