// The platform admin's pages (@yaks/admin/admin-door), over this Worker's
// directory, sign-in, Operators, analytics and support contracts.
import { adminDoor } from '@yaks/admin/admin-door'
import { checkAnswer, peerAnswer } from '@yaks/admin/secret-check'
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

// The secrets the check reads by default: the ones a mistake in mode or
// sameness would cost most (T-12609).
let SECRETS = [
  'STRIPE_KEY',
  'STRIPE_PUBLISHABLE_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_CONNECT_WEBHOOK_SECRET',
  'SESSION_SECRET',
  'VAULT_KEY',
  'RESEND_WEBHOOK_SECRET',
]

/** The owner's secret check (@yaks/admin/secret-check), against the Worker's
 * settings as its platform keys overlay them. */
export let secretDoor = async (req: Request, env: Env): Promise<Response> => {
  let dir = directory(bound(env.DIRECTORY, fetch, env))
  let meta = await dir.platform()
  return checkAnswer(req, await keyed(env) as never, {
    who: async (req) =>
      meta
        ? await adminWho(env, req, (person) => dir.role(meta, person))
        : { person: null, role: null },
    write: stamping(env),
    names: SECRETS,
    peers: env.APEX == 'yaks.fyi' ? ['yaks.app'] : ['yaks.fyi'],
  })
}

/** The peer's side of the check: only the default names, rate-limited. */
export let secretPeerDoor = async (
  req: Request,
  env: Env,
): Promise<Response> =>
  peerAnswer(req, await keyed(env) as never, SECRETS, env.SIGNIN_RATE)
