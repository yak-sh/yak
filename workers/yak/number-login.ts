// The softphone sign-in page (@yaks/dashboard/number-login), over this Worker's
// numbers and pages.
import { numberLogin as login } from '@yaks/dashboard/number-login'
import type { Space } from '@yaks/platform/directory-types'
import type { Directory } from './directory.ts'
import type { Env } from './env.ts'
import { keeping } from './numbers.ts'
import { nothingHere } from '@yaks/site/status-pages'
import { page } from '@yaks/site/document'

export let numberLogin = (
  req: Request,
  env: Env,
  dir: Directory,
  space: Space,
  person: string,
  eid: string,
) =>
  login(
    {
      lines: () => dir.lines(space),
      keeping: () => keeping(env),
      page: (at, part) => page(env, at, part),
      nothingHere: () => nothingHere(env),
    },
    req,
    person,
    eid,
  )
