// Connections on yaks.app (D-38019), over this Worker. What a connection is,
// and every verb over one, is @yaks/connections'; the page, its sign-in and its
// doors are @yaks/platform's. This file lends them the Worker's directory,
// mail, pages, chat, phone lines and mailboxes.
//
// A connection lives in the directory, owned by a space or by a person, and
// its credential in the vault (vault.ts). The directory keeps the handle and
// seals the key once the write has committed (graph.ts), and the write is
// answered after that, so the page drawn after a paste already says whether
// the key was saved.
import { appStore, directory } from './directory.ts'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import { connectionReads } from '@yaks/connections/connection-reads'
import { connectionSettling } from '@yaks/connections/connection-settling'
import { chatRows, connectionRows } from '@yaks/connections/connections-rows'
export { chatRows }
import {
  type ConnectionSignIn,
  connectionSignIn,
} from '@yaks/connections/connection-signin'
import { connectionActs } from '@yaks/connections/connection-acts'
import { connectionDoors } from '@yaks/connections/connection-doors'
import { connectionApps } from '@yaks/connections/connection-apps'
import { recoveryAt, spaceExport } from '@yaks/connections/recovery'
import { passkeysOf, proved, relying } from '@yaks/identity/passkeys'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import { workerKeys } from './platform-keys.ts'
import { erasuresOf, meta } from './speaks.ts'
import { letterRows, mail } from './mail-host.ts'
import { lapsed, whoIs } from './session.ts'
import { held as live } from './browser-sessions.ts'
import { EID } from '@yaks/tools/arguments'
export { EID }
import { hold, take, waiting } from './attempts.ts'

type Reading = Partial<Env> & Pick<Env, 'STORE'>
let reads = connectionReads<Reading>({
  meta: (env) => meta(env),
  directory: (env) => dirOf(env as Env),
})
let { readOf } = reads

/** The connections reads (@yaks/connections/connection-reads) over this Worker's
 * directory. */
export let {
  ctxOf,
  ownersOf,
  logosOf,
  spaceKeeps,
  connectionNamed,
  spaceConnections,
  outsiders,
  ownConnections,
  ownConnection,
} = reads

let settles = connectionSettling<Env>({
  ctxOf,
  readOf,
  directory: (env) => dirOf(env),
  mail,
})
let { settled } = settles

/** Settling a sign-in finished at its broker (@yaks/connections/connection-settling). */
export let { settling } = settles

/** The rows the connections page is drawn from (@yaks/connections/connections-rows). */
export let { connectionsAsked, connectionsOf, connectionsRow } = connectionRows<
  Env,
  Directory
>({
  ctxOf,
  settled,
  directory: (env) => dirOf(env),
  services: async (env, person, dir, readOnly) =>
    (await import('./identity.ts')).services(env, person, dir, readOnly),
  mcpPage: async (env, dir, who, space, asked) =>
    (await import('./connected-mcp.ts')).mcpPage(env, dir, who, space, asked),
})

/** What an app gets from its connections (@yaks/connections/connection-apps). */
export let { connectedEnv, rebind, carried, usedBy } = connectionApps(reads)

/** The space's keys as the text its recovery keys open, or null for a space
 * with none (@yaks/connections/recovery). */
export let exported = (env: Env, space: Space): Promise<string | null> =>
  spaceExport(env, readOf(env), space, () => workerKeys(env))

/** The recovery keys in effect for a space. */
export let recipientsOf = async (env: Env, space: Space): Promise<string[]> =>
  (await recoveryAt(env, readOf(env), space.eid)).recipients

/** The space's keys as the file its recovery keys open, for an owner to keep
 * (@yaks/connections/recovery); null for anyone else, or a space with no key. */
export let exportOf = async (
  env: Env,
  space: Space,
  who: Who,
): Promise<Response | null> => {
  if (who.role != 'owner') return null
  let text = await exported(env, space)
  return text == null ? null : new Response(text, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': `attachment; filename="${space.slug}.age"`,
      'cache-control': 'no-store',
    },
  })
}

/** The directory the connections' doors ask, as apps.ts asks it. */
export let dirOf = (env: Env) =>
  directory(bound(env.DIRECTORY, dirPart.fetch, env))

let signs: ConnectionSignIn<Env> = connectionSignIn<Env, Directory>({
  ...reads,
  ...settles,
  hold,
  take,
  waiting,
  directory: (env) => dirOf(env),
  account: (req, env, dir) =>
    whoIs(req, env, () => Promise.resolve(null), null, dir),
  lapsed,
  live: (env, session) => live(env, session),
  listen: async (env, connection) =>
    (await import('./chat.ts')).connected(env, connection),
  mailboxFor: async (env, space) =>
    (await import('./mail-arrivals.ts')).mailboxFor(env, space),
  page: async (env, said, ...parts) =>
    (await import('@yaks/site/document')).page(env, said, ...parts),
  installing: {
    choose: async (req, env) =>
      (await import('./connection-install.ts')).choose(req, env),
    outside: async (req, env, params) =>
      (await import('./connection-install.ts')).outside(req, env, params),
  },
})

/** Signing in at a service for a connection (@yaks/connections/connection-signin). */
export let { callback, finishConnection, linkOwn } = signs

/** What a press on the page does (@yaks/connections/connection-acts). */
export let { connecting, ended } = connectionActs<Env>({
  ...reads,
  ...settles,
  ...signs,
  meta: (env) => meta(env),
  directory: (env) => dirOf(env),
  letterRows: (env, letter) => letterRows(letter, env),
  passkeys: { passkeysOf, proved, relying },
  pageServers: async (env, dir, who, space) =>
    (await import('./connected-mcp.ts')).pageServers(env, dir, who, space),
  sourceActed: async (env, dir, who, act, field) =>
    (await import('./connected-mcp.ts')).sourceActed(env, dir, who, act, field),
  mailboxFor: async (env, space) =>
    (await import('./mail-arrivals.ts')).mailboxFor(env, space),
  chooseMailbox: async (env, dir, space, connection) =>
    (await import('./mail-arrivals.ts'))
      .chooseMailbox(env, dir, space, connection),
  lined: async (env, integration, connection) =>
    (await import('./operator-line.ts')).lined(env, integration, connection),
  erasures: (env) => erasuresOf(env, dirOf(env)),
  unlining: async (env, connection) =>
    (await import('./operator-line.ts')).unlining(env, connection),
  quieting: async (env, connection) => {
    let chat = await import('./chat.ts')
    let bot = await chat.botFor(env, connection)
    return bot && (() => chat.quiet(env, bot))
  },
})

/** An app's Connect door and the webhook door (@yaks/connections/connection-doors). */
export let { own, hook } = connectionDoors<Env>({
  ...reads,
  ...settles,
  ...signs,
  usedBy,
  directory: (env) => dirOf(env),
  appStore: (env, space, app) => appStore(env.STORE, space, app, env),
  lost: async (env) => (await import('@yaks/site/status-pages')).lost(env),
  askConnect: async (at, env) =>
    (await import('./signin-pages.ts')).askConnect(at, env),
})
