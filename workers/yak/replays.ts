// yaks.app's own pages recorded for replay (@yaks/replay, T-5561): the door
// their recorder posts to, at the apex's `/api/replay`, and the platform
// store and bucket the admin's Replays pages read (admin.ts). A post counts
// only from a page of ours in a person's browser, as a page's report does
// (page-report.ts `fromOurs`, @yaks/visits/visitor `isPerson`): any other
// is answered alike and kept nowhere. Each page view is a `replay` row in the
// platform store and its chunks are blobs under `replay/` in the platform's
// bucket, forgotten 90 days on (@yaks/replay/effects).
import { answer, type Keeping, type Rows } from '@yaks/replay'
import { broughtBy } from '@yaks/visits/platform-arrival'
import { isPerson } from '@yaks/visits/visitor'
import type { Env } from './env.ts'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { fromOurs } from '@yaks/platform/host'
import { r2RawObjects } from '@yaks/platform/bucket'
import { REPLAY } from '@yaks/site/sheets'

/** The platform store, as the replay package reads and writes it. */
export let rowsOf = (env: Pick<Env, 'STORE' | 'META' | 'CLOCK'>): Rows => ({
  query: (q) => meta(env).query(q),
  apply: (bundles) => meta(env).apply(bundles, KERNEL),
})

/** Where the replay package keeps chunks and reads them back. */
export let keepingOf = (env: Env): Keeping & {
  objects: ReturnType<typeof r2RawObjects>
} => ({ rows: rowsOf(env), objects: r2RawObjects(env.BLOBS) })

/** The door a page's recorder posts to. Of the post's cookies it reads only
 * the arrival's (`broughtBy`), never whose session it is. */
export let door = (req: Request, env: Env): Promise<Response> | Response =>
  req.method == 'POST' && !(fromOurs(req, env) && isPerson(req))
    ? new Response(null, { status: 204 })
    : answer(req, keepingOf(env), REPLAY.skip, broughtBy(req))
