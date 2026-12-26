// Give the platform's spend ledger this Worker's directory doors.
import { type Row } from '@yaks/platform/directory-row'
import type { Bundle } from '@yaks/graph'
import type { Namespace } from '@yaks/durable-object/door'
import type { Space } from '@yaks/platform/directory-types'
import {
  charge as counted,
  estimated as estimate,
  expired as sweep,
  type Ledger,
  onHold as held,
  type Paying,
  reservation as lookup,
  reserved as reserve,
  settled as settle,
  spaceNow as current,
  tabbed as tab,
} from '@yaks/billing/model-spend'
import { directoryOf, spaceOf, stamp } from './directory.ts'
import { meta } from './speaks.ts'
import { unpaid } from './refusals.ts'

export { PlanError, receiptEid, TAB } from '@yaks/billing/model-spend'

type Env = { STORE: Namespace }

export let ledger = (env: Env): Ledger => ({
  source: env.STORE,
  query: (line, opts) => meta(env).query(line, opts),
  withBudget: (space) => directoryOf(env.STORE).withBudget(space),
  current: (row: Bundle) => spaceOf(row as unknown as Row),
  unpaid: (refusal) => unpaid(env, refusal),
  write: (mutation) => stamp(env, mutation),
})

export let reservation = (env: Env, call: string) => lookup(ledger(env), call)

export let settled = (
  env: Env,
  call: string,
  dollars: number,
  reported?: boolean,
) => settle(ledger(env), call, dollars, reported)

export let expired = (env: Env, now?: Date) => sweep(ledger(env), now)

export let reserved = <T extends { dollars: number }>(
  env: Env,
  space: Space,
  quote: (remaining: number) => T | null,
  call?: string,
  paying?: Paying,
) => reserve(ledger(env), space, quote, call, paying)

export let tabbed = <T extends { dollars: number }>(
  env: Env,
  space: Space,
  quote: (remaining: number) => T | null,
  call?: string,
  paying?: Paying,
) => tab(ledger(env), space, quote, call, paying)

export let onHold = <T>(
  env: Env,
  space: Space,
  most: number,
  what: Parameters<typeof held>[3],
  work: (spent: (dollars: number) => void) => Promise<T>,
  paying?: Pick<Paying, 'source' | 'person'>,
) => held(ledger(env), space, most, what, work, paying)

export let spaceNow = (env: Env, eid: string) => current(ledger(env), eid)

export let estimated = (env: Env, call: string, dollars: number) =>
  estimate(ledger(env), call, dollars)

export let charge = (
  env: Env,
  ...args: Parameters<typeof counted> extends [Ledger, ...infer Args] ? Args
    : never
) => counted(ledger(env), ...args)
