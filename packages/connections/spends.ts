// Which calls of a connected server's tools spend its account's money, as data
// on the integration. Some spend only where what they change is already
// running: a new ad in a live ad group spends, and one in a draft does not. An
// `idle` names the read that tells them apart.

/** A read that shows whether what a call changes is at rest: the row whose id
 * is the call's `of` argument, in what `tool` answers, has one of the values
 * `is` lists. In `args`, `$name` is the call's own argument `name`. */
export type Idle = {
  tool: string
  args: Record<string, unknown>
  of: string
  is: Record<string, unknown[]>
}

/** A call that spends money: a tool, with these arguments where `when` names
 * any and without those `unless` names, and what it does, in the words its
 * person approves. With `idle`, it spends unless that read finds it at rest. */
export type Spend = {
  tool: string
  when?: Record<string, unknown>
  unless?: Record<string, unknown>
  idle?: Idle
  say: string
}

/** What a call of `tool` with `args` spends on, of `spends`; none where it
 * spends nothing.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { spending } from './spends.ts'
 * let start = { tool: 'update', when: { status: 'ACTIVE' }, say: 'Start it' }
 * equal(spending([start], 'update', { status: 'active' }), start)
 * equal(spending([start], 'update', { status: 'PAUSED' }), undefined)
 * let change = { tool: 'update', unless: { status: 'PAUSED' }, say: 'Change it' }
 * equal(spending([change], 'update', { budget: 5 }), change)
 * equal(spending([change], 'update', { status: 'PAUSED' }), undefined)
 * ``` */
export let spending = (
  spends: Spend[],
  tool: string,
  args: Record<string, unknown>,
): Spend | undefined =>
  spends.find((s) =>
    s.tool == tool &&
    Object.entries(s.when ?? {}).every(([k, v]) =>
      String(args[k]).trim().toUpperCase() == String(v).toUpperCase()
    ) &&
    !(s.unless && Object.entries(s.unless).every(([k, v]) => args[k] === v))
  )

/** The arguments of the read an `idle` names, for a call with `args`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { idleArgs } from './spends.ts'
 * let idle = { tool: 'list', args: { ids: '$id', all: true }, of: 'id', is: {} }
 * equal(idleArgs(idle, { id: 'g1' }), { ids: 'g1', all: true })
 * ``` */
export let idleArgs = (
  idle: Idle,
  args: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(idle.args).map(([k, v]) => [
      k,
      typeof v == 'string' && v.startsWith('$') ? args[v.slice(1)] : v,
    ]),
  )

let parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Whether what that read answered (`{data: [row]}`, as JSON text) shows the
 * call's row at rest. Anything it doesn't show is not.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { resting } from './spends.ts'
 * let idle = { tool: 'list', args: {}, of: 'id', is: { status: ['DRAFT'] } }
 * let said = (status: string) => JSON.stringify({ data: [{ id: 'g1', status }] })
 * equal(resting(idle, { id: 'g1' }, said('DRAFT')), true)
 * equal(resting(idle, { id: 'g1' }, said('ACTIVE')), false)
 * equal(resting(idle, { id: 'g2' }, said('DRAFT')), false)
 * equal(resting(idle, { id: 'g1' }, 'try later'), false)
 * ``` */
export let resting = (
  idle: Idle,
  args: Record<string, unknown>,
  text: string,
): boolean => {
  let data = (parsed(text) as { data?: unknown } | null | undefined)?.data
  let row = Array.isArray(data)
    ? data.find((r) => r?.id === args[idle.of])
    : undefined
  return !!row &&
    Object.entries(idle.is).every(([k, v]) => v.includes(row[k]))
}
