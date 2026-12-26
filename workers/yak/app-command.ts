// One app's stored commands and the effect boundary that runs one. The MCP
// command and a page's /api/command supply the same caller-scoped store acts;
// what a command answers is @yaks/connector/app-command's.
import type { ToolDef } from '@yaks/tools/declared'
import { CallError } from '@yaks/tools/errors'
import {
  type Acts,
  commandReply,
  listed,
  type Reply,
  workerReply,
} from '@yaks/connector/app-command'
import type { App, Space } from '@yaks/platform/directory-types'
import { commandWorker, workerBreak } from './dispatch.ts'
import type { Env } from './env.ts'
import { declarationOf, toolsOf } from './declaration.ts'
import { callableTools } from '@yaks/connector/app-guide'
import { remember } from '@yaks/selling/customers'
import { caught } from '@yaks/workerd/defects'
import { ledgerOf } from './visit.ts'
import type { Who } from '@yaks/platform/caller'

export { toolsOf } from './declaration.ts'

// What this isolate has already kept of each directory's customers.
let kept = new WeakMap<object, Set<string>>()

/** Somebody with no seat used the app: keep them as its customer
 * (@yaks/selling/customers), so their assistant is offered what it opens to
 * them. What they did has happened, so a failure here is only reported. */
export let usedBy = async (env: Env, app: App, who: Who) => {
  if (!env.STORE) return
  let known = kept.get(env.STORE) ?? new Set<string>()
  kept.set(env.STORE, known)
  try {
    await remember(ledgerOf(env), known, app.eid, who)
  } catch (error) {
    caught(error, { request: 'remember an app customer', app: app.slug })
  }
}

let commandsFor = async (env: Env, space: Space, app: App, who: Who) =>
  who.appToken
    ? callableTools({
      app,
      who,
      ...who.appToken,
      ...await declarationOf(env, space, app),
    })
    : toolsOf(env, space, app)

/** Commands this page caller can discover. Access is decided here, beside
 * commandIn. */
export let commandsIn = async (
  env: Env,
  space: Space,
  app: App,
  who: Who,
) => listed(await commandsFor(env, space, app, who), who)

/** A hosted command's dispatch boundary, preserving the recorded invocation
 * beside its scoped caller. A break of the app's worker is the app's, filed
 * once here whoever ran the command: a page, a connector or a schedule. */
export let commandAt = async (
  env: Env,
  space: Space,
  app: App,
  who: Who,
  name: string,
  tool: ToolDef,
  args: Record<string, unknown>,
  door: Acts,
  execution: {
    call?: string
    at?: string
    source?: string
    root?: string
    turn?: () => Promise<void>
  } = {},
): Promise<Reply> => {
  let at = `${space.slug}/${app.slug}`
  let reply = await commandReply(at, who, name, tool, args, {
    ...door,
    worker: async (path, args) =>
      workerReply(
        await commandWorker(env, space, app, who, path, args, {
          ...execution,
          report: (req, error) =>
            workerBreak(env, space, app, req, error, { command: name }),
        }),
        name,
        at,
      ),
  })
  await usedBy(env, app, who)
  return reply
}

/** Invoke a named command in this app with the page caller's store acts. */
export let commandIn = async (
  env: Env,
  space: Space,
  app: App,
  who: Who,
  name: string,
  args: Record<string, unknown>,
  door: Acts,
) => {
  let tools = await commandsFor(env, space, app, who)
  if (!Object.hasOwn(tools, name)) {
    throw new CallError(
      'missing',
      `no command ${name} in ${space.slug}/${app.slug}`,
    )
  }
  return commandAt(env, space, app, who, name, tools[name], args, door)
}
