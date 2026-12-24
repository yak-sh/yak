// Host capabilities used after a directory commit and when admitting chat.
import { admitDirect } from '@yaks/chat'
import type { Lent } from '@yaks/platform/lent'
import { KERNEL } from '@yaks/platform/meta'
import type { Env } from './env.ts'
import { PLATFORMS } from './chat.ts'
import { letterRows } from './mail.ts'
import { childrenOf } from './machine.ts'
import { meta } from './speaks.ts'

/** What directory commits can deliver through this Worker's bindings. */
export let directoryDelivery = (
  env: Partial<Env>,
): NonNullable<Lent['directory']> => ({
  host: env,
  purger: env.PURGER,
  ...(env.STORE ? { children: childrenOf(env.STORE) } : {}),
  chat: { user: (via) => PLATFORMS.get(via)?.user, admit: admitDirect },
  letters: (letters) =>
    meta(env as Env).apply(letters.flatMap((l) => letterRows(l, env)), KERNEL),
  ownersLeft: async (space, seats) => {
    let { ownersLeft } = await import('./number-voice.ts')
    await ownersLeft(env as Env, space, seats)
  },
  get revived() {
    let { BUILDER, CLOCK } = env
    if (!BUILDER) return undefined
    return async (space: string) => {
      let { reviveBuilder } = await import('./build-door.ts')
      await reviveBuilder({ BUILDER, CLOCK }, space)
    }
  },
  get reseated() {
    if (!env.BUILDER) return undefined
    return async (space: string) => {
      let { reseated } = await import('./build-door.ts')
      await reseated(env as Env, space)
    }
  },
})
