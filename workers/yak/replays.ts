// yaks.app's own pages recorded for replay (@yaks/replay, T-5561): the door
// their recorder posts to, at the apex's `/api/replay`, and the platform
// store and bucket the admin's Replays pages read (admin.ts). A post counts
// only from a page of ours in a person's browser, as a page's report does
// (page-report.ts `fromOurs`, @yaks/platform/visitor `isPerson`): any other
// is answered alike and kept nowhere. Each page view is a `replay` row in the
// platform store and its chunks are blobs under `replay/` in the platform's
// bucket, forgotten 90 days on (facets/replay-effects.ts).
import { answer, type Keeping, type Rows } from '@yaks/replay'
import { isPerson } from '@yaks/platform/visitor'
import type { Env } from './env.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { fromOurs } from '@yaks/platform/host'
import { r2RawObjects } from '@yaks/platform/bucket'
import { REPLAY } from './sheets.ts'

/** The platform store, as the replay package reads and writes it. */
export let rowsOf = (env: Pick<Env, 'STORE' | 'META' | 'CLOCK'>): Rows => ({
  query: (q) => meta(env).query(q),
  apply: (bundles) => meta(env).apply(bundles, KERNEL),
})

/** Where the replay package keeps chunks and reads them back. */
export let keepingOf = (env: Env): Keeping & {
  objects: ReturnType<typeof r2RawObjects>
} => ({ rows: rowsOf(env), objects: r2RawObjects(env.BLOBS) })

/** The door a page's recorder posts to. */
export let door = (req: Request, env: Env): Promise<Response> | Response =>
  req.method == 'POST' && !(fromOurs(req, env) && isPerson(req))
    ? new Response(null, { status: 204 })
    : answer(req, keepingOf(env), REPLAY.skip)
