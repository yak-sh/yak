// Shep's door to the support threads (@yaks/operator/support-door), over this
// Worker's directory and sign-in.
import { supportThreads } from '@yaks/operator/support-door'
import { adminWho } from './asking.ts'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import { meta } from './speaks.ts'

export { PATH } from '@yaks/operator/support-door'

export let fetch = supportThreads<Env>({
  directory: (env) =>
    dirPart.directory(bound(env.DIRECTORY, dirPart.fetch, env)),
  meta: (env) => meta(env),
  adminWho,
})
