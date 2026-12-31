// What holding and spending a space's model budget is asked in: who a call is
// for, what its hold records, and the port a host lends to the code that makes
// the call. @yaks/billing answers it over its ledger.
import { type Model, ModelError, type ModelResults, type Price } from './mod.ts'

export let monthOf = (at: Date): string => at.toISOString().slice(0, 7)

/** What a budget reads of the space it holds against; a host passes its own
 * row of one. */
export type Held = { eid: string }

/** How long a model call can run in the isolate that asked it: a hold still
 * open past it outlived its caller, and the hourly sweep releases it
 * (model-spend.ts `expired`). */
export let CALL = 3_600_000

/** Who a model call is for: the visitor whose share of the space's budget it
 * spends, if it is a visitor's, and the person whose work it is, if a person
 * started it (model-spend.ts `Paying`). */
export type Whose = { visitor?: string; person?: string }

export type Kind = 'models' | 'realtime' | 'texts'

/** A model the space's plan doesn't pay for: no smaller hold would change it. */
export class PlanError extends ModelError {}

export type Hold = {
  space: string
  month: string
  dollars: number
  what: Kind
  /** what the dollars buy (@yaks/billing/meter `SOURCES`) */
  source?: string
  /** a visitor's call, held against their share of the budget as well */
  visitor?: boolean
  /** on the app's own key, whose account pays: the receipt is kept and the
   * space's budget is neither asked nor spent */
  own?: boolean
  /** the person whose work it is, for the admin's watching of each person's
   * use (`work_spend`); none for work no person started */
  person?: string
}

/** Who a hold is spent for: what it buys, the source that sells it (a model
 * provider, voice, texts; @yaks/billing/meter `SOURCES`), and the visitor who
 * asked, named by who they are (their person, else their address or
 * transcript); none is a member's. */
export type Paying = {
  what?: Kind
  source?: string
  visitor?: string
  own?: boolean
  /** a text model yaks.app's key pays for, and what it lists per million
   * output tokens, which the free plan caps (@yaks/billing/standing
   * `beyondPlan`) */
  listed?: { model: string; output: number }
  /** the person whose work the call is: the one in the Operator conversation,
   * or the app's caller. None for work no person started (a sweep, an app's
   * own automation). Billing is the space's either way. */
  person?: string
  now?: Date
  /** what the call most likely costs should it end with nothing measured,
   * and the moment past which it can no longer be running: a hold still open
   * then is released, estimated at `likely` ({@link expired}). Without
   * `until` the hold is its owner's to settle, however long that takes. */
  likely?: number
  until?: Date
  /** what the call is, in words for the person whose work it is */
  label?: string
  /** the run it is one part of, where a run makes several calls */
  run?: string
}

/** Whose key an app transcript's call goes on. */
export type Keys = {
  /** the provider on the app's own key, where it connected one: that account
   * pays for a member's call, and the space's budget is neither asked nor
   * spent. A visitor's call never goes on it, so their share bounds it. */
  theirs?: () => Promise<Model | undefined>
  /** yaks.app's key pays for the rest, which the free plan holds to its
   * cheaper models (@yaks/billing/standing `beyondPlan`) */
  capped?: boolean
}

/** A model whose calls are spent from the budget of the space its host
 * names. */
export type Metered = (
  model: Model,
  price?: (name: string) => Promise<Price | undefined>,
  whose?: (req: Parameters<Model>[0]) => Promise<Whose>,
  source?: string,
  results?: ModelResults,
  keys?: Keys,
) => Model

/** {@link Metered}, with the space found by `spaceOf` in the host's directory
 * (@yaks/billing/model-accounting `accounted`, with the host's account). */
export type Accounted<Directory = unknown, Space extends Held = Held> = (
  spaceOf: (dir: Directory) => Promise<Space | null>,
  ...metered: Parameters<Metered>
) => Model

/** A space's model budget, as the code making a call asks of it. */
export type Spending<Space extends Held = Held> = {
  /** the hold already made for `call`, if one was */
  reservation: (
    call: string,
  ) => Promise<Hold & { likely?: number } | undefined>
  /** hold what `quote` says fits of what is left, or refuse the call */
  reserved: <T extends { dollars: number }>(
    space: Space,
    quote: (remaining: number) => T | null,
    call: string,
    paying?: Paying,
  ) => Promise<{ value: T }>
  /** spend `dollars` on `call`, once */
  counted: (
    space: Held,
    call: string,
    dollars: number,
    reported?: boolean,
    whose?: Whose & { source?: string },
  ) => Promise<void>
  /** end `call`'s hold with nothing measured */
  estimated: (call: string, dollars: number) => Promise<boolean>
}
