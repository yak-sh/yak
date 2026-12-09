// Service publication references the app's declaration, never a second schema.
import { line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { CallError } from '@yaks/tools/errors'
import { integrationEid } from './identity.ts'
import { grantOf } from './sources.ts'
import {
  type About,
  type Integration,
  PUBLISHED,
  publishing,
  type Read,
  told,
} from './integrations.ts'

/** A service keeps its integration name across app and space renames. */
export let serviceName = (app: string) => `app-${app}`

/** Publish or withdraw an app's offer without deleting its connections. */
export let publishService = async (
  read: Read,
  a: About & {
    app: string
    owner: string
    description?: string
    listed: boolean
  },
): Promise<Bundle[]> => {
  let name = serviceName(a.app)
  let eid = integrationEid(name)
  let [held] = await read(line`.entity.eid=${eid}&.integration&?${PUBLISHED}`)
  let i = held?.integration as Integration | undefined
  if (i && (i.owner != a.owner || i.service?.app != a.app)) {
    throw new CallError(
      'access',
      'Only the owner of this app publishes its service',
    )
  }
  return [{
    entity: { eid },
    integration: {
      name,
      owner: a.owner,
      hosts: [],
      service: { app: a.app },
      ...told(a),
      ...a.description == null ? {} : { description: a.description },
    },
    ...a.listed == !!held?.[PUBLISHED]
      ? {}
      : { [PUBLISHED]: publishing(a.listed) },
    ...i ? { $was: { integration: { owner: token(i.owner) } } } : {},
  }]
}

/** The authority retained by a service order or delayed operation. */
export type ServiceAuthority = {
  person: string
  app: string
  space: string
  service: string
  connection: string
  operation: string
  /** The source app's worker vouched for the person as its customer when
   * this call began, which stands for their use of a private source app. */
  customer?: true
}

/** Check the current person-owned connection and its source-app link: the
 * person's grant of it to the app (./sources.ts), carrying the operation. */
export let serviceAuthority = async (
  read: Read,
  a: ServiceAuthority,
): Promise<boolean> => {
  let held = await grantOf(read, {
    app: a.app,
    person: a.person,
    eid: a.connection,
  })
  let c = held?.source.connection as Comp | undefined
  return !!c && c.status == 'connected' &&
    c.integration == serviceName(a.service) && Array.isArray(c.scopes) &&
    c.scopes.includes(a.operation)
}

/** The person's explicit selection of service operations, or its revocation. */
export let grantService = async (
  read: Read,
  a: { person: string; connection: string; operations: string[] },
): Promise<Bundle[]> => {
  let [held] = await read(line`.entity.eid=${a.connection}&.connection`)
  let c = held?.connection as Comp | undefined
  if (!c || c.owner != a.person) {
    throw new CallError(
      'access',
      'Only the person who owns this connection grants its operations',
    )
  }
  return [{
    entity: { eid: a.connection },
    connection: {
      scopes: [...new Set(a.operations)],
      status: a.operations.length ? 'connected' : 'needed',
    },
    $was: {
      connection: {
        owner: token(c.owner),
        scopes: token(c.scopes),
        status: token(c.status),
      },
    },
  }]
}
