// What the domain tools (@yaks/domains/tools) reach for one caller: the
// directory's hostnames, the custom hostname at Cloudflare, the mail provider
// and the registrar.
import { stamp } from './directory.ts'
import type { Custom } from '@yaks/cloudflare/hostnames'
import { find as findDomains } from '@yaks/domains'
import { leaveBe, reading } from '@yaks/domains/setup'
import type { Reach } from '@yaks/domains/tools'
import type { App, Space } from '@yaks/platform/directory-types'
import { apex as platformHost, spaceHost } from '@yaks/platform/host'
import { platformSpace } from '@yaks/platform/names'
import { DOMAIN_RENEWAL } from '@yaks/platform/plans'
import { foreign, manageAt } from '@yaks/platform/routes'
import { domainsFull } from '@yaks/billing/standing'
import { refuse } from '@yaks/tools/arguments'
import { caught } from '@yaks/workerd/defects'
import { requested } from './confirm.ts'
import type { Host as Hostname } from './directory.ts'
import { binnedDomain } from '@yaks/directory/domain-trash'
import {
  connecting,
  graphOf,
  theirAccount,
  zonesOf,
} from '@yaks/directory/domain-zone'
import {
  bareType,
  customOf,
  lookup as lookupDns,
  methodFor,
  provision,
  reachable,
  refresh,
  registryOf,
} from '@yaks/directory/domains'
import { linksOf } from '@yaks/directory/domain-links'
import { domainsAt, trashedDomain } from './domains.ts'
import { vouched } from '@yaks/platform/caller'
import { owner } from '@yaks/platform/tool-reach'
import { type Ctx, inApp, inSpace, owns } from './tool.ts'

/** The domain tools' reach, as the caller of `ctx`. */
export let domainReach = (ctx: Ctx): Reach<Space, App, Custom, Hostname> => ({
  domains: async (args, standing, named) => {
    let { space, app, who } = named ? owner(await inApp(ctx, args, true)) : {
      ...standing == 'owner'
        ? await owns(ctx, args)
        : await inSpace(ctx, args, standing == 'write'),
      app: null,
    }
    let env = domainsAt(ctx.env)
    let graph = graphOf(env)
    return {
      space,
      app,
      hosts: () => ctx.dir.hosts(space),
      apps: () => ctx.dir.apps(space),
      taken: async (host) => !!await ctx.dir.hostname(host),
      apply: async (entities) => {
        await ctx.dir.apply({ entities }, vouched(who))
      },
      dnsApply: (entities) =>
        stamp(ctx.env, { entities }, {
          actor: { by: who.actor ?? who.person!, via: who.via },
        }),
      trash: (row) => binnedDomain(ctx.dir, row, who),
      purge: async (row) => {
        let k = trashedDomain
        let t = await k.find(ctx.dir, space, row.eid, ctx.env)
        if (!t) throw refuse('missing', `${row.name} is already released`)
        return await requested(
          ctx.env,
          ctx.dir,
          space,
          ctx.person,
          k,
          row.eid,
          t,
        )
      },
      ours: (host) => foreign(host, env) ? null : platformHost(env),
      spaceHost: spaceHost(env, space.slug),
      manage: manageAt(space.slug, 'domains', env),
      gated: (held) => domainsFull(space, held, env),
      reachable: () => reachable(env),
      bought: async (name) =>
        (await ctx.dir.domainOrders(space))
          .some((o) => o.order.name == name && !o.refused),
      platform: platformHost(env),
      bareType: (name, to) => bareType(env, name, to),
      links: (domain, listed) => linksOf(env, domain, listed),
      custom: (host) => customOf(env, host),
      provision: async (host) =>
        provision(env, host, await methodFor(env, host)),
      challenge: (custom) => custom.ownership_verification ?? {},
      refresh: async (row, custom) => {
        let { stage, records, held, coming, gone } = await refresh(
          env,
          row,
          custom,
        )
        return {
          read: gone ? null : reading(
            records,
            stage == 'active',
            held ? leaveBe(platformHost(env), row.name) : undefined,
          ),
          stage,
          records,
          held,
          coming,
        }
      },
      mail: env.mail,
      offers: (query) => findDomains(registryOf(env), query),
      zones: (domain) =>
        zonesOf(env, space.eid, domain, graph, platformSpace(space)),
      their: (domain) => theirAccount(env, graph, space, domain),
      resolve: (name, type) => lookupDns(env, name, type),
      connecting: connecting(env, graph),
      caught,
      renewal: DOMAIN_RENEWAL,
    }
  },
})
