// Where each person is, roughly (@yaks/member/person-location), kept in the
// directory as `located` rows: what each source last said of one of their
// places. A host says it here as it arrives: their connection when they sign in
// or write to their Operator, and the billing address of a checkout they paid.
// Their browser's clock is kept on the person when they write from a page. Only
// the person and their own Operator read any of it.
import { BROWSER_ZONE } from '@yaks/dashboard/local-time'
import {
  type Address,
  billed,
  type Cf,
  heard,
  note,
  noteConnection,
} from '@yaks/member/person-location'
import type { Kept } from './whereabouts.ts'

/** Notes of where a person is. */
export type Locating<E> = {
  connected: (
    env: E,
    person: string,
    req: Request & { cf?: Cf },
  ) => Promise<void>
  billedTo: (env: E, person: string, address: Address) => Promise<void>
}

/** Notes of where people are, over the directory a host lends. */
export let locatingIn = <E>(
  host: { kept: (env: E) => Promise<Kept> },
): Locating<E> => {
  /** Note where a request's connection places its sender now. */
  let connected = async (
    env: E,
    person: string,
    req: Request & { cf?: Cf },
  ) => {
    let area = heard(req.cf ?? {})
    let browser = req.headers.get(BROWSER_ZONE) ?? undefined
    if (browser || Object.keys(area).length) {
      await noteConnection(await host.kept(env), person, area, browser)
    }
  }

  /** Note the home a person's billing address names. */
  let billedTo = async (
    env: E,
    person: string,
    address: Address,
  ) => {
    let area = billed(address)
    if (!Object.keys(area).length) return
    await note(await host.kept(env), person, {
      kind: 'home',
      source: 'billing',
      ...area,
    })
  }

  return { connected, billedTo }
}
