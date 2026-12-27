// What yaks.app lends routing and access (@yaks/serving/app-access).
import { asking } from './asking.ts'
import { held as sessionHeld } from './browser-sessions.ts'
import * as dirPart from './directory.ts'
import { appRoleStanding, directory, url as urlOf } from './directory.ts'
import { bound, type Env } from './env.ts'
import { childrenOf, lentStore } from '@yaks/platform/hosted-children'
import { paged } from './page-token.ts'
import { nothingHere, passEnded } from '@yaks/site/status-pages'
import { newcomer, sessionPerson } from '@yaks/identity/session'
import { sessionReading, whoIs } from './session.ts'
import { meta } from './speaks.ts'
import { appRows, queryStore } from './store-api.ts'
import { ledgerOf } from './visit.ts'
import {
  agentBearer,
  agentCaller,
  agentDenied,
} from '@yaks/connector/app-agent'
import { copyOf, regionalOf } from '@yaks/directory/directory-copy'
import { gitLoan } from '@yaks/directory/directory-git'
import { scheduleBy } from '@yaks/directory/used'
import { granted, grantedStore, itsApp } from '@yaks/release/app-worker-grant'
import { type AppAccess, appAccesses } from '@yaks/serving/app-access'
import { reaching } from '@yaks/store/attached'

export let { routeApp, appAccess, queryAnswer }: AppAccess<Env> = appAccesses<
  Env
>({
  directory: (env, { region, ...read }) => {
    let door = region && regionalOf(env.SERVING_COPY, region)
    return directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      ...read,
      git: gitLoan(lentStore(env)),
      copy: copyOf(env),
      time: env.CLOCK,
      memory: env.STORE && childrenOf(env.STORE),
      regional: region && door
        ? { region, door, spaces: env.REGIONAL_ROUTE_SPACES }
        : undefined,
    })
  },
  sessionPerson,
  sessionReading,
  whoIs,
  newcomer,
  asking: (env, req) => asking(env, req),
  paged,
  reaches: (env, app) => reaching(meta(env), app),
  agentBearer,
  agentCaller: (env, req, path, app, dir, seat) =>
    agentCaller(
      req,
      path,
      app.eid,
      env.SESSION_SECRET,
      (grant) => sessionHeld(env, grant, dir),
      seat,
    ),
  agentDenied,
  itsApp,
  granted,
  grantedStore,
  verifyService: async (env, dir, service) =>
    (await import('./service-call.ts')).verifyService(env, dir, service),
  appRoleStanding,
  joinable: async (...asked) => (await import('./join.ts')).joinable(...asked),
  ledgerOf,
  urlOf: (space, app, env) => urlOf(space, app, env),
  used: (env, who, app) => scheduleBy(lentStore(env), who, app),
  nothingHere,
  passEnded,
  appRows,
  queryStore,
})
