// The platform admin's pages (@yaks/admin/admin-door), over this Worker's
// directory, sign-in, Operators, analytics and support contracts.
import { adminDoor } from '@yaks/admin/admin-door'
import { adminWho } from './asking.ts'
import { builderOf, storeInspect } from './build-door.ts'
import { directory, fetch, stamping } from './directory.ts'
import { bound, type Env } from './env.ts'
import { keyed } from './platform-keys.ts'
import { drawn } from './render/mod.ts'
import { keepingOf } from './replays.ts'
import { sessionAt } from './session.ts'
import { directoryStore, meta } from './speaks.ts'
import {
  allSupport,
  setupWaiting,
  supportFor,
  todayOf,
} from './support-contracts.ts'
import { ledgerOf } from './visit.ts'

export let { answer, funnelDoor } = adminDoor<Env>({
  sessionAt,
  adminWho,
  stamping,
  drawn,
  supportFor: (env, space) => supportFor(env, space),
  allSupport,
  setupWaiting,
  todayOf,
  directory: (env) => directory(bound(env.DIRECTORY, fetch, env)),
  meta: (env) => meta(env),
  store: (env) => meta(env).door ?? directoryStore(env),
  builder: builderOf,
  ledger: ledgerOf,
  ads: async (env, dir) =>
    (await import('./ad-reports.ts')).adReports(env, dir),
  replays: keepingOf,
  creditKey: async (env) => (await keyed(env)).ELEVENLABS_API_KEY,
  speechKeyed: async (env) => (await import('./speech.ts')).speechKeyed(env),
  operatorWork: (env, space, who) =>
    storeInspect(env, space, who, { read: 'work' }),
  operatorSpending: (env, space, who, open) =>
    storeInspect(env, space, who, { read: 'spending', details: true, open }),
  conversation: async (...asked) =>
    (await import('./operator-page.ts')).conversationOf(...asked),
  storeAnswer: async (...asked) =>
    (await import('./operator-page.ts')).storeAnswer(...asked),
  deskPages: async () => (await import('./desk-pages.ts')).desk,
  connectionsRow: async (...asked) =>
    (await import('./connections.ts')).connectionsRow(...asked),
})
