// Lend the services one app offers another's people (@yaks/selling
// `service-host`) this Worker's directory, declarations, sign-in and commands.
import * as authority from '@yaks/selling/service-authority'
import * as call from '@yaks/selling/service-call'
import type { ServiceHost } from '@yaks/selling/service-host'
import { itsApp } from '@yaks/release/app-worker-grant'
import type { Directory } from '@yaks/platform/directory-client'
import { toolsOf } from './declaration.ts'
import * as dirPart from './directory.ts'
import { appRoleFor, directory } from './directory.ts'
import { bound, type Env } from './env.ts'
import { meta } from './speaks.ts'
import type { Ctx } from './tool.ts'

let servicesAt = (env: Env): ServiceHost => ({
  env,
  directory: () => directory(bound(env.DIRECTORY, dirPart.fetch, env)),
  graph: () => meta(env),
  tools: (space, app) => toolsOf(env, space, app),
  role: async (dir, { space, app }, person) =>
    (await appRoleFor(env, dir, space, app, person)).role,
  run: async ({ space, app }, who, name, tool, args, source) => {
    let [{ commandAt }, { acting }] = await Promise.all([
      import('./app-command.ts'),
      import('./apps.ts'),
    ])
    let acts = acting(env, space, app, who)
    return commandAt(env, space, app, who, name, tool, args, acts, { source })
  },
  whoIs: async (req) =>
    (await import('./session.ts')).whoIs(req, env, () => Promise.resolve(null)),
  itsApp,
  page: async (about, ...children) =>
    (await import('@yaks/site/document')).page(env, about, ...children),
})

let at =
  <A extends unknown[], R>(run: (host: ServiceHost, ...args: A) => R) =>
  (env: Env, ...args: A): R => run(servicesAt(env), ...args)

export let verifyService = at(authority.verifyService)
export let serviceFrom = at(call.serviceFrom)
export let connectService = at(call.connectService)
export let callService = at(call.callService)
export let runServiceCommand = (
  ctx: Ctx,
  said: string,
  name: string,
  args: Record<string, unknown>,
) => call.runServiceCommand(servicesAt(ctx.env), ctx, said, name, args)
export let listServiceCommands = (ctx: Ctx, said?: string) =>
  call.listServiceCommands(servicesAt(ctx.env), ctx, said)

export let serviceConsent = async (req: Request, env: Env) =>
  (await import('@yaks/selling/service-consent')).serviceConsent(
    req,
    servicesAt(env),
  )

export let serviceRoute = async (
  req: Request,
  env: Env,
  dir: Directory,
  ...rest: Parameters<
    typeof import('@yaks/selling/service-api').serviceRoute
  > extends [unknown, unknown, unknown, ...infer R] ? R : never
) =>
  (await import('@yaks/selling/service-api')).serviceRoute(
    req,
    servicesAt(env),
    dir,
    ...rest,
  )
