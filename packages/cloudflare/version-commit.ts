// The commit a Worker's version was built from, read by the Worker itself. The
// deploy door writes it in the version's message (./wrangler.ts
// `versionMessage`). Imports no process code, so a Worker can load it.
import { type Account, accountUrl, answered, resent } from './api.ts'
import { commitIn, messageOf, type Version } from './serving.ts'

/** The source commit of `script`'s version `id`, or nothing where its message
 * names none. A version deployed again under a later commit answers the one
 * its bytes were built from. */
export let versionCommit = async (
  env: Account & { CF_WORKERS_TOKEN?: string },
  script: string,
  id: string,
  go?: typeof fetch,
): Promise<string | undefined> => {
  if (!env.CF_WORKERS_TOKEN) throw new Error('CF_WORKERS_TOKEN is missing')
  let found = await answered(
    await resent(
      accountUrl(
        env,
        `/workers/scripts/${encodeURIComponent(script)}/versions/${
          encodeURIComponent(id)
        }`,
      ),
      { headers: { authorization: `Bearer ${env.CF_WORKERS_TOKEN}` } },
      go ? { fetch: go } : {},
    ),
  )
  return commitIn(messageOf(found as Version))
}
