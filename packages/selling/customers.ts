/**
 * `@yaks/selling/customers` — the people an app serves who hold nothing in
 * it: no seat in its space and no grant on it. An app opens a command to them
 * with `floor: "person"` (./app-command.ts `admits`) and answers it itself,
 * checking who owns what it touches; its store stays closed to them.
 *
 * A signed-in person who uses such an app is kept as `app_customer{app,
 * person}` ({@link remember}), so their own assistant can be offered what the
 * app opens to them. The row grants nothing: naming the app reaches the same
 * commands without it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { customerCaller, offeredTo } from '@yaks/selling/customers'
 * let tools = {
 *   order: { description: 'Order', floor: 'person', worker: '/order', input: {} },
 *   notes: { description: 'Notes', query: '.doc', input: {} },
 * } as const
 * let offered = (access: string) =>
 *   Object.keys(offeredTo(tools, customerCaller('eli', access)))
 * equal(offered('private'), ['order'])
 * equal(offered('public'), ['order', 'notes'])
 * ```
 *
 * @module
 */
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import type { Tools } from '@yaks/tools/declared'
import { appReads } from '@yaks/platform/app-authority'
import { admits, type Caller } from '@yaks/connector/app-command'
import type { Ledger } from '@yaks/platform/directory-types'

/** Who used an app, as its door vouched for them. */
export type Using = {
  person: string | null
  role: string | null
  visit?: unknown
  guest?: boolean
  administrative?: boolean
  appToken?: unknown
  service?: unknown
}

/** Whether `who` uses the app `app` as its customer: signed in, as
 * themselves, holding nothing in it. A visitor to a published app's sample,
 * a platform admin, a page's token, a delegated service and the app acting
 * as itself are none of them.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let is = (who: object) =>
 *   isCustomer('shop', { person: 'eli', role: null, ...who })
 * equal(is({}), true)
 * equal(is({ role: 'viewer' }), false)
 * equal(is({ person: null }), false)
 * equal(is({ person: 'shop' }), false)
 * equal(is({ visit: { kept: false } }), false)
 * ``` */
export let isCustomer = <W extends Using>(
  app: string,
  who: W,
): who is W & { person: string } =>
  !!who.person && who.person != app && !who.role && !who.visit &&
  !who.guest && !who.administrative && !who.appToken && !who.service

/** A customer of an app with this `access`, as `admits` reads them. */
export let customerCaller = (
  person: string | null,
  access: unknown,
): Caller => ({
  person,
  role: null,
  reads: appReads(access, { role: null }),
})

/** The commands of `tools` that `who` may run. */
export let offeredTo = (tools: Tools, who: Caller): Tools =>
  Object.fromEntries(
    Object.entries(tools).filter(([, tool]) => admits(tool, who)),
  )

/** Keep that `who` is a customer of `app`, where they are one. `known` is what
 * this host has already kept, so one customer costs one read however often
 * they come back. */
export let remember = async (
  l: Ledger,
  known: Set<string>,
  app: string,
  who: Using,
) => {
  if (!isCustomer(app, who)) return
  let eid = identityEid('app_customer', [app, who.person])
  if (known.has(eid)) return
  let [held] = await l.query(line`.entity.eid=${eid} .app_customer`)
  if (!held) {
    await l.apply([{
      entity: { eid: '$customer' },
      app_customer: { app, person: who.person },
    }])
  }
  if (known.size >= 10_000) known.clear()
  known.add(eid)
}
