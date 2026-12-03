import { appCopy as copy } from '@yaks/platform/page-copy'
import type { Env } from './env.ts'
import { fileText, ofRelease } from './files.ts'

export * from '@yaks/platform/page-copy'

export let appCopy = (
  env: Env,
  eid: string,
  prefix: string,
  source: string,
  req?: Request,
  mount?: string,
) =>
  copy(
    (path) => fileText(env, eid, prefix, source, path),
    ofRelease,
    prefix,
    req,
    mount,
  )
