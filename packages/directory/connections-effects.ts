// The directory's effects for the connections its spaces keep
// (@yaks/connections). Their credentials are in the host's vault, so the host
// does the work where that is, and a run only asks. What the work writes comes
// back and lands with the run's answer, under its claim.
import { type Event, type Handler, type Handlers, patient } from '@yaks/effects'
import type { Bundle, Eid } from '@yaks/graph'
import { unheard } from '@yaks/graph/errors'
import { bindingEffects } from '@yaks/connections/binding-effects'
import { asked, type Ended } from '@yaks/workerd/ended'

/** @yaks/connections' own effects. */
export let CONNECTION_EFFECTS = [
  'integration_install',
  'connection_given',
  'connection_hold_lapse',
  'connection_gone',
  'connection_owner_gone',
  'credential_purged',
  'connection_holds',
] as const

/** The effects @yaks/directory declares that need the vault. */
export let VAULT_EFFECTS = [
  'gmail_poll',
  'collect_mcp_orphans',
  'erase_mcp_credentials',
] as const

/** The effects @yaks/directory declares that bind an app's connections. */
export let BINDING_EFFECTS = [
  'connection_sealed',
  'connection_limited',
  'connection_linked',
  'bind_connections',
] as const

/** An effect a host does for its connections. */
export type ConnectionEffect =
  | typeof CONNECTION_EFFECTS[number]
  | typeof VAULT_EFFECTS[number]

/** What the work came to: what it writes, and how long it waits to run again. */
export type Done = {
  bundles: Bundle[]
  defer?: { ms: number; reason?: string }
}

/** The work a host does for its connections. */
export type Connections = {
  /** do what `effect` owes for `event` */
  connection(effect: ConnectionEffect, event: Event): Promise<Ended<Done>>
  /** give the app `app` its current connections, and take off those `gone` */
  bind(app: Eid, gone: string[]): Promise<Ended>
}

/** What a host lends these effects. */
export type Lent = { connections?: Connections }

let asking = (at: Connections, effect: ConnectionEffect): Handler =>
  patient(async (event, _tx, write, attempt) => {
    let { bundles, defer } = await asked(() => at.connection(effect, event))
    if (bundles.length) await write(bundles)
    if (!defer) return
    if (!attempt?.defer) throw new Error(`${effect} waits only pooled`)
    await attempt.defer(defer.ms, defer.reason)
  }, unheard)

let all = (at: Connections, names: readonly ConnectionEffect[]): Handlers =>
  Object.fromEntries(names.map((name) => [name, asking(at, name)]))

/** @yaks/connections' effects, where a host keeps the vault. */
export let effects = (_host: unknown, { connections }: Lent = {}): Handlers =>
  connections ? all(connections, CONNECTION_EFFECTS) : {}

/** The connection effects @yaks/directory declares. */
export let declared = ({ connections }: Lent): Handlers =>
  connections
    ? {
      ...all(connections, VAULT_EFFECTS),
      ...bindingEffects(async (app, gone) => {
        await asked(() => connections.bind(app, gone))
      }),
    }
    : {}
