// yak-git: the directory's `git` worker (@yaks/directory/git-worker), rung
// through a Queue, so one run may take minutes.
import { gitWorker } from '@yaks/directory/git-worker'
import type { Namespace } from '@yaks/durable-object/door'
import type { Bucket } from '@yaks/blob'
import { meta } from '@yaks/platform/meta'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { gitRuns } from '@yaks/release/git-runs'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { childrenOf } from '../machine.ts'

type Env = Bindings & {
  STORE: Namespace
  BLOBS: Bucket
  APEX: string
  CF_VERSION_METADATA?: { id: string }
}

let worker = gitWorker<Env>((env) => {
  let { BLOBS, APEX } = env
  let children = childrenOf(env.STORE)
  let lent = { STORE: children, BLOBS, APEX }
  return {
    children,
    headers: { 'x-yak-kernel': '1', 'x-store': PLATFORM_STORE },
    query: '/query?trusted=1',
    version: env.CF_VERSION_METADATA?.id,
    // A build holds up to 32 MB of a pack on its way to the bucket.
    max: 2,
    git: { app: gitRuns(lent, () => meta(lent)) },
    report: (error, request) => caught(error, { request }),
  }
})

export default {
  queue: (
    batch: { messages: readonly { body: unknown }[] },
    env: Env,
  ): Promise<void> => observed(env, 'git', () => worker.queue(batch, env)),
}
