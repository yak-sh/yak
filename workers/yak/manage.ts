// The dashboard, at the apex (@yaks/operator/manage-door), over this Worker's
// directory, stores, payments and connections. apps.ts loads this on the first
// request to `/manage`, so an isolate that only serves pages never compiles it
// (T-148886).
import { standing } from '@yaks/gallery/gallery-review'
import { pilled } from '@yaks/gallery/reputation-view'
import { type ManageDoor, manageDoor } from '@yaks/operator/manage-door'
import { agentsIn } from './agent-rows.ts'
import { warmApp, warmApps } from './app-warm.ts'
import { asking } from './asking.ts'
import { buyDomain, renewDomain } from './billing.ts'
import { spaceMachines } from './browser-machines.ts'
import { foreseen, noting, prepared, storeQuery, woken } from './build-door.ts'
import {
  connecting,
  connectionsAsked,
  connectionsRow,
  exportOf,
  linkOwn,
} from './connections.ts'
import { directoryAt } from './directory.ts'
import { billedDomains } from './domains.ts'
import type { Env } from './env.ts'
import { logoed, logoImage } from './logo.ts'
import { paymentDrawn } from './payment-reads.ts'
import { payments } from './payments.ts'
import { whoIs } from './session.ts'
import { dashboardApps, listedApps, personRows, visitsRows } from './side.ts'
import { supportFor } from './support-contracts.ts'
import { updatesDesk } from './updates.ts'

// The identity part carries the OAuth provider, whose `cloudflare:` modules
// exist only inside workerd, so it is loaded only by what asks for it.
let identity = () => import('./identity.ts')

export let manage: ManageDoor<Env> = manageDoor<Env>({
  agentsIn,
  asking,
  billedDomains,
  buyDomain,
  connecting,
  connectionsAsked,
  connectionsRow,
  dashboardApps,
  exportOf,
  foreseen,
  linkOwn,
  listedApps,
  logoed,
  logoImage,
  noting,
  paymentDrawn,
  payments,
  personRows,
  prepared,
  renewDomain,
  storeQuery,
  supportFor,
  updatesDesk,
  visitsRows,
  warmApp,
  warmApps,
  whoIs,
  woken,
  directoryAt: (env) => directoryAt(env, env),
  gallery: (app) => pilled(standing(app)),
  machines: async (env, space) =>
    env.BROWSER_MACHINES ? await spaceMachines(env, space) : [],
  pages: () => import('./operator-page.ts'),
  desk: async () => (await import('./desk-pages.ts')).desk,
  reachDoor: async (...asked) =>
    (await import('./reach-door.ts')).reachDoor(...asked),
  tasksPage: async (...asked) =>
    (await import('./tasks.ts')).tasksPage(...asked),
  sidecarFold: async (req, env, dir, person) =>
    (await import('./sidecar-fold.ts')).sidecarFold(
      req,
      dir,
      person,
      env.CLOCK,
    ),
  settingsDraft: async (...asked) =>
    (await import('./settings-draft.ts')).settingsDraft(...asked),
  numberLogin: async (...asked) =>
    (await import('./number-login.ts')).numberLogin(...asked),
  shownAnswer: async (...asked) =>
    (await import('./updates.ts')).shownAnswer(...asked),
  tool: async (ctx, name, args) =>
    (await import('./tools.ts')).TOOLS.find((t) => t.name == name)!
      .run(ctx, args),
  pageTool: (env, dir, person) => async (name, args) =>
    (await import('./space-pages.ts')).pageTool(env, dir, person)(name, args),
  spaceHeld: async (...asked) =>
    (await import('./space-pages.ts')).spaceHeld(...asked),
  peopleApply: async (...asked) =>
    (await import('./people-writes.ts')).peopleApply(...asked),
  fundSettings: async (...asked) =>
    (await import('./sale-bindings.ts')).fundSettings(...asked),
  settle: async (env, person) => (await identity()).settle(env, person),
  services: async (env, person, dir) =>
    (await identity()).services(env, person, dir),
  keptAhead: async (env) => (await import('./chat.ts')).keptAhead(env),
  ownLinks: async (...asked) => (await import('./chat.ts')).ownLinks(...asked),
  waysOf: async (...asked) =>
    (await import('./operator-ways.ts')).waysOf(...asked),
})
