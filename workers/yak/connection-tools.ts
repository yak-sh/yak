// Lend the integration directory's reach (@yaks/gallery/integrations-reach) and
// the approvals' view of a call's connections
// (@yaks/operator/operator-app-connections) this Worker's declarations,
// directory and admission.
import { integrationsOver } from '@yaks/gallery/integrations-reach'
import { appConnectionsOf } from '@yaks/operator/operator-app-connections'
import { connectionNamed, outsiders, spaceConnections } from './connections.ts'
import { declarationOf } from './declaration.ts'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'
import { type Ctx, inApp, inSpace } from './tool.ts'

export let { integrationsReach, serviceOffer } = integrationsOver<Env>({
  declaration: (...args) => declarationOf(...args),
  meta: (env) => meta(env),
})

export let appConnections = appConnectionsOf<Ctx>({
  inApp: (...args) => inApp(...args),
  inSpace: (...args) => inSpace(...args),
  connectionNamed: (...args) => connectionNamed(...args),
  outsiders: (...args) => outsiders(...args),
  spaceConnections: (...args) => spaceConnections(...args),
})
