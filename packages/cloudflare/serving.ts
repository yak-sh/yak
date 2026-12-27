// What a Worker's deployments say it serves, and the commits they name. Pure,
// so a Worker can read its own; ./deployed reads them with Wrangler's login.

/** A Worker's version, as far as a deploy reads one. */
export type Version = { id?: string; annotations?: Record<string, string> }

/** One of a Worker's deployments: which versions serve what share of its
 * traffic, since when, and its annotations (`workers/message`,
 * `workers/triggered_by`). */
export type Deployment = {
  id?: string
  created_on: string
  versions: { version_id: string; percentage: number }[]
  annotations?: Record<string, string>
}

/** A deploy's reads of what serves, by the Worker's config (from the door's
 * root) and the command's `--env` arguments. A read Cloudflare or the
 * credentials will not answer is undefined; its caller treats it as unread. */
export type Reads = {
  deployments: (config: string, env?: string[]) => Promise<unknown>
  version: (
    config: string,
    id: string,
    env?: string[],
  ) => Promise<Version | undefined>
}

/// shaIn('739f56b25cae820c8541a8b4a1ade2f7a6c7e9be A release module…') -> '739f56b25cae820c8541a8b4a1ade2f7a6c7e9be'
/// shaIn('yaks.app emergency rollback to 739f56b2: build path broken') -> undefined
/** The commit a version's or deployment's message leads with, written in full
 * by a deploy door (./wrangler `versionMessage`). */
export let shaIn = (message?: string): string | undefined =>
  message?.match(/^([a-f\d]{40})\b/i)?.[1].toLowerCase()

/// commitIn('inputs:x\n739f56b25cae820c8541a8b4a1ade2f7a6c7e9be\ngraph:y') -> '739f56b25cae820c8541a8b4a1ade2f7a6c7e9be'
/// commitIn('739f56b25cae820c8541a8b4a1ade2f7a6c7e9be A subject') -> '739f56b25cae820c8541a8b4a1ade2f7a6c7e9be'
/** The commit a deploy message names: the kernel's starts with it, an object
 * host's carries it on a line of its own. */
export let commitIn = (message: string): string | undefined =>
  /^([a-f\d]{40})\b/im.exec(message)?.[1].toLowerCase()

/// messageOf({ annotations: { 'workers/message': 'm' } }) -> 'm'
/// messageOf(undefined) -> ''
/** A version's or deployment's message, or nothing. */
export let messageOf = (
  release: { annotations?: Record<string, string> } | null | undefined,
): string => {
  let message = release?.annotations?.['workers/message']
  return typeof message == 'string' ? message : ''
}

/** What a rollback's deployment message starts with. Cloudflare marks one made
 * by `versions deploy`, and some made by `rollback`, as any other deployment,
 * so the message tells it. */
export let ROLLBACK = 'yaks.app emergency rollback'

/// rolledBack({ annotations: { 'workers/message': 'yaks.app emergency rollback to 739f56b2', 'workers/triggered_by': 'deployment' } }) -> true
/// rolledBack({ annotations: { 'workers/triggered_by': 'rollback' } }) -> true
/// rolledBack({ annotations: { 'workers/message': '739f56b2 A subject' } }) -> false
/** Whether an operator rolled back to what this deployment serves. */
export let rolledBack = (
  deployment: { annotations?: Record<string, string> } | null | undefined,
): boolean =>
  deployment?.annotations?.['workers/triggered_by'] == 'rollback' ||
  messageOf(deployment).startsWith(ROLLBACK)

/** The newest of a Worker's deployments. */
export let newest = <T extends { created_on: string }>(
  deployments: T[],
): T | undefined =>
  deployments.toSorted((a, b) =>
    Date.parse(b.created_on) - Date.parse(a.created_on)
  )[0]

/// sole([{ created_on: '2026-01-01', versions: [{ version_id: 'a', percentage: 100 }] }])?.versions[0].version_id -> 'a'
/// sole([{ created_on: '2026-01-01', versions: [{ version_id: 'a', percentage: 50 }, { version_id: 'b', percentage: 50 }] }]) -> undefined
/// sole('unread') -> undefined
/** The newest deployment, when it gives one version all the traffic; nothing
 * for a split, or for an answer that is not a list of deployments. */
export let sole = (deployments: unknown): Deployment | undefined => {
  if (
    !Array.isArray(deployments) ||
    deployments.some((d) =>
      !d || typeof d != 'object' || !Number.isFinite(Date.parse(d.created_on))
    )
  ) return
  let now = newest(deployments as Deployment[])
  return Array.isArray(now?.versions) && now.versions.length == 1 &&
      now.versions[0]?.percentage == 100
    ? now
    : undefined
}

/** What serves now: the newest deployment's leading version, the commit its
 * message names (a rollback's or a split's names none; its versions' do),
 * when it went live, whether an operator rolled back to it, and every version
 * that takes a share of its traffic, the largest first. */
export type Serving = {
  version: string
  versions: string[]
  sha: string | undefined
  at: string
  rollback: boolean
}

export let serving = (deployments: Deployment[]): Serving | undefined => {
  let now = newest(deployments)
  let shares = now?.versions.toSorted((a, b) => b.percentage - a.percentage)
  return now && shares?.length
    ? {
      version: shares[0].version_id,
      versions: shares.filter((v) => v.percentage > 0).map((v) => v.version_id),
      sha: now.versions.length == 1 ? shaIn(messageOf(now)) : undefined,
      at: now.created_on,
      rollback: rolledBack(now),
    }
    : undefined
}

/** The commits the versions live now were deployed from, in the environment
 * `env` names, as the message a deploy door gives each says: the newest
 * deployment's, or each serving version's when that names none. Anything
 * Cloudflare will not answer names no commit. */
export let commits = async (
  read: Reads,
  config: string,
  env: string[] = [],
): Promise<string[]> => {
  let all = await read.deployments(config, env)
  let now = serving(Array.isArray(all) ? all as Deployment[] : [])
  if (now?.sha) return [now.sha]
  let named = await Promise.all(
    (now?.versions ?? []).map(async (id) =>
      shaIn(messageOf(await read.version(config, id, env)))
    ),
  )
  return named.filter((sha) => sha != null)
}
