// What serves a Worker: its deployments and versions, read from Cloudflare's
// API with the credentials Wrangler holds, and what a deployment says about
// the commit it serves. A deploy reads its Workers' deployments about nine
// times; each read through Wrangler was a node process of its own, about 2 s
// of CPU, where one `wrangler auth token` now serves them all.
import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { command as spawnCommand } from '@yaks/process/command'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import { type Account, accountUrl, answered, resent } from './api.ts'

import type { Reads, Version } from './serving.ts'

export * from './serving.ts'

/// environment(['--env', 'staging']) -> 'staging'
/// environment(['-e', 'staging']) -> 'staging'
/// environment(['--env=staging']) -> 'staging'
/// environment([]) -> undefined
/** The environment `--env` arguments name. */
export let environment = (env: string[]): string | undefined => {
  let at = env.findIndex((a) => a == '--env' || a == '-e')
  return at >= 0
    ? env[at + 1]
    : env.find((a) => a.startsWith('--env='))?.slice('--env='.length)
}

/// envs(['deploy', '--env', 's', '-c', 'a.toml']) -> ['--env', 's']
/// envs(['--env=s', 'deploy']) -> ['--env=s']
/** A command's `--env` arguments, as it wrote them. */
export let envs = (args: string[]): string[] =>
  args.flatMap((a, i) =>
    a == '--env' || a == '-e'
      ? [a, args[i + 1]]
      : a.startsWith('--env=')
      ? [a]
      : []
  )

type Config = {
  name?: string
  account_id?: string
  vars?: Record<string, string>
  env?: Record<
    string,
    { name?: string; account_id?: string; vars?: Record<string, string> }
  >
}

/// vars('[vars]\nCF_ZONE="z"').CF_ZONE -> 'z'
/// vars('[vars]\nA="1"\n[env.s.vars]\nA="2"', 's').A -> '2'
/** The plain-text variables a config gives an environment's Worker. */
export let vars = (toml: string, env?: string): Record<string, string> => {
  let config = parse(toml) as Config
  return (env ? config.env?.[env]?.vars : config.vars) ?? {}
}

/// script('name="yak"\naccount_id="a"', 'staging').name -> 'yak-staging'
/// script('name="yak"\naccount_id="a"\n[env.staging]\nname="s"', 'staging').name -> 's'
/// script('name="yak"\naccount_id="a"').account -> 'a'
/** The script and account a config names in an environment, as Wrangler
 * resolves them: an environment without a name of its own appends its own. */
export let script = (
  toml: string,
  env?: string,
): { account: string | undefined; name: string | undefined } => {
  let config = parse(toml) as Config
  let named = env ? config.env?.[env] : undefined
  return {
    account: named?.account_id ?? config.account_id ??
      system.env.get('CLOUDFLARE_ACCOUNT_ID'),
    name: named?.name ?? (env ? `${config.name}-${env}` : config.name),
  }
}

/** The headers Wrangler's own credentials answer with: an API token, an
 * OAuth token it refreshed, or a global key and its email. */
export let credentials = async (
  wrangler: string[],
  cwd: string,
): Promise<Record<string, string>> => {
  let r = await spawnCommand(wrangler[0], {
    args: [...wrangler.slice(1), 'auth', 'token', '--json'],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  if (!r.success) {
    throw Error(`wrangler auth token: ${new TextDecoder().decode(r.stderr)}`)
  }
  let auth = JSON.parse(new TextDecoder().decode(r.stdout))
  return auth.type == 'api_key'
    ? { 'X-Auth-Key': auth.key, 'X-Auth-Email': auth.email }
    : { Authorization: `Bearer ${auth.token}` }
}

/** Ask Cloudflare's API about the Worker a config under `root` names, by the
 * path under its script. An answer Cloudflare or the credentials refuse is
 * thrown; `WORKERS_API` aims it at a stand-in, as it does every account call.
 * `named` turns the config's script into another asked in its place, such as
 * the host of its objects. */
export let asking = (
  root: string,
  headers: () => Promise<Record<string, string>>,
  send: (url: string, init: RequestInit) => Promise<Response> = resent,
  { WORKERS_API, named = (kernel) => kernel }:
    & Pick<Account, 'WORKERS_API'>
    & { named?: (script: string) => string } = {},
) =>
async (config: string, path: string, env: string[] = []): Promise<unknown> => {
  let { account, name } = script(
    io.readTextFileSync(join(root, config)),
    environment(env),
  )
  return answered(
    await send(
      accountUrl(
        { CF_ACCOUNT: account, WORKERS_API },
        `/workers/scripts/${named(name ?? '')}${path}`,
      ),
      { headers: await headers() },
    ),
  )
}

/** {@link Reads} through Cloudflare's API ({@link asking}), a failed one
 * unread. */
export let reads = (...to: Parameters<typeof asking>): Reads => {
  let ask = asking(...to)
  let get = (config: string, env: string[], path: string) =>
    ask(config, path, env).catch(() => undefined)
  return {
    deployments: async (config, env = []) =>
      (await get(config, env, '/deployments') as
        | { deployments?: unknown }
        | undefined)?.deployments,
    version: async (config, id, env = []) =>
      await get(config, env, `/versions/${encodeURIComponent(id)}`) as
        | Version
        | undefined,
  }
}
