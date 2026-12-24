import type { Actor, Bundle } from '@yaks/graph'

export type LocalWorker = {
  /** its answer to a request, whose 404 is its pass; null where the release
   * has no worker */
  page: (req: Request) => Promise<Response | null>
  /** one declared command, answered as its call's result */
  command: (
    path: string,
    args: Record<string, unknown>,
    call: Bundle,
  ) => Promise<Bundle[]>
  /** who a request through one of the worker's doors is from: the app, null
   * for its visitor, and undefined for a request that came another way. A
   * grant this host did not seal, or one that expired, is refused. */
  from: (req: Request) => Promise<Actor | null | undefined>
}

