// Where each person is, roughly (@yaks/member/person-location), kept in the
// directory as `located` rows: what each source last said of one of their
// places. The inputs say it here as they arrive: their own words through
// their Operator's place_set (@yaks/operator/operator-runtime), the billing address of a
// checkout they paid (billing.ts), and their connection when they sign in
// (browser-sessions.ts) and each time they write to their Operator from its
// page (operator-page.ts). Their browser's clock is kept on the person
// when they write from the page. Their phone's area code is read off their
// `phone{number}` as it stands. Only the person and their own Operator read
// any of it.
import {
  type Address,
  billed,
  type Cf,
  heard,
  note,
  noteConnection,
} from '@yaks/friends/located'
import { BROWSER_ZONE } from '@yaks/dashboard/local-time'
import type { Env } from './env.ts'
import { kept } from './whereabouts.ts'

/** Note where a request's connection places its sender now. */
export let connected = async (
  env: Pick<Env, 'STORE'>,
  person: string,
  req: Request & { cf?: Cf },
) => {
  let area = heard(req.cf ?? {})
  let browser = req.headers.get(BROWSER_ZONE) ?? undefined
  if (browser || Object.keys(area).length) {
    await noteConnection(await kept(env), person, area, browser)
  }
}

/** Note the home a person's billing address names. */
export let billedTo = async (
  env: Pick<Env, 'STORE'>,
  person: string,
  address: Address,
) => {
  let area = billed(address)
  if (!Object.keys(area).length) return
  await note(await kept(env), person, {
    kind: 'home',
    source: 'billing',
    ...area,
  })
}
