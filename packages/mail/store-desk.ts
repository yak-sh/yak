// Which addresses one app's store may write from (./posting.ts `Desk`), such as
// `ada.cookbook@yaks.app` or one at the app's own domain. The host lends the
// directory its addresses are looked up in and the accounts it sends through.
import { heldBy, type Place } from './mailboxes.ts'
import type { Desk } from './posting.ts'

/** What a store lends its desk. */
export type StoreDeskHost<S extends Place, A extends Place> = {
  /** the app the store holds */
  app: () => string | null
  /** the space that app is in */
  space: () => string | null
  /** where addresses are looked up, if they can be */
  directory: () => Parameters<typeof heldBy<S, A>>[2] | undefined
  naming: () => Parameters<typeof heldBy>[3]
  /** the account a space's letters leave through, and the app it is for */
  account: (space: string) => Promise<
    | { app?: string | null; address: string; connection: string }
    | null
    | undefined
  >
  /** the app's address at a mail domain of its own */
  preferred: (space: string, app: string) => Promise<string | undefined>
  /** whether a letter can leave from an address now */
  sends: (address: string) => Promise<boolean>
}

/** The desk of one app's store, or none while it holds no app or has no
 * directory to ask. */
export let storeDesk =
  <S extends Place, A extends Place>(host: StoreDeskHost<S, A>) =>
  (): Desk | undefined => {
    let app = host.app(), space = host.space(), dir = host.directory()
    if (!app || !dir) return
    return {
      account: async () => {
        let box = space ? await host.account(space) : undefined
        return box?.app == app ? box : undefined
      },
      preferred: async () =>
        space ? await host.preferred(space, app) : undefined,
      holds: (address) => heldBy(address, app, dir, host.naming()),
      sends: async (address) => !!space && await host.sends(address),
    }
  }
