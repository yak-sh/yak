import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { day } from '@yaks/ui/relative'
import type { Domain, DomainApp } from './pages.ts'
import { amount } from '@yaks/text/money'

/** What a person asks the space's Operator to begin setting up `domain`. */
export let connectAsk = (
  domain: string,
  nameservers = false,
  account = '',
): string =>
  account
    ? `Connect ${domain.trim()} to this space. It is in my connected ${account} account, so set it up there for me.`
    : nameservers
    ? `Connect ${domain.trim()} to this space`
    : `Connect ${domain.trim()} to this space without changing its nameservers. If you can’t add them for me, show me the records to add at my current DNS provider.`

/** A pending bare domain whose owner keeps DNS at their current provider, named
 * as `at` where they can approve its records there. */
export let pendingRecords = (to?: string | null, at?: string): string =>
  (to ? `Still shows its current site. ` : 'Not live yet. ') +
  (at
    ? `Approve its records at ${at} to connect it.`
    : 'Ask the Operator which records to add where you manage your domain.')

export type Hostname = {
  eid: string
  name: string
  space?: string
  serves: string | null
  to: string | null
  /** how far its setup has come, as last read; `active` serves */
  stage?: string | null
  trashed?: unknown
}

type Order = {
  order: { name: string; renews?: number }
  registered?: { expires?: string }
  refused?: string
  refunded: boolean
}

export type Registration = { expires_at: string | null; auto_renew: boolean }

export let renewal = (
  expires: string | null | undefined,
  due: number | undefined,
  credit: number,
  paid: boolean,
  now: number = Date.now(),
): string => {
  if (expires && Date.parse(expires) <= now) return 'Registration expired.'
  let date = expires ? day(expires, 'UTC') : ''
  let what = paid
    ? 'Renewal covered'
    : due == null
    ? 'Renewal price available closer to renewal'
    : due == 0
    ? 'Renewal included'
    : `${amount(due)} to renew${
      credit > 0 ? ' after your plan credit' : ' at the registrar’s price'
    }`
  return date ? `${what} · due by ${date}` : what
}

/** Join each hostname to its order by name, keeping pending orders visible,
 * and a refused one until its refund lands. A hostname in the trash is listed
 * on the Trash page instead, unless the space bought its name, which it goes
 * on renewing here. */
export let listings = <H extends Hostname, O extends Order>(
  hosts: H[],
  orders: O[],
): {
  name: string
  hostname: H | undefined
  purchase: O | undefined
}[] => {
  let held = new Map(
    orders.filter((r) => r.registered).map((r) => [r.order.name, r]),
  )
  for (let attempt of orders) {
    if (
      !held.has(attempt.order.name) &&
      (!attempt.refused || !attempt.refunded)
    ) {
      held.set(attempt.order.name, attempt)
    }
  }
  let byName = new Map(
    hosts.filter((h) => !h.trashed || held.has(h.name))
      .map((host) => [host.name, host]),
  )
  return [...new Set([...byName.keys(), ...held.keys()])].sort().map((
    name,
  ) => ({
    name,
    hostname: byName.get(name),
    purchase: held.get(name),
  }))
}

/** The line naming the name of a domain still to open where another already
 * does: in its setup step, and on the Domains row of a live name that sends
 * its visitors there. */
export let unopened = (name: string): string => `${name} is not live yet.`

/** The line a name set to send its visitors on to `to` says, on its Domains
 * row and, while it waits, in its setup step. It sends them only once it is
 * `live` and `to` is too (`reached`): until then it shows the place itself.
 * One no record points here (`forwards`: a bare name, which is asked for
 * none) has no request reach us, so nothing sends its visitors anywhere until
 * its nameservers change. */
export let onward = (
  to: string,
  { live, reached, forwards }: {
    live?: boolean
    reached?: boolean
    forwards?: boolean
  } = {},
): string =>
  forwards
    ? `Still shows its current site. It goes to ${to} only once its ` +
      'nameservers change.'
    : !live
    ? `Not live yet. Once it is, it sends visitors to ${to}.`
    : reached
    ? `Sends visitors to ${to}.`
    : unopened(to)

/** The line of a bare name that is not live yet, on its Domains row and in its
 * setup step. No record is asked of its owner, so it names the one thing they
 * do. One sent on to `to` shows what it showed before until then. */
export let unswitched = (to?: string | null): string =>
  to
    ? onward(to, { forwards: true })
    : 'Not live yet. Ask the Operator to connect it: you change only its ' +
      'nameservers, where you bought it.'

/** A row of the Domains page as the directory holds it. `next` is the row of
 * the name it sends its visitors to, where that one is out of the trash: the
 * line says they are sent there only once both names are live.
 *
 * ```ts
 * import { domainDetails } from '@yaks/domains/settings'
 * import { equal } from '@yaks/testing'
 * let row = (name: string, stage: string, to: string | null = null) =>
 *   ({ eid: name, name, serves: 'space', to, stage })
 * let at = (stage: string, www = 'active') =>
 *   domainDetails(
 *     'ada.com',
 *     row('ada.com', stage, 'www.ada.com'),
 *     undefined,
 *     'space',
 *     [],
 *     true,
 *     row('www.ada.com', www),
 *   ).status
 * equal(at('active'), 'Sends visitors to www.ada.com.')
 * equal(at('active', 'pending'), 'www.ada.com is not live yet.')
 * equal(
 *   at('pending'),
 *   'Not live yet. Once it is, it sends visitors to www.ada.com.',
 * )
 * ```
 */
export let domainDetails = (
  name: string,
  host: Hostname | undefined,
  purchase: Order | undefined,
  space: string,
  apps: DomainApp[],
  included: boolean,
  next?: Hostname,
): Domain => {
  if (!purchase?.registered && !host) {
    return {
      name,
      destination: '',
      status: purchase?.refunded
        ? 'Registration failed. Payment refunded.'
        : purchase?.refused
        ? 'Registration failed. Refund pending.'
        : 'Registration in progress.',
    }
  }
  let destination = host?.serves == space
    ? 'space'
    : apps.find((a) => a.eid == host?.serves)?.eid ?? ''
  return {
    name,
    destination,
    canTransfer: !!host && !host.trashed,
    status: host?.trashed
      ? 'Removed. Restore the domain from Trash.'
      : destination && next
      ? onward(next.name, {
        live: host?.stage == 'active',
        reached: next.stage == 'active',
      })
      : undefined,
    canPoint: !!host && !host.trashed && (included || !!destination),
  }
}

/** A move also ends redirects to the old destination. */
export let pointed = (
  space: string,
  host: Hostname,
  serves: string | null,
  siblings: Hostname[],
): Bundle[] => [
  {
    entity: { eid: host.eid },
    hostname: { space, serves, to: null },
    $was: {
      hostname: {
        space: token(host.space),
        serves: token(host.serves),
        to: token(host.to),
      },
      trashed: { at: null },
    },
  },
  ...siblings.filter((row) => row.to == host.name).map((row) => ({
    entity: { eid: row.eid },
    hostname: { to: null },
    $was: { hostname: { to: token(host.name) } },
  })),
]
