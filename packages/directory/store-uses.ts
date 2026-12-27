// What a store tells the directory of its use: that its app was used, and the
// retired query spellings its code still sends (./used.ts). Who is asking is
// scoped to each request, so the platform's own work counts as nobody's use.
import { AsyncLocalStorage } from 'node:async_hooks'
import { retiredIn, scheduleRetired, scheduleUse } from './used.ts'

type Scope = {
  kernel: boolean
  administrative: boolean
  observe?: boolean
  maintenance?: boolean
}

/** What a store object lends the receipts of its use. */
export type StoreUsesHost = {
  /** the app the store holds, where it is an app's and the directory is bound */
  app: () => string | null
  /** whether the store is a draft's preview */
  preview: () => boolean
  /** the children and cache a receipt is sent through */
  sender: () => Parameters<typeof scheduleUse>[0]
  /** keeps the object running until work ends */
  keep: (work: Promise<void>) => void
}

/** One store's receipts of its use. */
export type StoreUses = {
  /** runs a request's work as whoever its headers say is asking */
  serving: <T>(request: Request, run: () => T) => T
  /** runs the store's own upkeep, which is nobody's use */
  maintenance: <T>(run: () => T) => T
  /** whether the work under way is an administrator's */
  administrative: () => boolean
  /** whether the work under way is the store's own upkeep */
  maintaining: () => boolean
  /** the app was used; `domain` where its own words or schedules did it,
   * whoever asked */
  used: (domain?: boolean) => void
  /** a query the app's code sent, noted where its spelling is retired */
  spoke: (line: unknown) => void
}

/** The receipts of the store `host` lends. */
export let storeUses = (host: StoreUsesHost): StoreUses => {
  let scopes = new AsyncLocalStorage<Scope>()
  let administrative = () => scopes.getStore()?.administrative ?? false
  let maintaining = () => scopes.getStore()?.maintenance ?? false
  return {
    serving: (request, run) => {
      let says = (name: string) => request.headers.get(`x-yak-${name}`) == '1'
      return scopes.run({
        kernel: says('kernel'),
        administrative: says('administrative'),
        observe: says('observe'),
      }, run)
    },
    maintenance: (run) =>
      scopes.run({
        kernel: true,
        maintenance: true,
        administrative: administrative(),
      }, run),
    administrative,
    maintaining,
    used: (domain = false) => {
      let app = host.app(), scope = scopes.getStore()
      if (
        !app || host.preview() || scope?.maintenance ||
        (!domain && (scope?.administrative || scope?.kernel || scope?.observe))
      ) return
      scheduleUse(host.sender(), app, host.keep)
    },
    // The grammar reads a retired spelling (T-123000). A line that does not
    // parse is the door's to refuse, not this one's.
    spoke: (line) => {
      let app = host.app()
      if (typeof line != 'string' || !app) return
      let old = retiredIn(line)
      if (old.length) scheduleRetired(host.sender(), app, old, host.keep)
    },
  }
}
