// What this Worker lends an app's uploads (@yaks/serving/app-uploads).
import { type AppUploads, appUploads } from '@yaks/serving/app-uploads'
import { declarationOf } from './declaration.ts'
import { storeAt } from './directory.ts'
import type { Env } from './env.ts'
import { servableOf } from './files.ts'
import { fullFiles } from './usage.ts'

export let {
  acceptsOf,
  keptAt,
  uploadOf,
  filed,
  belowFloor,
  uploaded,
  servedTo,
  blobDoor,
}: AppUploads<Env> = appUploads<Env>({
  declarationOf,
  room: (env, space, writes) => fullFiles(env, space, writes),
  servable: (env, space, app, sha, eid, cache) =>
    servableOf(env, app, storeAt(space, app, env), sha, eid, cache),
})
