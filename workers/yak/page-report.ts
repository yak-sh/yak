// What this Worker lends the platform pages' report doors
// (@yaks/serving/page-report): who a session names, and whether they are a test.
import type { Host } from '@yaks/platform/host'
import { pageReports } from '@yaks/serving/page-report'
import { directory, fetch as directoryFetch } from './directory.ts'
import { bound, type Env } from './env.ts'
import { sessionPerson } from '@yaks/identity/session'

type Bound =
  & Host
  & Pick<
    Env,
    'SESSION_SECRET' | 'ERRORS' | 'ENVIRONMENT' | 'CF_VERSION_METADATA'
  >

export let { answer, interactions } = pageReports<Bound>({
  person: sessionPerson,
  tested: (env, person) => {
    let whole = env as Env
    return directory(bound(whole.DIRECTORY, directoryFetch, whole))
      .tested(person)
  },
})
