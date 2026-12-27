// What writing a draft's files (@yaks/platform/draft-files) is lent here: the
// bucket, the directory, the drawing Worker, the space's room and its previews.
import { gitLoan } from '@yaks/directory/directory-git'
import { lentStore } from '@yaks/platform/hosted-children'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { Drafting } from '@yaks/release/draft-files'
import { drawn } from '@yaks/model/raster'
import { caught } from '@yaks/workerd/defects'
import * as dirPart from './directory.ts'
import { type Directory, directory } from './directory.ts'
import { bound, type Env } from './env.ts'
import { watching } from './preview.ts'
import { fullAt } from './usage.ts'
import { scheduleUse } from '@yaks/directory/used'

export let draftHost = (
  env: Env,
  dir: Directory = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
    git: gitLoan(lentStore(env)),
  }),
): Drafting => ({
  raw: r2RawObjects(env.BLOBS),
  directory: dir,
  drawn: (svg, app) => drawn(env, svg, app, caught),
  full: (space, sent) => fullAt(env, space, sent),
  watching: (space, app, person) => watching(env, space, app, person),
  used: (app) => scheduleUse(lentStore(env), app.eid),
})
