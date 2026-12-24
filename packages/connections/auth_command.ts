// The terminal sign-in and key commands: private input goes directly to
// authorization and the vault, never through a stored tool call.
import type { CliCommand } from '@yaks/cli/host'
import { person } from '@yaks/cli/config'
import { yaksApp } from './yaks-app.ts'
import { authorize } from './authorize.ts'
import { Refused } from '@yaks/graph/errors'
import type { Bundle, Comp } from '@yaks/graph'
import { holds } from './answers.ts'
import { CONNECTION, MINTED } from './identity.ts'
import { call, connect, disconnect, list, need, pick } from './connections.ts'
import { type Integration, known } from './integrations.ts'
import { callable, limitCalls } from './limits.ts'
import { allowMinting, bounded } from './minting.ts'
import { authIO, authorizeCLI } from './authorize_cli.ts'
import { installGitCredential } from './git-config.ts'

let git = async (
  integration: unknown,
  context: Parameters<CliCommand['run']>[2],
) => {
  if (integration != 'yaks.app') return
  try {
    await installGitCredential()
  } catch (error) {
    if ((error as { code?: string }).code != 'ENOENT') throw error
    context.note('Install Git and run yak auth yaks.app to set up Git access.')
  }
}

type Host = Parameters<CliCommand['run']>[1]
type Context = Parameters<CliCommand['run']>[2]

/** The person this graph keeps keys for. */
export let owning = async (host: Host): Promise<string> => {
  let owner = await person(host)
  if (!owner) {
    throw new Refused('a configured person is required to keep a key')
  }
  return owner
}

// The integration a person means by `typed`, however they capitalize its name
// or title; else what they typed, a new one's name.
let meant = async (host: Host, typed: string): Promise<string> => {
  let all = (await host.graph.read('.integration'))
    .map((b) => b.integration as Integration)
  let same = (a?: string) => a?.toLowerCase() == typed.toLowerCase()
  let found = all.find((i) => i.name == typed) ??
    all.find((i) => i.title == typed) ??
    all.find((i) => same(i.name)) ?? all.find((i) => same(i.title))
  return found?.name ?? typed
}

/** What a person says of a credential as they give it. */
type Terms = { mints?: Record<string, unknown>; calls?: unknown }

/** Keep a key in this box's vault as the person's connection named `name`:
 * what `yak auth <name> --key` and `yak secret set <name>` both run. Without
 * `key` it is pasted at a hidden prompt. `as` names the account whose
 * connection the key replaces; otherwise it is a connection of its own.
 * `mints` says what may be minted from it, and `calls` the only calls it may
 * be sent on. */
export let keep = async (
  host: Host,
  context: Context,
  name: string | undefined,
  as?: string,
  key?: string,
  { mints, calls }: Terms = {},
): Promise<void> => {
  if (!name) throw new Refused('name the integration for the pasted key')
  let owner = await owning(host)
  name = await meant(host, name)
  if (name == 'yaks.app') await yaksApp(host).prepare!(name, as)
  if (mints || calls) {
    let i = await known(host.graph.read, name)
    if (!i) throw new Refused(`no integration is named ${name}`)
    if (mints) bounded(i, mints)
    if (calls) callable(calls, i.hosts)
  }
  // Whatever could refuse is asked before the paste, so a key pasted is
  // never thrown away. A name no integration holds is kept as a key of its
  // own, sent nowhere until whoever uses it names its hosts.
  let existing = as
    ? await pick(host.graph.read, owner, name, as).catch(() => undefined)
    : undefined
  let asked = existing
    ? undefined
    : await need(host.graph.read, { owner, integration: name })
  if (key == null) {
    authIO.say('Paste the key and press Enter (input hidden):')
    key = await authIO.hidden()
  }
  if (!key) throw new Refused('No key supplied')
  let [b] = existing ? [existing] : await host.graph.apply(asked!)
  let trusted = {
    graph: {
      read: host.graph.read,
      apply: (b: Bundle[]) => host.graph.apply(b, { trusted: true }),
    },
    vault: host.vault,
  }
  // Before the key arrives, so it is never held without its limit.
  if (calls) await limitCalls(trusted, b.entity.eid, calls)
  await connect({ graph: host.graph, vault: host.vault }, b.entity.eid, {
    key,
  }, as)
  if (mints) await allowMinting(trusted, b.entity.eid, mints)
  await git(name, context)
}

let connection = (b: Bundle) => (b[CONNECTION] ?? {}) as Comp

// The person's connections that hold a credential, oldest first.
let held = async (host: Host): Promise<Bundle[]> =>
  (await list(host.graph.read, await owning(host)))
    .filter((b) => b[CONNECTION] && !b[MINTED] && holds(b))

/** The names this box's vault keeps a credential under, and the account
 * where one is named. Never a value. */
export let kept = async (host: Host): Promise<string[]> =>
  [
    ...new Set(
      (await held(host)).map((b) => {
        let { integration, account } = connection(b)
        return account ? `${integration} (${account})` : String(integration)
      }),
    ),
  ].sort()

/** Disconnect what is kept as `name`: the account `as` names, else the one
 * connection of that name, or every one where none names an account (a key
 * pasted twice). Answers how many went. */
export let remove = async (
  host: Host,
  name: string,
  as?: string,
): Promise<number> => {
  let owner = await owning(host)
  name = await meant(host, name)
  let named = (await held(host)).filter((b) =>
    connection(b).integration == name
  )
  if (!named.length) throw new Refused(`no key is kept as ${name}`)
  let accounts = named.map((b) => connection(b).account).filter(Boolean)
  if (!as && named.length > 1 && accounts.length) {
    throw new Refused(
      `${name} is kept for several accounts (${
        accounts.join(', ')
      }): name one with --as`,
    )
  }
  let going = as ? [(await pick(host.graph.read, owner, name, as))!] : named
  for (let b of going) {
    await disconnect({ graph: host.graph, vault: host.vault }, b.entity.eid)
  }
  return going.length
}

/** Send a request through the person's connection to `name`, the account `as`
 * names among several, its credential added on the way (`call`). */
export let send = async (
  host: Host,
  name: string,
  req: Request,
  as?: string,
  fetch?: typeof globalThis.fetch,
): Promise<Response> => {
  let owner = await owning(host)
  let integration = await meant(host, name)
  let b = as
    ? await pick(host.graph.read, owner, integration, as)
    : (await held(host)).find((b) => connection(b).integration == integration)
  if (!b) throw new Refused(`no key is kept as ${name}`)
  return call(
    { graph: host.graph, vault: host.vault, fetch },
    b.entity.eid,
    req,
  )
}

// What `--mints` says, as the object it is.
let mintsOf = (said: unknown): Record<string, unknown> | undefined => {
  if (said == null) return undefined
  try {
    let v = JSON.parse(String(said))
    if (v && typeof v == 'object' && !Array.isArray(v)) return v
  } catch { /* refused below */ }
  throw new Refused('--mints is a JSON object of what may be minted')
}

// What `--calls` says, as the list it is.
let callsSaid = (said: unknown): unknown[] | undefined => {
  if (said == null) return undefined
  try {
    let v = JSON.parse(String(said))
    if (Array.isArray(v)) return v
  } catch { /* refused below */ }
  throw new Refused('--calls is a JSON list of calls: ["GET https://…"]')
}

export let auth: CliCommand['run'] = async (args, host, context) => {
  let mints = mintsOf(args.mints)
  let calls = callsSaid(args.calls)
  if (args.key) {
    let name = typeof args.name == 'string' ? args.name : undefined
    await keep(
      host,
      context,
      name,
      typeof args.as == 'string' ? args.as : context.as,
      undefined,
      { mints, calls },
    )
    context.out(`${name} connected.`)
    return 0
  }
  let connected = await authorizeCLI(
    authorize({
      graph: host.graph,
      vault: host.vault,
      owner: await person(host),
    }, { ...yaksApp({ graph: host.graph, vault: host.vault }), mints, calls }),
    typeof args.name == 'string' ? args.name : undefined,
    undefined,
    typeof args.as == 'string' ? args.as : context.as,
  )
  await git(args.name, context)
  context.out(connected)
  return 0
}
