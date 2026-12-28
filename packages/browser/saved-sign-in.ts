// The sign-in state a person keeps for a connection between browser runs: at
// most seven days, sealed under one id however often it is saved again.
import { savedId } from './managed-identity.ts'
import type { SignInState } from './site.ts'

/** What a browser keeps sealed: JSON values under ids of their own. */
export type BrowserVault = {
  read<T>(id: string): Promise<T | undefined>
  /** `reused`: kept again under an id that was erased. Without it, an erased
   * id keeps nothing. */
  keep(
    id: string,
    name: string,
    data: unknown,
    how?: { reused?: boolean },
  ): Promise<void>
  erase(ids: string[]): Promise<void>
  lock<T>(id: string, work: () => Promise<T>): Promise<T>
}

/** The saved sign-ins of a vault, each by its revision. */
export type SavedSignIns = {
  /** The state saved, unless it expired. */
  remembered: (revision: string) => Promise<SignInState | undefined>
  /** Save it while `allowed`, answering when it expires. */
  remember: (
    revision: string,
    state: SignInState,
    allowed: () => Promise<boolean>,
  ) => Promise<number | undefined>
  forget: (revision: string) => Promise<void>
}

type Saved = { until: number } & SignInState

let WEEK = 7 * 24 * 60 * 60_000

export let savedSignIns = (
  vault: BrowserVault,
  now: () => number,
): SavedSignIns => {
  let live = async (key: string) => {
    let saved = await vault.read<Saved>(key)
    return { saved, fresh: !!saved && saved.until > now() }
  }
  return {
    remembered: async (revision) => {
      let key = savedId(revision)
      let { saved, fresh } = await live(key)
      if (saved && fresh) {
        let { until: _, ...state } = saved
        return state
      }
      // Read again under the lock: another run may have saved a new one.
      if (saved) {
        await vault.lock(key, async () => {
          let { saved, fresh } = await live(key)
          if (saved && !fresh) await vault.erase([key])
        })
      }
    },
    remember: (revision, state, allowed) => {
      let key = savedId(revision)
      return vault.lock(key, async () => {
        if (!await allowed()) return
        let until = Math.min(
          now() + WEEK,
          ...state.cookies.filter((cookie) => cookie.expires > 0)
            .map((cookie) => cookie.expires * 1000),
        )
        if (until <= now()) return
        await vault.keep(
          key,
          'Managed browser sign-in',
          { until, ...state },
          { reused: true },
        )
        return until
      })
    },
    forget: (revision) => {
      let key = savedId(revision)
      return vault.lock(key, () => vault.erase([key]))
    },
  }
}
