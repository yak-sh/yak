// Lend the managed browsers (@yaks/browser/managed-host) this Worker's directory,
// sign-ins, sessions and budget.
import { managedHost } from '@yaks/browser/managed-host'
import { reserveBrowser, settleBrowser } from '@yaks/billing/browser-spend'
import { browserSignIns } from '@yaks/connections/browser-signins'
import { vaulted } from '@yaks/connections/vault'
import { activityViewer } from '@yaks/connector/person-wire'
import { copyOf } from '@yaks/directory/directory-copy'
import { held } from '@yaks/identity/connector-grants'
import { ledger as grants } from '@yaks/identity/grants'
import { spaceMachines } from './browser-machines.ts'
import { ctxOf } from './connections.ts'
import { directory, fetch as dirFetch, stamp } from './directory.ts'
import { bound, type Env } from './env.ts'
import { ledger } from './model-spend.ts'
import { sessionAt, sessionReading } from './session.ts'
import { erasuresOf, meta } from './speaks.ts'

export { callBrowser, viewerRef } from '@yaks/browser/managed-host'

let dirOf = (env: Env) =>
  directory(bound(env.DIRECTORY, dirFetch, env), {
    copy: copyOf(env),
    time: env.CLOCK,
  })

export let {
  browserLogin,
  browserLogins,
  browserCredential,
  browserTried,
  browserVault,
  migrateBrowserSignIns,
} = browserSignIns<Env>({
  ctxOf,
  meta,
  stamp,
  erasures: (env) => erasuresOf(env, dirOf(env)),
})

export let { browserObject, managedDoor, pilotDoor, trySignIn } = managedHost<
  Env
>({
  directory: dirOf,
  machines: spaceMachines,
  login: browserLogin,
  credential: browserCredential,
  tried: browserTried,
  vault: browserVault,
  keeps: vaulted,
  stands: async (env, via, person, id) =>
    via == 'oauth'
      ? !!await held(dirOf(env), id, person)
      : !!await grants(env.OAUTH_KV, dirOf(env))?.stands(person, id),
  sessionAt: (req, env, space) => sessionAt(req, env, space),
  sessionReading: (req, env) => sessionReading(req, env),
  spend: {
    reserve: (env, ...asked) => reserveBrowser(ledger(env), ...asked),
    settle: (env, ...asked) => settleBrowser(ledger(env), ...asked),
  },
  viewer: activityViewer,
  record: (env, entities) => stamp(env, { entities }),
})
