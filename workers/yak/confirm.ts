// Asking for an act only a person may confirm (@yaks/identity/confirm), over
// this Worker's mail.
import type { Kind } from '@yaks/dashboard/confirm-kind'
import { requested as request } from '@yaks/identity/confirm'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { mail } from './mail-host.ts'

export let requested = <T>(
  env: Env,
  dir: Pick<Directory, 'emailAt'>,
  space: Space,
  person: string,
  kind: Kind<T, Env>,
  target: string,
  t: T,
) =>
  request(
    { env, secret: env.SESSION_SECRET, mail: mail(env) },
    dir,
    space,
    person,
    kind,
    target,
    t,
  )
