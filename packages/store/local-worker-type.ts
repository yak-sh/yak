import type { Bundle } from '@yaks/graph'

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
}
