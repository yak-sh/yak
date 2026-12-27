// The integration directory as the integration tools (@yaks/connections/tools)
// reach it: each entry rated, an app service with the operations its release
// offers. A host lends the releases' declarations and its directory's rows.
import type { Listed } from '@yaks/connections'
import {
  instructionsOf,
  integrationDirectory,
} from '@yaks/connections/connection-catalog'
import { discoverIcon, suppliedIcon } from '@yaks/connections/connection-icons'
import type { Reach } from '@yaks/connections/reach'
import type { Directory } from '@yaks/directory/directory'
import type { Meta } from '@yaks/platform/directory-types'
import { type Host, url } from '@yaks/platform/host'
import { INTEGRATIONS } from '@yaks/site/listed-pages'
import type { DeclarationEnv, Declarations } from '@yaks/store/declaration'
import { schemaOf } from '@yaks/tools/declared'
import { addAt, rated, rating } from './integrations-page.ts'

/** What the reach reads of its host's settings. */
export type IntegrationsEnv =
  & Host
  & DeclarationEnv
  & Parameters<typeof integrationDirectory>[0]
  & { BLOBS: Parameters<typeof suppliedIcon>[0] }

/** What a host lends. */
export type IntegrationsHost<E extends IntegrationsEnv> = {
  declaration: Declarations<E>['declarationOf']
  /** the directory's own rows */
  meta: (env: E) => Pick<Meta, 'query' | 'apply'>
}

/** An app service with the operations it offers. */
export type ServiceOffer = Listed & {
  commands: {
    name: string
    description?: string
    input: ReturnType<typeof schemaOf>
    revision?: string
    floor?: string
    pricing?: string
  }[]
}

export type IntegrationsReach<E> = {
  /** the operations a listed app's live release offers, or null for none */
  serviceOffer: (
    env: E,
    dir: Pick<Directory, 'appAt'>,
    offer: Listed,
  ) => Promise<ServiceOffer | null>
  integrationsReach: (
    ctx: { env: E; dir: Directory },
  ) => Reach['integrations']
}

/** The directory's reach over what a host lends. */
export let integrationsOver = <E extends IntegrationsEnv>(
  host: IntegrationsHost<E>,
): IntegrationsReach<E> => {
  let serviceOffer: IntegrationsReach<E>['serviceOffer'] = async (
    env,
    dir,
    offer,
  ) => {
    let target = offer.service && await dir.appAt(offer.service.app)
    if (!target || target.app.trashed || target.space.trashed) return null
    let { tools } = await host.declaration(env, target.space, target.app)
    let commands = Object.entries(tools).flatMap(([name, tool]) =>
      tool.service && tool.discoverable !== false
        ? [{
          name,
          description: tool.description,
          input: schemaOf(tool),
          revision: tool.revision,
          floor: tool.floor,
          pricing: tool.service.pricing,
        }]
        : []
    )
    return commands.length ? { ...offer, commands } : null
  }
  let integrationsReach: IntegrationsReach<E>['integrationsReach'] = (ctx) => ({
    page: url(ctx.env, INTEGRATIONS.path),
    find: async (words) => {
      let offers = await integrationDirectory(ctx.env, ctx.dir, words)
      let services = (await Promise.all(
        offers.filter((i) => i.service).map((i) =>
          serviceOffer(ctx.env, ctx.dir, i)
        ),
      )).filter((i) => i != null)
      let all = await rating(ctx.dir, [
        ...offers.filter((i) => !i.service),
        ...services,
      ])
      return all.map((i) => ({
        ...i,
        standing: rated(i),
        add: addAt(ctx.env, i.name),
      }))
    },
    instructions: (i) => instructionsOf(ctx.env, i),
    icons: {
      supplied: (name, owner, at) =>
        suppliedIcon(ctx.env.BLOBS, host.meta(ctx.env), name, owner, at),
      discover: (i) => discoverIcon(ctx.env.BLOBS, host.meta(ctx.env), i),
    },
  })
  return { serviceOffer, integrationsReach }
}
