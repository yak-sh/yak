// Host capabilities used after a directory commit and when admitting chat.
import { admitDirect } from '@yaks/chat'
import type { Lent } from '@yaks/store/lent'
import type { Env } from './env.ts'
import { PLATFORMS } from './chat.ts'
import { childrenOf } from '@yaks/platform/hosted-children'

/** What directory commits can deliver through this Worker's bindings. */
export let directoryDelivery = (
  env: Partial<Env>,
): NonNullable<Lent['directory']> => ({
  host: env,
  purger: env.PURGER,
  ...(env.STORE ? { children: childrenOf(env.STORE) } : {}),
  chat: { user: (via) => PLATFORMS.get(via)?.user, admit: admitDirect },
  get revived() {
    let { BUILDER, CLOCK } = env
    if (!BUILDER) return undefined
    return async (space: string) => {
      let { reviveBuilder } = await import('./build-door.ts')
      await reviveBuilder({ BUILDER, CLOCK }, space)
    }
  },
})
