// What this Worker lends the public pages' runtime
// (@yaks/release/public-serving): Cloudflare's entrypoint, the directory's
// object and the documentation pages.
import { waitUntil, WorkerEntrypoint } from 'cloudflare:workers'
import { DIRECTORY } from '@yaks/platform/names'
import {
  publicServing,
  type PublicServingEnv,
  type PublicServingHost,
} from '@yaks/release/public-serving'
import type { Env } from '../env.ts'
import { childrenOf } from '@yaks/platform/hosted-children'

type Bound = PublicServingEnv & Pick<Env, 'STORE'>

export let { Site, Files } = publicServing<Bound>({
  base: WorkerEntrypoint as unknown as PublicServingHost<Bound>['base'],
  retain: waitUntil,
  directory: (env) =>
    childrenOf(env.STORE).child(DIRECTORY.kind, DIRECTORY.name),
  docs: async (req, env, path) =>
    (await import('../docs.ts')).answer(req, env, path),
})

export default { fetch: () => new Response(null, { status: 404 }) }
