// Runs one of an app's declared commands for a caller, whoever asks: a page's
// /api/command, a connector, the app's own MCP door or its store. Each supplies
// the same caller-scoped store acts; the host lends the app's declaration, its
// worker and what it keeps of the people who use it.
import type { ToolDef, Tools } from '@yaks/tools/declared'
import { CallError } from '@yaks/tools/errors'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import type { DeclarationEnv, Declarations } from '@yaks/store/declaration'
import {
  type Acts,
  commandReply,
  listed,
  type Reply,
  workerReply,
} from './app-command.ts'
import { callableTools } from './app-guide.ts'

/** What a command run is recorded under. */
export type Execution = {
  call?: string
  at?: string
  source?: string
  root?: string
  turn?: () => Promise<void>
}

/** What a host lends the commands of the apps it serves. */
export type CommandHost<E extends DeclarationEnv> = {
  tools: (env: E, space: Space, app: App) => Promise<Tools>
  declaration: Declarations<E>['declarationOf']
  /** calls the app's worker at `path` as `who` */
  worker: (
    env: E,
    space: Space,
    app: App,
    who: Who,
    path: string,
    args: Record<string, unknown>,
    execution: Execution & {
      report: (req: Request, error: Error) => Promise<void>
    },
  ) => Promise<Response>
  /** hears a break of the app's worker, which is the app's */
  broke: (
    env: E,
    space: Space,
    app: App,
    req: Request,
    error: Error,
    at: { command: string },
  ) => Promise<void>
  /** hears that `who` used the app */
  used: (env: E, app: App, who: Who) => Promise<void>
}

/** The commands of a host's apps, as each door runs them. */
export type AppCommands<E> = {
  /** Commands this page caller can discover. Access is decided here, beside
   * `commandIn`. */
  commandsIn: (
    env: E,
    space: Space,
    app: App,
    who: Who,
  ) => Promise<ReturnType<typeof listed>>
  /** A hosted command's dispatch boundary, preserving the recorded invocation
   * beside its scoped caller. A break of the app's worker is the app's, filed
   * once here whoever ran the command: a page, a connector or a schedule. */
  commandAt: (
    env: E,
    space: Space,
    app: App,
    who: Who,
    name: string,
    tool: ToolDef,
    args: Record<string, unknown>,
    door: Acts,
    execution?: Execution,
  ) => Promise<Reply>
  /** Invoke a named command in this app with the page caller's store acts. */
  commandIn: (
    env: E,
    space: Space,
    app: App,
    who: Who,
    name: string,
    args: Record<string, unknown>,
    door: Acts,
  ) => Promise<Reply>
}

/** An app's commands over what a host lends. */
export let appCommands = <E extends DeclarationEnv>(
  host: CommandHost<E>,
): AppCommands<E> => {
  let commandsFor = async (env: E, space: Space, app: App, who: Who) =>
    who.appToken
      ? callableTools({
        app,
        who,
        ...who.appToken,
        ...await host.declaration(env, space, app),
      })
      : host.tools(env, space, app)

  let commandsIn = async (
    env: E,
    space: Space,
    app: App,
    who: Who,
  ) => listed(await commandsFor(env, space, app, who), who)

  let commandAt = async (
    env: E,
    space: Space,
    app: App,
    who: Who,
    name: string,
    tool: ToolDef,
    args: Record<string, unknown>,
    door: Acts,
    execution: Execution = {},
  ): Promise<Reply> => {
    let at = `${space.slug}/${app.slug}`
    let reply = await commandReply(at, who, name, tool, args, {
      ...door,
      worker: async (path, args) =>
        workerReply(
          await host.worker(env, space, app, who, path, args, {
            ...execution,
            report: (req, error) =>
              host.broke(env, space, app, req, error, { command: name }),
          }),
          name,
          at,
        ),
    })
    await host.used(env, app, who)
    return reply
  }

  let commandIn = async (
    env: E,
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

  return { commandsIn, commandAt, commandIn }
}
