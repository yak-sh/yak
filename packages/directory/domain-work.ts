// The work ./domains-effects.ts asks of the host holding the keys, for the
// domains people buy (@yaks/domains): its registry is Cloudflare
// Registrar on the platform's account, its graph is the directory's through
// its door, a bought name is attached the way domain_attach attaches one (a
// hostname row and its custom hostname, mail beside it), and the records that
// takes are written into the name's own zone, which is ours, so the person adds
// none. A domain connected by its nameservers
// (@yaks/domains/zone, ./domain-zone.ts) is kept by an hourly sweep here.
// Ownership needs no TXT lookup: we hold the name, and the row is marked
// verified as it is attached. Every other attached domain is looked at daily
// until it is live and weekly after (@yaks/domains/sweep).
//
// A registration still running, or a call Cloudflare or Stripe failed, runs
// again (`retry`) until it ends. An order that can't be registered is
// refunded through the payments provider the host lends, keyed by its
// checkout so it is refunded once; one Cloudflare refused after a live
// payment is also reported, since nothing should have let it be sold.
import { ended } from '@yaks/workerd/ended'
import type { DomainEffect, Domains } from './domains-effects.ts'
import { line } from '@yaks/query'
import {
  fulfil,
  place,
  type Placed,
  type Ports,
  renew,
  Waiting,
} from '@yaks/domains'
import { home } from '@yaks/domains/erasure'
import { keeping } from '@yaks/platform/domain-host'
import {
  choiceOf,
  nextRenewal,
  optedIn,
  prepareRenewal,
  renewalFailed,
  renewalRecovered,
} from '@yaks/domains/renewing'
import type { Directory, Host } from '@yaks/platform/directory-client'
import { waits } from './maintenance.ts'
import type { DomainsHost } from './domains-host.ts'
import {
  creditingAt,
  look,
  registrationOf,
  registryOf,
  renewingAt,
} from './domains.ts'
import { attachOwned, graphOf, zonePorts } from './domain-zone.ts'
import { publishKey } from './domain-links.ts'
import { standby } from './standby.ts'
import { sweeping, type Swept } from '@yaks/domains/sweep'
import { kept } from '@yaks/domains/zone'
import { CallError } from '@yaks/tools/errors'
import { isFleetAddress, isTestAddress } from '@yaks/platform/bots'
import { written } from '@yaks/cloudflare/zones'
import { caught, defect } from '@yaks/workerd/defects'

type Graph = Ports['graph']

let paying =
  (env: DomainsHost, dir: Directory): Ports['paying'] => async (order, eid) => {
    let space = await dir.at(order.space)
    let now = env.CLOCK?.now() ?? Date.now()
    // A space erased or in the trash pays for nothing new; a renewal already
    // paid for still goes through.
    if (!space || space.trashed) {
      let held = (await dir.domainOrders({ eid: order.space }))
        .find((r) => r.eid == eid)
      return !!held?.registered &&
        optedIn(held, 0, held.registered.expires, now)
    }
    let orders = await dir.domainOrders(space)
    let purchase = orders.find((r) => r.eid == eid)
    if (!purchase?.registered) return false
    let terms = await choiceOf(creditingAt(env), space, orders)
    let status = await registrationOf(env, order.name)
    let expires = status?.expires_at ?? purchase.registered.expires
    return optedIn(
      purchase,
      terms.for(purchase, expires),
      expires,
      env.CLOCK?.now() ?? Date.now(),
    )
  }

// The ports @yaks/domains reaches the platform through.
let ports = (env: DomainsHost, graph: Graph, dir: Directory): Ports => ({
  registry: registryOf(env),
  graph,
  paying: paying(env, dir),
  attach: attachOwned(env, graph),
  write: (zone, recs) =>
    written({
      zone,
      token: env.CF_REGISTRAR_TOKEN!,
      api: env.HOSTNAMES_API,
    }, recs),
  refund: async (order) =>
    (await (await env.plans()).refunded({
      key: `domain-refund|${order.checkout}`,
      checkout: order.checkout,
      tags: { domain: order.name, space: order.space },
    })).id,
})

// Runs again in a minute, or as long as a waiting registration asks.
let again = (error: unknown) =>
  Object.assign(
    error instanceof Error ? error : new Error(String(error)),
    error instanceof Waiting ? {} : { retry: { after: 60_000 } },
  )

type Work = Partial<Record<DomainEffect, (eid: string) => Promise<unknown>>>

let working = (env: DomainsHost): Work => {
  let graph = graphOf(env)
  let dir = env.directory()
  let p = ports(env, graph, dir)
  // Every domain is prepared, whichever of them throws; the registrar is told
  // once all are. Each domain's failure is noted for its owners.
  let reconcile = async (eid: string, now = env.CLOCK?.now() ?? Date.now()) => {
    let space = await dir.at(eid)
    if (!space) return
    let orders = (await dir.domainOrders(space)).filter((o) => o.registered)
    let failed = new Set<string>()
    let errors: unknown[] = []
    for (let order of space.trashed ? [] : orders) {
      try {
        await prepareRenewal(renewingAt(env), dir, space, order, now)
      } catch (error) {
        failed.add(order.eid)
        errors.push(error)
      }
    }
    if (!errors.length) {
      try {
        await renew(p, eid, (order) => failed.add(order))
      } catch (error) {
        errors.push(error)
      }
    }
    for (let order of space.trashed ? [] : orders) {
      try {
        if (failed.has(order.eid)) {
          await renewalFailed(renewingAt(env), dir, space, order, now)
          // One throw stops the rest, so only a whole pass clears a domain.
        } else if (!errors.length) await renewalRecovered(dir, order)
      } catch (error) {
        caught(error, { request: 'tell of a domain renewal', space: eid })
      }
    }
    if (!errors.length) return
    for (let error of errors.slice(1)) {
      caught(error, { request: 'annual domain renewals', space: eid })
    }
    throw errors[0]
  }
  // Every domain looked at with nobody looking (@yaks/domains/sweep), by the
  // look every page takes. A platform with no custom hostnames has none.
  let sweeps = !env.CF_ZONE || !env.CF_HOSTNAMES_TOKEN ? {} : sweeping<Host>({
    hosts: async () =>
      (await graph.read(line`.hostname&?verified&?trashed`)).map((row) => ({
        ...row.hostname as Swept,
        verified: row.verified,
        trashed: row.trashed,
      })),
    zones: async () =>
      (await graph.read(line`.domain_zone&!trashed`)).map((row) =>
        (row.domain_zone as { name: string }).name
      ),
    standing: async (name) => {
      let at = await dir.serves(name)
      if (!at || at.host.trashed || at.space.trashed || at.app?.trashed) {
        return null
      }
      return at.host
    },
    look: (host) => look(env, host),
    failed: (error, hostname) =>
      caught(error, { request: 'sweep domains', hostname }),
  })
  let change = async (space: string) => {
    try {
      await reconcile(space)
    } catch (error) {
      caught(error, { request: 'renew_domains', space })
      throw again(error)
    }
  }
  // Domains kept from an erased space, moved to their owner's own space.
  let settle = async () => {
    let owned = async (person: string) =>
      (await home(dir, keeping, person))?.eid
    for (let to of await place(p, owned)) await reconcile(to)
  }
  return {
    ...sweeps,
    place_domains: async () => {
      try {
        await settle()
      } catch (error) {
        caught(error, { request: 'place_domains' })
        throw again(error)
      }
    },
    register_domain: async (eid) => {
      try {
        let done = await fulfil(p, eid)
        if (done.done == 'refunded' && done.order.live) {
          defect(
            new Error(
              `${done.order.name} was paid for and could not be registered ` +
                `(${done.why}); its ${done.order.cents} cents were refunded`,
            ),
            { request: 'register_domain', order: eid },
          )
        }
      } catch (error) {
        // Waiting is the workflow running, not a failure, until it needs a
        // person.
        if (
          !(error instanceof Waiting) ||
          error.registration.state == 'action_required'
        ) {
          caught(error, { request: 'register_domain', order: eid })
        }
        throw again(error)
      }
    },
    renew_transferred_domain: async (eid) => {
      let [row] = await graph.read(
        line`.entity.eid=${eid}&.domain_transfer`,
      )
      let transfer = row?.domain_transfer as
        | { from: string; to: string }
        | undefined
      if (!transfer) return
      // Switch the receiving space off its former choice before enabling the
      // source's new choice, so a transferred name never counts twice.
      await change(transfer.to)
      await change(transfer.from)
    },
    renew_domain_order: async (eid) => {
      let [row] = await graph.read(
        line`.entity.eid=${eid}&.domain_order`,
      )
      if (row?.domain_order) {
        await change((row.domain_order as Placed).space)
      }
    },
    renew_domains: async (eid) => await change(eid),
    // Each connected domain, hourly: its site put on its zone once the
    // nameservers have changed, and a zone left pending 25 days put away
    // with the hostnames its setup wrote, its space's owners told.
    // The copy of the platform's own zone (./standby.ts) is kept beside them.
    keep_domain_zones: async () => {
      try {
        await publishKey(env)
      } catch (error) {
        caught(error, { request: 'publish the domain connect key' })
      }
      try {
        await standby(env)
      } catch (error) {
        caught(error, { request: 'keep a copy of our own zone' })
      }
      let rows = await graph.read(line`.domain_zone&?trashed&?created`)
      if (!rows.length) return
      let tell = async (
        space: string,
        note: { subject: string; body: string },
      ) => {
        let at = await dir.at(space)
        if (!at) return
        for (let person of await dir.owners(at)) {
          let to = await dir.emailAt(person)
          if (!to || isFleetAddress(to) || isTestAddress(to)) continue
          await env.owe(at, { to, person, ...note })
        }
      }
      let now = env.CLOCK?.now() ?? Date.now()
      for (let row of rows) {
        let zone = row.domain_zone as {
          name: string
          space: unknown
          switched?: string
          signed?: string
          unsigned?: string | null
        }
        let space = typeof zone.space == 'string'
          ? zone.space
          : (zone.space as { eid: string }).eid
        try {
          let since = (row.created as { at?: string } | undefined)?.at
          let trashed = !!row.trashed
          let of = {
            eid: row.entity.eid,
            name: zone.name,
            space,
            since,
            trashed,
            switched: zone.switched,
            signed: zone.signed,
            unsigned: zone.unsigned,
          }
          await kept(
            { ...zonePorts(env, graph, space, zone.name), tell },
            of,
            now,
          )
        } catch (error) {
          // An owner may take back the use of their own account.
          if (error instanceof CallError && error.code == 'access') continue
          caught(error, { request: 'keep domain zones', domain: zone.name })
        }
      }
    },
    domain_renewals_due: async () => {
      // A space restored from the trash makes a home with no new member.
      await settle().catch((error) =>
        caught(error, { request: 'place_domains' })
      )
      let due = new Set(
        (await graph.read(nextRenewal)).map((row) =>
          (row.domain_order as Placed).space
        ),
      )
      for (let eid of due) {
        try {
          await reconcile(eid)
        } catch (error) {
          caught(error, { request: 'annual domain renewals', space: eid })
        }
      }
    },
  }
}

/** The directory's domains, kept by the host with their keys
 * (./domains-effects.ts `Domains`). A sweep of names the platform has no custom hostnames for does
 * nothing. */
export let domainWork = (env: DomainsHost): Domains => ({
  domain: (effect, eid) =>
    ended(async () => {
      await working(env)[effect]?.(eid)
    }, waits),
})
