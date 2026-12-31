// Signing in (@yaks/identity/signin-door) and closing spaces
// (@yaks/directory/closing), over this Worker's directory, mail, phones,
// Operators and pages.
import { closingOf } from '@yaks/directory/closing'
import { FULL, siteOf, worded } from '@yaks/directory/newcomer'
import { type SignIn, signInOf } from '@yaks/identity/signin-door'
import { linked } from '@yaks/identity/signin-preview'
import { installVersion } from '@yaks/serving/install-icons'
import { asking, withAuth } from './asking.ts'
import { woken } from './build-door.ts'
import * as dirPart from './directory.ts'
import { reviewedDns, trashedDomain } from './domains.ts'
import { retiredStorage } from './durable-retirement.ts'
import { bound, type Env } from './env.ts'
import {
  erase,
  refused,
  trashedAccount,
  trashedApp,
  trashedCredential,
  trashSpace,
} from './erase.ts'
import { door, joining, taken } from './invite.ts'
import { letterRows, mailable } from './mail-host.ts'
import { keep, oneBuild, openBuild, previewed } from './newcomer.ts'
import { heldNumber, trashedNumber } from './number-trash.ts'
import { lost } from '@yaks/site/status-pages'
import { phoneOf, textable } from './phones.ts'
import {
  browsing,
  minted,
  sessionAt,
  sessionStart,
  signedOut,
} from './session.ts'
import {
  acted,
  askAllow,
  askCode,
  askConfirm,
  askDelete,
  askEmail,
  askHandoff,
  askLink,
  askRestore,
  deleted,
} from './signin-pages.ts'
import { meta } from './speaks.ts'
import { trashedTunnel } from './tunnel.ts'

let dirOf = (env: Env) =>
  dirPart.directory(bound(env.DIRECTORY, dirPart.fetch, env))

let { closing, confirming, choose } = closingOf<Env>({
  directory: dirOf,
  browser: (env, req) => signIn.browser(env, req),
  secret: (env) => signIn.secret(env),
  refused,
  trashSpace,
  erase,
  kinds: [
    trashedApp,
    trashedAccount,
    heldNumber,
    trashedNumber,
    trashedDomain,
    reviewedDns,
    trashedCredential,
    retiredStorage,
    trashedTunnel,
  ],
  pages: { askDelete, deleted, askConfirm, acted, lost },
})
export { choose }

let signIn: SignIn<Env> = signInOf<Env>({
  directory: dirOf,
  meta: (env) => meta(env),
  asking,
  withAuth,
  endAll: async (env, person) =>
    await (await import('./browser-sessions.ts')).endAll(env, person),
  appAt: async (...asked) =>
    (await import('@yaks/connector/app-mcp-door')).appAt(...asked),
  browsing,
  minted,
  sessionAt,
  sessionStart,
  signedOut,
  door,
  joining,
  taken,
  cards: {
    acted,
    askAllow,
    askCode,
    askEmail,
    askHandoff,
    askLink,
    askRestore,
    lost,
  },
  seeding: (env) => dirPart.seeding(meta(env)),
  previewOf: (env, back) =>
    linked(
      env,
      back,
      dirOf(env),
      async (space, app) =>
        (await import('@yaks/gallery/app-picture')).pictureOf(env, space, app),
      async (space, app) =>
        (await import('@yaks/gallery/app-picture')).shotOf(space, app, env),
    ),
  installVersion,
  letterRows,
  mailable,
  textable,
  phoneOf: (env) => phoneOf(env),
  plans: async (env) => (await import('./payments.ts')).plans(env),
  connected: async (...asked) =>
    (await import('./whereabouts.ts')).connected(...asked),
  woken: (env, space) => void woken(env, space),
  storeSend: async (...asked) =>
    (await import('./build-door.ts')).storeSend(...asked),
  search: async (...asked) => (await import('./jump.ts')).search(...asked),
  pencil: async (...asked) => (await import('./site.ts')).pencil(...asked),
  closing,
  confirming,
  newcomers: { FULL, siteOf, worded, keep, oneBuild, openBuild, previewed },
})
export let {
  agents,
  appSignInPage,
  codeCheck,
  disconnectAgent,
  fetch,
  handoff,
  joined,
  oauthGrants,
  services,
  settle,
  textedIn,
  unheld,
} = signIn
