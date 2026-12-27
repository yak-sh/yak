// Lend the browse door (@yaks/admin/browse-door) this Worker's directory and
// sign-in.
import { browseDoor } from '@yaks/admin/browse-door'
import { copyOf } from '@yaks/directory/directory-copy'
import { adminWho } from './asking.ts'
import * as dirPart from './directory.ts'
import { directory, stamping } from './directory.ts'
import { bound, type Env } from './env.ts'
import { sessionAt } from './session.ts'

export let fetch = browseDoor<Env>({
  sessionAt,
  adminWho,
  stamping,
  directory: (env) =>
    directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      copy: copyOf(env),
      time: env.CLOCK,
    }),
})
