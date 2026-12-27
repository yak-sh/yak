// An app's own MCP server, at its own address: `<app>/mcp`, so a business on
// a domain of its own hands its customers https://printbound.net/mcp to add
// to ChatGPT or Claude. Its tools are the app's commands the caller may run
// (./app-mcp.ts), and each runs as the app's page runs it.
//
// A customer signs in through yaks.app's OAuth, as a connector does, with the
// app's door as the resource: the protected-resource metadata is answered
// here, at `<app>/.well-known/oauth-protected-resource/mcp` (the standard
// place on a domain mounted at its root), and names yaks.app as where to sign
// in. The token minted opens this door and no other (oauth-provider.ts
// `unwrapped`): an assistant a person connected to one shop holds nothing
// that reaches the rest of their account.
import { appServer, exchange } from './app-mcp.ts'
import { appReads } from '@yaks/member/app-authority'
import { Untaken } from '@yaks/blob/upload'
import { CallError } from '@yaks/tools/errors'
import { downloadChatFile, fromChat } from '@yaks/blob/connector-upload'
import { foreign, OAUTH } from '@yaks/platform/routes'
import { apex, url as hostUrl } from '@yaks/platform/host'
import type { Tools } from '@yaks/tools/declared'
import type { Directory } from '@yaks/platform/directory-client'
import type { Acts } from './app-command.ts'
import type { AppCommands } from './app-command-run.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import { caught } from '@yaks/workerd/defects'

type Got = Awaited<ReturnType<typeof downloadChatFile>>
type Site = Parameters<typeof apex>[0] & Parameters<typeof hostUrl>[0]

/** The bindings this door reads itself. */
export type McpDoorEnv = Site & {
  CHAT_FILE_FETCH?: Parameters<typeof downloadChatFile>[2]
}

/** What a host lends the MCP doors of the apps it serves. */
export type McpDoorHost<E> = {
  /** who a request's token names, where it was granted for `resource` */
  caller: (
    env: E,
    req: Request,
    dir: Directory,
    resource: string,
  ) => Promise<
    { person: string; instrument?: string | null } | null | undefined
  >
  tools: (env: E, space: Space, app: App) => Promise<Tools>
  run: AppCommands<E>['commandAt']
  /** keeps a file from the conversation as the customer's own */
  keep: (
    env: E,
    space: Space,
    app: App,
    body: Got['body'],
    got: Got,
    by: { buyer: string | null; via?: string },
  ) => Promise<{ eid: string }>
}

/** The door's two addresses under an app's mount. */
export let MCP: string = '/mcp'
export let METADATA: string = '/.well-known/oauth-protected-resource/mcp'

/** Whether `path`, under an app's mount, is this door's. */
export let isDoor = (path: string): boolean => path == MCP || path == METADATA

// The door's address, the resource its tokens are granted for: the app's
// mount at the address the browser named.
let doorAt = (base: string) => new URL(MCP.slice(1), base).href

/** The app an MCP address is the door of, as an authorization request names
 * it: `https://<domain>/mcp` for a domain on one app, `/<app>/mcp` on a
 * domain on a space or on a space's own hostname. Null for anything else. */
export let appAt = async (
  env: Site,
  dir: Directory,
  resource: string,
): Promise<{ space: Space; app: App } | null> => {
  if (!URL.canParse(resource)) return null
  let url = new URL(resource)
  if (url.protocol != 'https:' || url.search || url.hash) return null
  let [slug, ...rest] = url.pathname.split('/').slice(1)
  let named = rest.length == 1 && rest[0] == 'mcp' ? slug : null
  if (!named && url.pathname != MCP) return null
  if (foreign(url.hostname, env)) {
    let served = await dir.serves(url.hostname)
    if (!served) return null
    if (served.app) {
      return named ? null : { space: served.space, app: served.app }
    }
    let app = named ? await dir.app(served.space, named) : null
    return app ? { space: served.space, app } : null
  }
  let suffix = `.${apex(env)}`
  if (!named || !url.hostname.endsWith(suffix)) return null
  let space = await dir.space(url.hostname.slice(0, -suffix.length))
  let app = space && await dir.app(space, named)
  return space && app ? { space, app } : null
}

let challenge = (base: string) =>
  `Bearer realm="OAuth", resource_metadata="${
    new URL(METADATA.slice(1), base).href
  }"`

/** The door: its metadata, or one MCP exchange as the person signed in. */
export let appMcp = <E extends McpDoorEnv>(host: McpDoorHost<E>) =>
async (
  req: Request,
  env: E,
  dir: Directory,
  space: Space,
  app: App,
  path: string,
  base: string,
  acts: (who: Who) => Acts,
): Promise<Response> => {
  let resource = doorAt(base)
  let title = app.title || app.slug
  if (path == METADATA) {
    return Response.json({
      resource,
      authorization_servers: [new URL(hostUrl(env, '/')).origin],
      scopes_supported: [OAUTH.scope],
      bearer_methods_supported: ['header'],
      resource_name: title,
    }, { headers: { 'access-control-allow-origin': '*' } })
  }
  let caller = await host.caller(env, req, dir, resource)
  if (!caller) {
    return Response.json({
      error: {
        code: 'unauthorized',
        message: `Sign in to use ${title} from your assistant`,
      },
    }, { status: 401, headers: { 'www-authenticate': challenge(base) } })
  }
  let role = await dir.role(space, caller.person)
  let who: Who = {
    person: caller.person,
    role,
    ...caller.instrument ? { via: caller.instrument } : {},
  }
  who.reads = appReads(app.access, who)
  let server = appServer({
    info: {
      name: app.slug,
      title,
      version: String(app.version ?? 0),
      websiteUrl: base,
    },
    tools: await host.tools(env, space, app),
    who,
    run: (name, tool, args) =>
      host.run(
        env,
        space,
        app,
        who,
        name,
        tool,
        args,
        acts(who),
        { root: base },
      ),
    // A file from the conversation is kept as the customer's own, which the
    // app's worker reads on their behalf as it reads one sent from its page;
    // an address the assistant gives is the command's to read.
    file: async (file) => {
      if (!fromChat(file.download_url)) return file.download_url
      let got = await downloadChatFile(file, 'file', env.CHAT_FILE_FETCH)
      try {
        let kept = await host.keep(env, space, app, got.body, got, {
          buyer: who.person,
          via: who.via,
        })
        return kept.eid
      } catch (error) {
        // Too large, or no room left: the assistant tells the person.
        if (error instanceof Untaken) {
          throw new CallError(error.code, error.message)
        }
        throw error
      } finally {
        if (!got.body.stream.locked) await got.body.stream.cancel()
      }
    },
    report: (err) =>
      caught(err, { request: `POST ${MCP}`, space: space.slug, app: app.slug }),
  })
  return await exchange(server, req)
}
