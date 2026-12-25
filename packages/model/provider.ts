// A provider as a plugin. A package that serves models exports `./provider`,
// and a host running conversations asks each plugin its config names for the
// models it serves, lending them what only the host has: its connections, the
// person's sign-ins, where generated media is kept and its settings. A plugin
// never says where it runs, and the host never names a provider.

import type { ArtifactStore } from '@yaks/blob'
import type { Clock, Hold, Scope } from '@yaks/fp'
import type { Observe } from '@yaks/outside'
import type { Affordable } from './afford.ts'
import type { Listed, MediaReceipts, Model } from './mod.ts'

/** What a host lends the providers it composes. */
export type Lent = {
  /** the connections every provider shares (a pool the host closes) */
  fetch: typeof fetch
  /** the key the person signed in to `integration` with, if they did */
  key: (integration: string) => Promise<string | undefined>
  /** a fresh key for `integration`, when `stale` stopped working */
  refresh: (integration: string, stale: string) => Promise<string | undefined>
  /** where media a model generates is kept */
  store: ArtifactStore
  /** the host's settings */
  env: (name: string) => string | undefined
  /** a key kept by name (`OPENAI_API_KEY`), from the host's vault, else its
   * settings; read at each use, since it can change while the host runs. A
   * host that lends none keeps its keys in `env`. */
  secret?: (name: string) => string | undefined
  /** where a call's private provider results are kept, so an interrupted
   * call is delivered again without being bought again (a host that keeps
   * none lends none) */
  receipts?: MediaReceipts
  /** who may share a read under way, as @yaks/fp `sharing` takes it: the
   * host's current request or object; a host that lends none shares only
   * finished reads */
  scope?: Scope
  /** keeps work a call leaves behind (a cancel sent once its reply is
   * dropped) alive past its request, as a Worker's `waitUntil` does */
  hold?: Hold
  /** hears how the services a provider calls fare: what it passes
   * @yaks/outside's `call` as its `observe` */
  observe?: Observe
  /** the host's clock, which a retry's pauses pass on; the runtime's where
   * unset */
  clock?: Clock
  /** the directory of the account a local CLI (`runner`, a key of
   * `ACCOUNTS`) signs a request that names none in with, as the host's
   * account picker chooses it; nothing for the CLI's own login. Refused (a
   * `ModelError` coded `limit`) where no account the host offers to runs has
   * room. A host that lends none leaves every request on the CLI's login. */
  signIn?: (runner: string) => Promise<string | undefined>
  /** Read a CLI's private sign-in from the account directory selected by the
   * host. Never available on a host without local accounts. */
  accountFile?: (dir: string, name: string) => Promise<string | undefined>
  /** the long-lived token of the account in `dir` (`account{token}`), which a
   * local CLI signs in with; nothing for the login the CLI keeps there */
  accountToken?: (dir: string) => Promise<string | undefined>
}

/** What a host holds a provider's own calls to ({@link Native}): each is
 * quoted before it is made, held to what the quote affords of what remains,
 * and settled at what it cost. */
export type Spending = {
  /** the most `quote` affords of what remains, held until settled; refused
   * (a `ModelError` coded `limit`) where nothing fits */
  hold: (quote: (remaining: number) => Affordable | null) => Promise<{
    value: Affordable
    settle: (dollars: number, reported: boolean) => Promise<unknown>
  }>
  /** a model answered, as its provider lists it */
  answered?: (name: string, info: Listed) => Promise<void>
  /** a failure that is the host's to hear rather than the caller's, such as
   * the account's own credit spent */
  report?: (error: unknown, model: string) => void
}

/** A provider's own door: one call to a model, as the provider's API takes
 * it, answered with what the model said. */
export type Native = {
  /** whether it answers `model`; a door that doesn't say answers every name */
  serves?: (model: string) => boolean
  run: (
    model: string,
    input: unknown,
    options?: { extraHeaders?: Record<string, string> },
  ) => Promise<unknown>
}

/** A `./provider` facet: the models a plugin serves, keyed by the
 * `provider.name` each serves under, given what the host lends and the
 * plugin's own options from the config. */
export type ProviderFacet = {
  providers?: (
    lent: Lent,
    options: Record<string, unknown>,
  ) => Record<string, Model>
  /** Whether an optional provider is ready to be offered with these options. */
  available?: (options: Record<string, unknown>) => boolean
  /** the hosts those models call with these options: where a host may send a
   * credential it puts in their calls, and nowhere else */
  hosts?: (options: Record<string, unknown>) => string[]
  /** The options to carry when another host runs a single model request. */
  modelOptions?: (
    options: Record<string, unknown>,
    model: string,
  ) => Record<string, unknown>
  /** its own door, each call held to what `spending` affords, for a host
   * that passes a caller's input to the provider as it is */
  native?: (
    lent: Lent,
    options: Record<string, unknown>,
    spending: Spending,
  ) => Native
}
