import type { Tools } from '@yaks/tools/declared'
import { CallError } from '@yaks/tools/errors'
import {
  type AgentFormat,
  agentPage,
  companion,
} from '@yaks/platform/agent-page'
import { AGENT_PREFIX, agentApproval, agentOf } from './agent-token.ts'
import { type Acts } from './app-command.ts'
import { appGuide, callableTools, type Guide } from './app-guide.ts'
import { appReads } from '@yaks/platform/app-authority'
import type { App, Role } from '@yaks/platform/directory-types'
import { type Assets, encoded, moduleAsset } from '@yaks/platform/fingerprint'
import { type Host, url } from '@yaks/platform/host'
import { bearerOf } from '@yaks/platform/installs'
import { json } from '@yaks/platform/refused'

export let agentBearer = (req: Request): string | null => {
  let token = bearerOf(req)
  return token?.startsWith(AGENT_PREFIX) ? token : null
}

type Grant = NonNullable<Awaited<ReturnType<typeof agentOf>>>
type Caller = {
  person: string
  via: string
  until: number
  role: Role | null
  appToken: { readOnly: boolean }
}

/** A grant covers a guide, data reads and optionally app writes. The seat
 * and browser session come from the directory on every call. */
export let agentCaller = async (
  req: Request,
  path: string,
  app: string,
  secret: string | undefined,
  held: (grant: Grant) => Promise<boolean>,
  seat: (person: string) => Promise<Role | null>,
): Promise<Caller | Response | null> => {
  let token = agentBearer(req)
  if (!token) return null
  let grant = secret && await agentOf(secret, token, app)
  if (!grant || !await held(grant)) {
    return json(401, 'not_a_reader', 'Invalid or expired app token')
  }
  let read = agentPage(req, path) || req.method == 'GET' &&
      (path == '/api/query' ||
        path == '/api/commands' && !new URL(req.url).searchParams.has('at'))
  let write = grant.write && req.method == 'POST' &&
    (path == '/api/apply' || path == '/api/command')
  if (!read && !write) {
    return json(
      403,
      req.method == 'GET' ? 'not_a_reader' : 'not_a_writer',
      'Outside this app token’s scope',
    )
  }
  let { person, instrument: via, exp: until } = grant
  return {
    person,
    via,
    until,
    role: await seat(person),
    appToken: { readOnly: !grant.write },
  }
}

/** External command sources and the space's Operator files are separate
 * authorities from this app. */
export let appActs = (
  req: Request,
  at: string | undefined,
  acts: Acts,
): Acts => {
  if (!agentBearer(req)) return acts
  if (at != null) {
    throw new CallError('access', 'This token only covers app commands.')
  }
  return { apply: acts.apply, query: acts.query }
}

type Release = Pick<Guide, 'tools' | 'vocab'>
type Context = {
  app: App
  who: Guide['who']
  readOnly?: boolean
  mount: string
  address: string
  host: Host
  declaration: () => Promise<Release>
  assets: () => Promise<Assets>
  query: () => Promise<Response>
}

let scripts = (assets: Assets) =>
  Object.entries(assets)
    .filter(([path, asset]) => !path.startsWith('__') && moduleAsset(asset))
    .map(([path]) => './' + encoded(path))

/** A private app can explicitly offer worker commands to signed-in customers. */
export let customerCommands = (tools: Tools, person: string): boolean =>
  Object.keys(callableTools({
    tools,
    vocab: {},
    app: { access: 'private' },
    who: { person, role: null },
  })).length > 0

export let agentDenied = (
  host: Host,
  app: App,
  who: Guide['who'],
  format: AgentFormat,
): Response => {
  let approve = url(host, agentApproval(app.eid))
  let message = 'Ask someone with access to approve a token for this app.'
  let status = who.person ? 403 : 401
  let headers = {
    'cache-control': 'private, no-store',
    vary: 'Accept, Authorization, Cookie',
  }
  return format == 'json'
    ? Response.json({ error: { code: 'not_a_reader', message }, approve }, {
      status,
      headers,
    })
    : new Response(message + ' [Approve access](' + approve + ')', {
      status,
      headers: { ...headers, 'content-type': 'text/markdown; charset=utf-8' },
    })
}

/** A query on the JSON companion uses the same read as the page. The
 * companion stays reachable by clients that respect robots.txt for /api/. */
export let agentAnswer = async (
  req: Request,
  path: string,
  format: AgentFormat,
  ctx: Context,
): Promise<Response | null> => {
  let { app, who, mount, address, host, readOnly } = ctx
  let approve = url(host, agentApproval(app.eid))
  let reads = appReads(app.access, who)
  let params = new URL(req.url).searchParams
  let asking = path == '/llms.json' && params.has('q')
  let customer =
    !reads && !asking && who.person && !readOnly && app.access == 'private'
      ? await ctx.declaration()
      : null
  if (
    !reads &&
    !(customer && who.person && customerCommands(customer.tools, who.person))
  ) {
    return agentDenied(host, app, who, format)
  }
  if (asking) return ctx.query()
  let [files, declaration] = await Promise.all([
    reads ? ctx.assets() : {},
    customer ?? ctx.declaration(),
  ])
  if (
    companion(path) && params.get('guide') != '1' &&
    Object.hasOwn(files, path.slice(1)) && !agentBearer(req)
  ) return null
  let base = new URL(mount, new URL(address).origin).href
  let page = companion(path) ? undefined : base + path.slice(1)
  return appGuide({
    app,
    who,
    readOnly,
    base,
    page,
    approve,
    scripts: scripts(files),
    description: app.published?.about,
    ...declaration,
  }, format)
}
