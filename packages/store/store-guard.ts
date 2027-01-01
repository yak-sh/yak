// @yaks/member's guard, with the one writer it is not about taken out.
//
// The guard asks whether the actor may write this app. The platform is not an
// actor: it writes about the app rather than in it, such as the break it noted
// or the mark on a line it served. No client can reach that door (./door.ts
// `storeOf` strips the whole vouch set), and a batch through it carries no
// person to hold a level, so the rule as written would refuse exactly the
// writes the platform must always be able to make.
//
// The rule itself stays @yaks/member's, and so do the floors and paces an app's
// own words declare. Only who it is asked about is the store's.
import type { Actor, Bundle, Plugin } from '@yaks/graph'
import { actorOf } from '@yaks/graph/provenance'
import { type Level, writes } from '@yaks/member'
import { appGuard, type Vouch } from '@yaks/member/app-authority'
import type { Vocab, VocabDoc } from '@yaks/vocab'

/** What a store lends its guard. */
export type StoreGuardHost = {
  /** what the kernel said of an actor (./vouches.ts) */
  authority: (actor: Actor | null | undefined) => Vouch | undefined
  /** the level an app's roles hold */
  roleLevel: (names: string[]) => Level | null | undefined
  /** the grant rows a standing has outlived */
  ignore: (row: Bundle) => boolean
  now: () => number
  /** the names of the app's own commands now */
  commands: () => string[]
  /** whether the batch running now came in at the kernel's door */
  kernel: () => boolean
}

/** The guard one app's store writes under. */
export let storeGuard = (
  app: string,
  vocab: Vocab,
  manifest: VocabDoc,
  host: StoreGuardHost,
): Plugin => {
  let standing = {
    level: (_who: unknown, writer: Actor) => {
      let held = host.authority(writer)
      return (held?.roles ? host.roleLevel(held.roles) : held?.level) ??
        undefined
    },
    holder: (writer: Actor) => {
      let held = host.authority(writer)
      return held?.person && held.roles
        ? { person: held.person, roles: held.roles }
        : held?.passes?.length && !writes(held.level)
        ? { person: held.person, roles: [], passes: held.passes }
        : undefined
    },
    ignore: host.ignore,
    now: host.now,
    commands: host.commands,
  }
  let plugin = appGuard(app, vocab, manifest, standing)
  let guard = plugin.hooks?.precondition
  let visitor = appGuard(app, vocab, manifest, standing, true).hooks
    ?.precondition
  return {
    ...plugin,
    hooks: {
      ...plugin.hooks,
      precondition: (bundles, tx, err, context) =>
        host.kernel() || !guard
          ? bundles
          : host.authority(actorOf(bundles))?.visit && visitor
          ? visitor(bundles, tx, err, context)
          : guard(bundles, tx, err, context),
    },
  }
}
