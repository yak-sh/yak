// yaks.app's letters to its members (@yaks/platform/member-letters), lent
// what only the Worker holds: the zone, each member's invite code
// (referral.ts) and the secret their unsubscribe link is sealed with.
import type { Handlers } from '@yaks/effects'
import { letterEffects, unsubscribeLink } from '@yaks/platform/member-letters'
import type { Options } from './store.ts'
import { inStore } from './directory-effects.ts'
import { codeOf } from '@yaks/platform/referral'

export let effects = (_host: unknown, options: Options): Handlers => {
  let at = options.store
  if (!at.meta) return {}
  return letterEffects({
    graph: at.graph,
    env: at.env,
    code: (person) => codeOf(inStore(at), person),
    unsubscribe: (person) => {
      let secret = at.env.SESSION_SECRET
      if (!secret) throw new Error('member letters need SESSION_SECRET')
      return unsubscribeLink(at.env, secret, person)
    },
  })
}
