// An app's own MCP server, at its own address: `<app>/mcp`, so a business on
// a domain of its own hands its customers https://printbound.net/mcp to add
// to ChatGPT or Claude. Its tools are the app's commands the caller may run
// (@yaks/connector/app-mcp), and each runs as the app's page runs it.
//
// A customer signs in through yaks.app's OAuth, as a connector does, with the
// app's door as the resource: the protected-resource metadata is answered
// here, at `<app>/.well-known/oauth-protected-resource/mcp` (the standard
// place on a domain mounted at its root), and names yaks.app as where to sign
// in. The token minted opens this door and no other (oauth-provider.ts
// `unwrapped`): an assistant a person connected to one shop holds nothing
// that reaches the rest of their account.
import { appServer, exchange } from '@yaks/connector/app-mcp'
import { appReads } from '@yaks/member/app-authority'
import { Untaken } from '@yaks/blob/upload'
import { CallError } from '@yaks/tools/errors'
import { downloadChatFile, fromChat } from '@yaks/blob/connector-upload'
import { foreign, OAUTH } from '@yaks/platform/routes'
import { apex, url as hostUrl } from '@yaks/platform/host'
import type { Acts } from '@yaks/connector/app-command'
import { commandAt, toolsOf } from './app-command.ts'
import { asking } from './asking.ts'
import type { Directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import type { Who } from '@yaks/platform/caller'
import { caught } from '@yaks/workerd/defects'
import { keepArtifact } from './sale-bindings.ts'

/** The door's two addresses under an app's mount. */
export let MCP = '/mcp'
export let METADATA = '/.well-known/oauth-protected-resource/mcp'

/** Whether `path`, under an app's mount, is this door's. */
export let isDoor = (path: string) => path == MCP || path == METADATA

// The door's address, the resource its tokens are granted for: the app's
// mount at the address the browser named.
let doorAt = (base: string) => new URL(MCP.slice(1), base).href

/** The app an MCP address is the door of, as an authorization request names
 * it: `https://<domain>/mcp` for a domain on one app, `/<app>/mcp` on a
 * domain on a space or on a space's own hostname. Null for anything else. */
export let appAt = async (
  env: Env,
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
export let appMcp = async (
  req: Request,
  env: Env,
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
  let { who: caller } = await asking(env, req, undefined, dir, resource)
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
    tools: await toolsOf(env, space, app),
    who,
    run: (name, tool, args) =>
      commandAt(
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
        let kept = await keepArtifact(env, space, app, got.body, got, {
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
