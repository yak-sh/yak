// The domains of the directory's spaces (@yaks/directory/domains), over this
// Worker's settings, directory, mail and payments.
import type { Kind } from '@yaks/dashboard/confirm-kind'
import * as trash from '@yaks/directory/domain-trash'
import * as zone from '@yaks/directory/domain-zone'
import * as domains from '@yaks/directory/domains'
import * as redirects from '@yaks/directory/redirects'
import type { DomainSettings, DomainsHost } from '@yaks/directory/domains-host'
import { call } from '@yaks/connections'
import { pageOf } from '@yaks/connections/connection-reads'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { directory, fetch, stamp } from './directory.ts'
import { bound, type Env } from './env.ts'
import { domainMail } from './mail-domains.ts'
import { plans } from './payments.ts'
import { keyed } from './platform-keys.ts'
import { excluding, finished, meta } from './speaks.ts'

// What this Worker lends beside its settings.
let lent = (env: Env): Omit<DomainsHost, keyof DomainSettings> => ({
  read: (q) => meta(env).query(q),
  stamp: (mutation, opts) => stamp(env, mutation, opts),
  directory: () => directory(bound(env.DIRECTORY, fetch, env)),
  bunnyKey: async () => (await keyed(env)).BUNNY_DNS_KEY,
  domainConnectKey: async () => (await keyed(env)).DOMAIN_CONNECT_KEY,
  accounts: async (space, integration) =>
    (await (await import('./connections.ts')).ctxOf(env).graph.read(
      line`.connection.owner=${space}&.connection.integration=${integration}&.secret.value&?refused`,
    )).sort((a, b) => Number(!!a.refused) - Number(!!b.refused))
      .map((b) => b.entity.eid),
  through: async (space, connection, req) => {
    let { ctxOf, spaceKeeps } = await import('./connections.ts')
    if (!await spaceKeeps(env, space, connection)) {
      throw new CallError('access', 'This space has no such connection.')
    }
    return await call(ctxOf(env), connection, req)
  },
  connectAt: (space, integration) =>
    `${pageOf(env, space.slug)}#${encodeURIComponent(integration)}`,
  mail: domainMail(env),
  plans: () => plans(env),
  recordEvent: async (space, telling) =>
    (await import('./build-door.ts')).recordEvent(env, space, telling),
  owe: async (space, letter) =>
    (await import('./mail-host.ts')).owe(env, space, letter),
  erasures: (dir) => excluding(env, dir),
  erased: (dir, of) => finished(env, dir, of),
})

/** This Worker as the host of its domains. It inherits from `env` rather than
 * copying it: some callers' env inherits its settings (identity.ts), and a
 * spread would leave those out. */
export let domainsAt = (env: Env): DomainsHost =>
  Object.assign(Object.create(env) as DomainSettings, lent(env))

let at =
  <A extends unknown[], R>(run: (host: DomainsHost, ...args: A) => R) =>
  (env: Env, ...args: A): R => run(domainsAt(env), ...args)

export let customOf = at(domains.customOf)
export let look = at(domains.look)
export let refresh = at(domains.refresh)
export let release = at(domains.release)
export let pointings = at(domains.pointings)
export let registryOf = at(domains.registryOf)
export let renewingAt = at(domains.renewingAt)
export let domainOffers = at(domains.domainOffers)
export let domainSuggestions = at(domains.domainSuggestions)
export let ownedDomains = at(domains.ownedDomains)
export let billedDomains = at(domains.billedDomains)
export let pointDomain = at(domains.pointDomain)
export let dropZone = at(zone.dropZone)
export let zonedOf = at(zone.zonedOf)
export let redirectList = at(redirects.redirectList)

/** Releasing a trashed domain for good, as a person confirms it. */
export let trashedDomain: Kind<trash.Releasing, Env> = {
  ...trash.trashedDomain,
  find: (dir, space, target, env) =>
    trash.trashedDomain.find(dir, space, target, domainsAt(env)),
  act: (env, ...rest) => trash.trashedDomain.act(domainsAt(env), ...rest),
}

export let reviewedDns: Kind<
  NonNullable<Awaited<ReturnType<typeof zone.reviewedDns.find>>>,
  Env
> = {
  ...zone.reviewedDns,
  find: (dir, space, target, env) =>
    zone.reviewedDns.find(dir, space, target, domainsAt(env)),
  act: (env, ...rest) => zone.reviewedDns.act(domainsAt(env), ...rest),
}
