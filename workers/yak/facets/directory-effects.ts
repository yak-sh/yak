// @yaks/directory's own effects, in every store that lists it, and beside them
// in the directory what this Worker still does for it (./directory-work.ts).
// App stores list the package too, so that work is loaded by the first of its
// effects to run, not as a store wakes.
import type { Handlers } from '@yaks/effects'
import { effects as packaged, type Lent } from '@yaks/directory/effects'
import {
  BINDING_EFFECTS,
  VAULT_EFFECTS,
} from '@yaks/directory/connections-effects'
import type { Options } from './store.ts'

/** The effects ./directory-work.ts handles in this environment. */
export let working = (env: Options['store']['env']): string[] => [
  'sign_up',
  'operator_funds',
  'issue_plan_invoice',
  ...env.RASTER && env.BLOBS ? ['app_icon_draw', 'app_splash_draw'] : [],
  ...env.STORE
    ? [
      'make_sample',
      'clear_sample',
      'clear_face_templates',
      ...BINDING_EFFECTS,
      ...VAULT_EFFECTS,
    ]
    : [],
  'delete_retired_files',
  'sweep_install',
  'push_receipts',
  ...env.BUILDER && env.WIRE
    ? [
      'badge_referral_update',
      'chat_dm_arrived',
      'chat_linked',
      'app_feedback',
      'support_reply',
    ]
    : [],
  'support_title',
  'reward_referral',
]

// Its handlers are made once for a store: some share what they are doing
// between runs, as an app's icon is drawn one at a time.
let work = (at: Options['store']): Handlers => {
  let made: Handlers | undefined
  let handlers = async () => {
    let { owned } = await import('./directory-work.ts')
    return made ??= owned(at)
  }
  return Object.fromEntries(
    working(at.env).map((name) => [
      name,
      async (...args: Parameters<Handlers[string]>) =>
        await (await handlers())[name](...args),
    ]),
  )
}

export let effects = (host: unknown, options: Options & Lent): Handlers => ({
  ...packaged(host, options),
  ...options.store?.meta ? work(options.store) : {},
})
