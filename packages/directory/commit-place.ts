// Where a commit of the platform's own source has got to: whether main contains
// it, and whether what yaks.app serves now does. Both are asked when somebody
// reads, of the repository and of Cloudflare, so neither is anyone's claim.
import { accountUrl, answered, resent } from '@yaks/cloudflare/api'
import { messageOf, shaIn, sole } from '@yaks/cloudflare/serving'
import { contains, headOf } from '@yaks/git/ancestry'
import { REPO } from '@yaks/platform/names'
import { caught } from '@yaks/workerd/defects'
import { sharing } from '@yaks/workerd/shared'

/** The Worker's names this reads. The kernel holds the account's token; a
 * Worker without it asks the kernel through APP_DISPATCH. */
export type Env = {
  CF_ACCOUNT?: string
  WORKERS_API?: string
  CF_WORKERS_TOKEN?: string
  WORKER_NAME?: string
  SOURCE_REPO?: string
  APP_DISPATCH?: { liveCommits?: () => Promise<string[]> }
}

/** Whether main and what is live contain a commit, null where unread. */
export type Place = { main: boolean | null; live: boolean | null }

// A person may be waiting on the page.
let WAIT = 5_000

// Whether one commit's history contains another never changes.
let held = new Map<string, boolean>()

/** The commits the kernel's live versions were deployed from. */
export let liveCommits = async (env: Env): Promise<string[]> => {
  if (!env.CF_WORKERS_TOKEN) {
    return await env.APP_DISPATCH?.liveCommits?.() ?? []
  }
  let ask = async (path: string) =>
    await answered(
      await resent(
        accountUrl(env, `/workers/scripts/${env.WORKER_NAME ?? 'yak'}${path}`),
        {
          headers: { authorization: `Bearer ${env.CF_WORKERS_TOKEN}` },
          // `answered` refuses a redirect. workerd throws on `error`.
          redirect: 'manual',
          signal: AbortSignal.timeout(WAIT),
        },
        { resends: 0 },
      ),
    ) as Record<string, unknown>
  let serving = sole((await ask('/deployments')).deployments)
  let id = serving?.versions[0]?.version_id
  if (!id) return []
  let sha = serving?.annotations?.['workers/triggered_by'] == 'rollback'
    ? undefined
    : shaIn(messageOf(serving))
  sha ??= shaIn(messageOf(await ask(`/versions/${encodeURIComponent(id)}`)))
  return sha ? [sha] : []
}

/** Where each of these commits has got to, by its full id. What cannot be read
 * is null and reported, so a thread still opens. */
export let placesOf =
  (env: Env) => async (shas: string[]): Promise<Map<string, Place>> => {
    let repo = env.SOURCE_REPO ?? REPO
    let unread = (error: unknown) => {
      caught(error, { request: 'read where a commit has got to' })
      return null
    }
    let [head, live] = await Promise.all([
      headOf(repo, 'main', { signal: AbortSignal.timeout(WAIT) })
        .catch(unread),
      liveCommits(env).catch(unread),
    ])
    let within = (at: string, sha: string) =>
      sharing(
        held,
        `${repo} ${at} ${sha}`,
        () => contains(repo, at, sha, { signal: AbortSignal.timeout(WAIT) }),
        1_000,
      )
    let place = async (sha: string): Promise<Place> => {
      let [main, served] = await Promise.all([
        head ? within(head, sha).catch(unread) : null,
        live?.length
          ? Promise.all(live.map((at) => within(at, sha)))
            .then((all) => all.every(Boolean), unread)
          : null,
      ])
      return { main, live: served }
    }
    return new Map(
      await Promise.all(
        shas.map(async (sha) => [sha, await place(sha)] as const),
      ),
    )
  }
