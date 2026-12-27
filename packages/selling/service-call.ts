// The service door admits one operation, carrying no merchant membership.
import { appReads } from '@yaks/member/app-authority'
import { line } from '@yaks/query'
import type { Comp } from '@yaks/graph'
import {
  grantService,
  known,
  need,
  serviceAt,
  type ServiceAuthority,
  serviceName,
  using,
} from '@yaks/connections'
import { mayCall, schemaOf, type ToolDef } from '@yaks/tools/declared'
import type { Directory } from '@yaks/platform/directory-client'
import type { App } from '@yaks/platform/directory-types'
import { asCaller } from '@yaks/platform/caller'
import { refuse } from '@yaks/tools/arguments'
import type { Who } from '@yaks/platform/caller'
import { vouched } from '@yaks/platform/caller'
import type { Command } from '@yaks/connector/command-pool'
import { opened, seal } from '@yaks/platform/seal'
import { atApp } from '@yaks/visits/visits'
import {
  serviceRead as read,
  serviceRole,
  verifyService,
} from './service-authority.ts'

import type { ServiceHost, Source } from './service-host.ts'

/** A connector call: the person it is for and what their credential reaches. */
export type Calling = Parameters<typeof asCaller>[0] & {
  dir: Directory
  person: string
  who?: { space?: string | null; spaceEid?: string | null } | null
}

export { serviceRole, verifyService } from './service-authority.ts'

/** The person a source app calls a service for: someone who reads it, or a
 * customer its worker vouched for (session.ts `customer`). */
export let serviceUser = (app: App, who: Who): Who & { person: string } => {
  let caller = atApp(who)
  if (
    !caller.person || caller.person == app.eid ||
    !caller.customer && !appReads(app.access, caller)
  ) throw refuse('access', 'Use the source app as a signed-in person')
  return { ...caller, person: caller.person }
}

export let serviceToken = (
  { env }: Pick<ServiceHost, 'env'>,
  a: ServiceAuthority,
): Promise<string> => seal('service', a, env.SESSION_SECRET!)
export let serviceFrom = (
  { env }: Pick<ServiceHost, 'env'>,
  token: string,
): Promise<ServiceAuthority | null> =>
  opened<ServiceAuthority>('service', token, env.SESSION_SECRET!)

/** Resolve the service and validate the operations offered to this person. */
export let offeredService = async (
  host: ServiceHost,
  dir: Directory,
  who: Who,
  service: string,
  operations: string[],
): Promise<{
  target: Source
  tools: Record<string, ToolDef>
  integration: string
}> => {
  if (!who.person) {
    throw refuse('access', 'Sign in to connect a service')
  }
  let target = await dir.appAt(service)
  if (!target || target.app.trashed || target.space.trashed) {
    throw refuse('missing', 'The service is unavailable')
  }
  let tools = await host.tools(target.space, target.app)
  if (
    !operations.every((name) =>
      typeof name == 'string' && tools[name]?.service && tools[name].worker &&
      mayCall(tools[name].floor, who.person, null)
    )
  ) {
    throw refuse(
      'arguments',
      'Select only the service operations offered to a person',
    )
  }
  let integration = serviceName(service)
  let i = await known(read(host), integration)
  if (i?.service?.app != service) {
    throw refuse('missing', 'The app has not published a service')
  }
  return { target, tools, integration }
}

/** Record the source app's request without granting any operations. */
export let requestService = async (
  host: ServiceHost,
  dir: Directory,
  source: Source,
  who: Who,
  service: string,
  operations: string[],
): Promise<{ connection: string; at: string }> => {
  let caller = serviceUser(source.app, who)
  let { integration } = await offeredService(
    host,
    dir,
    caller,
    service,
    operations,
  )
  let g = host.graph()
  await g.apply(
    await need(read(host), {
      app: source.app.eid,
      owner: caller.person,
      integration,
      each: true,
      scopes: [],
    }),
    vouched(caller),
  )
  let connection = await using(read(host), {
    app: source.app.eid,
    owner: caller.person,
    integration,
    each: true,
  })
  if (!connection) throw new Error('Service connection was not retained')
  return {
    connection: connection.entity.eid,
    at: serviceAt(service, source.app.eid),
  }
}

/** Connect only this person's selected operations to the source app. */
export let connectService = async (
  host: ServiceHost,
  dir: Directory,
  source: Source,
  who: Who,
  service: string,
  operations: string[],
): Promise<{ connection: string; at: string }> => {
  let connection = await requestService(
    host,
    dir,
    source,
    who,
    service,
    operations,
  )
  await host.graph().apply(
    await grantService(read(host), {
      person: who.person!,
      connection: connection.connection,
      operations,
    }),
    vouched(who),
  )
  return connection
}

/** One app API or connector call, as the current customer. */
export let callService = async (
  host: ServiceHost,
  dir: Directory,
  source: Source,
  who: Who,
  service: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; value: Record<string, unknown> }> => {
  let caller = serviceUser(source.app, who)
  let i = await known(read(host), serviceName(service))
  if (i?.service?.app != service) {
    throw refuse('missing', 'No app service has that identity')
  }
  let connections = await read(host)(
    line`.connection.owner=${caller.person}&.connection.integration=${
      serviceName(service)
    }`,
  )
  let authority: ServiceAuthority | undefined
  for (let b of connections) {
    let a = {
      person: caller.person,
      app: source.app.eid,
      space: source.space.eid,
      service,
      connection: b.entity.eid,
      operation: name,
      ...caller.customer ? { customer: true as const } : {},
    }
    if (await verifyService(host, dir, a)) {
      authority = a
      break
    }
  }
  if (!authority) {
    throw refuse(
      'access',
      'Connect this service and grant this operation first',
    )
  }
  let target = await dir.appAt(service)
  if (!target || target.app.trashed || target.space.trashed) {
    throw refuse('missing', 'This service is unavailable')
  }
  let tool = (await host.tools(target.space, target.app))[name]
  let customer: Who = {
    person: caller.person,
    actor: caller.actor,
    agent: caller.agent,
    via: caller.via,
    role: null,
    service: authority,
  }
  if (
    !tool?.service || !tool.worker ||
    !mayCall(tool.floor, customer.person, null)
  ) {
    throw refuse(
      'access',
      'This operation is not offered to service customers',
    )
  }
  let answer = await host.run(
    target,
    customer,
    name,
    tool,
    args,
    JSON.stringify({
      ...authority,
      authority: await serviceToken(host, authority),
    }),
  )
  return { ...answer, value: { ...answer.value, service: authority } }
}

export let runServiceCommand = async (
  host: ServiceHost,
  ctx: Calling,
  said: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; value: Record<string, unknown> }> => {
  let [service, app] = said.slice('service:'.length).split('/')
  let source = await ctx.dir.appAt(app)
  if (!source) throw refuse('missing', 'The source app is unavailable')
  if (
    (ctx.who?.spaceEid && ctx.who.spaceEid != source.space.eid) ||
    (!ctx.who?.spaceEid && ctx.who?.space && ctx.who.space != source.space.slug)
  ) {
    throw refuse('access', 'This credential does not reach the source space')
  }
  let role = await serviceRole(host, ctx.dir, source, ctx.person)
  let who = asCaller(ctx, role)
  return callService(host, ctx.dir, source, who, service, name, args)
}

export let listServiceCommands = async (
  host: ServiceHost,
  ctx: Calling,
  said = '',
): Promise<Command[]> => {
  let out: Command[] = []
  let connections = await read(host)(
    line`.connection.owner=${ctx.person}&.connection.scopes`,
  )
  // A service connection holds no credential: the operations its person
  // granted are what connect it.
  for (let connection of connections) {
    let c = connection.connection as Comp | undefined
    if (
      !c || typeof c.integration != 'string' || !Array.isArray(c.scopes) ||
      !c.scopes.length
    ) continue
    let offer = await known(read(host), c.integration)
    if (!offer?.service) continue
    let target = await ctx.dir.appAt(offer.service.app)
    if (!target || target.app.trashed || target.space.trashed) continue
    let tools = await host.tools(target.space, target.app)
    let links = await read(host)(
      line`.edge.to=${connection.entity.eid}&.uses&?edge`,
    )
    for (let link of links) {
      let app = (link.edge as Comp | undefined)?.from
      if (typeof app != 'string') continue
      let source = await ctx.dir.appAt(app)
      if (
        !source ||
        (ctx.who?.spaceEid && ctx.who.spaceEid != source.space.eid) ||
        (!ctx.who?.spaceEid && ctx.who?.space &&
          ctx.who.space != source.space.slug)
      ) continue
      let at = serviceAt(target.app.eid, app)
      if (said && said != at) continue
      for (let name of c.scopes) {
        if (typeof name != 'string') continue
        let tool = tools[name]
        if (
          !tool?.service || !tool.worker || tool.discoverable === false ||
          !mayCall(tool.floor, ctx.person, null)
        ) continue
        if (
          !await verifyService(host, ctx.dir, {
            person: ctx.person,
            app,
            space: source.space.eid,
            service: target.app.eid,
            connection: connection.entity.eid,
            operation: name,
          })
        ) continue
        out.push({
          at,
          name,
          title: `${offer.title || offer.name}: ${name}`,
          description: tool.description,
          input: schemaOf(tool),
          readOnly: tool.readOnly === true,
        })
      }
    }
  }
  return out
}
