// The sign-ins a managed browser (@yaks/browser) opens with, each an ordinary
// connection holding a username and a password, and what a run keeps in the
// vault: the state it stays signed in by, and its checkpoints.
import { browserRevision, savedId } from '@yaks/browser/managed-identity'
import { PILOT_ID } from '@yaks/browser/managed-pilot'
import { browserSite } from '@yaks/browser/managed-sites'
import type { Lease } from '@yaks/browser/managed-wire'
import type { BrowserVault } from '@yaks/browser/saved-sign-in'
import type { BrowserLogin } from '@yaks/browser/tools'
import type { Credential, SignInState } from '@yaks/browser/site'
import { system } from '@yaks/fp'
import { type Bundle, identityEid, token } from '@yaks/graph'
import { apex } from '@yaks/platform/host'
import { line } from '@yaks/query'
import { secretEid } from '@yaks/secrets'
import type { Meta } from '@yaks/store/meta'
import { caught } from '@yaks/workerd/defects'
import {
  comp,
  type ConnectionEnv,
  type ConnectionReads,
} from './connection-reads.ts'
import { pasted } from './form.ts'
import { refusedFor } from './answers.ts'
import { ANSWERED, REFUSED } from './identity.ts'
import {
  holds,
  type Integration,
  integrationEid,
  known,
  knownAll,
  knownIn,
  loginCredential,
  reachOf,
} from './mod.ts'
import { type Recording, vaultOf } from './vault.ts'

/** What a host lends the sign-ins its browsers open with. */
export type BrowserSignInHost<E extends ConnectionEnv> = {
  ctxOf: ConnectionReads<E>['ctxOf']
  meta: (env: E) => Pick<Meta, 'query'>
  stamp: (env: E, mutation: { entities: Bundle[] }) => Promise<unknown>
  /** where what the vault erases is recorded */
  erasures: (env: E) => Recording | undefined
}

type Member = Pick<Lease, 'space' | 'person'>

export type BrowserSignIns<E> = {
  browserLogin: (
    env: E,
    connection: string,
    who: Member,
  ) => Promise<BrowserLogin & { row: Bundle } | undefined>
  browserLogins: (
    env: E,
    who: Member,
  ) => Promise<(BrowserLogin & { row: Bundle })[]>
  /** The username and password a sign-in holds, where its site is one its key
   * may be sent to. */
  browserCredential: (
    env: E,
    login: BrowserLogin,
  ) => Promise<Credential | undefined>
  /** Inline records already use the connection vault. Older records stored the
   * sign-in under a revision. Its new vault entry is verified before the row
   * is retired. */
  migrateBrowserSignIns: (env: E, space: string) => Promise<void>
  /** Mark on a connection whether its website took the saved sign-in, as a
   * call through it would (./answers.ts). */
  browserTried: (
    env: E,
    connection: string,
    took: boolean,
    reason?: string,
  ) => Promise<void>
  browserVault: (env: E) => BrowserVault
}

type LegacyLogin = {
  person: string
  space: string
  site: string
  revision: string
  remember: boolean
}

let oldConnectionId = (person: string, space: string) =>
  identityEid('browser_login', [person, space, PILOT_ID])
let pilotSecret = (person: string, space: string) =>
  `connection:${oldConnectionId(person, space)}`
let connectionId = (person: string, space: string) =>
  secretEid(pilotSecret(person, space))
let ready = (row: Bundle | undefined): row is Bundle =>
  !!row && !row.provisional && !row.failed && holds(row)

let pilotFields = [
  { name: 'username', label: 'Username', shown: true },
  { name: 'password', label: 'Password' },
]

/** The sign-ins of a host's browsers, over its directory and vault. */
export let browserSignIns = <E extends ConnectionEnv>(
  { ctxOf, meta, stamp, erasures }: BrowserSignInHost<E>,
): BrowserSignIns<E> => {
  let browserNow = (env: E) => (env.CLOCK ?? system).now()
  let connectionRow = async (env: E, connection: string) =>
    (await meta(env).query(
      line`.entity.eid=${connection}&.connection&?secret&?provisional&?failed`,
      { live: true },
    ))[0]

  let fromVault = async <T>(env: E, id: string) => {
    let value = (await vaultOf(env).read(id))?.value
    return value ? JSON.parse(value) as T : undefined
  }

  let keep = async (
    env: E,
    id: string,
    name: string,
    data: unknown,
    how?: { reused?: boolean },
  ) => {
    await vaultOf(env).seal(
      id,
      { handle: id, name, value: JSON.stringify(data) },
      how,
    )
  }

  let erase = (env: E, ids: string[]) => vaultOf(env).erase(ids, erasures(env))

  let siteLogin = (
    env: E,
    row: Bundle | undefined,
    who: Member,
    integration?: Integration,
  ) => {
    if (!ready(row)) return
    let name = String(comp(row, 'connection').integration)
    let { owner } = comp(row, 'connection')
    let site = browserSite(name, apex(env), integration)
    if (
      !site || (owner != who.space &&
        !(owner == who.person && name == PILOT_ID &&
          row.entity.eid == connectionId(who.person, who.space)))
    ) return
    return { connection: row.entity.eid, row, site, name }
  }

  let browserLogin = async (env: E, connection: string, who: Member) => {
    let at = connection == oldConnectionId(who.person, who.space)
      ? connectionId(who.person, who.space)
      : connection
    let row = await connectionRow(env, at)
    let name = row && String(comp(row, 'connection').integration)
    return siteLogin(
      env,
      row,
      who,
      name ? await known(ctxOf(env).graph.read, name) : undefined,
    )
  }

  let browserLogins = async (env: E, who: Member) => {
    let rows = await meta(env).query(
      line`.connection.owner=${who.space}&.secret.value&?provisional&?failed`,
      { live: true },
    )
    let personal = await connectionRow(env, connectionId(who.person, who.space))
    let all = [...rows, personal].filter((row) => !!row)
    let integrations = await knownAll(ctxOf(env).graph.read, [
      ...new Set(all.map((row) => String(comp(row, 'connection').integration))),
    ])
    return all.flatMap((row) => {
      let login = siteLogin(
        env,
        row,
        who,
        knownIn(integrations, String(comp(row, 'connection').integration)),
      )
      return login ? [login] : []
    })
  }

  let movedLogin = async (env: E, source: Bundle, old: LegacyLogin) => {
    let id = connectionId(old.person, old.space)
    let current = await connectionRow(env, id)
    let fields = await fromVault<Credential>(env, old.revision)
    if (!fields?.username || !fields.password) return
    let c = ctxOf(env)
    if (!ready(current)) {
      let row = {
        entity: { eid: id },
        secret: { name: pilotSecret(old.person, old.space) },
      }
      let integration = !await known(c.graph.read, PILOT_ID)
        ? [{
          entity: { eid: integrationEid(PILOT_ID) },
          integration: {
            name: PILOT_ID,
            title: 'Browser test account',
            hosts: [`checks.${apex(env)}`],
            fields: pilotFields,
          },
        }]
        : []
      await stamp(env, {
        entities: [...integration, {
          ...pasted(row, PILOT_ID, pilotFields, { fields }),
          connection: { integration: PILOT_ID, owner: old.person },
        }],
      })
      current = await connectionRow(env, id)
    }
    let kept = ready(current) && await loginCredential(c, current)
    if (
      !kept || kept.username != fields.username ||
      kept.password != fields.password
    ) {
      throw new Error(
        `Could not migrate the saved browser sign-in at ${source.entity.eid}`,
      )
    }
    return id
  }

  let migrateBrowserSignIns = async (env: E, space: string) => {
    let old = await meta(env).query(
      line`.browser_login.space=${space}&?connection`,
      {
        live: true,
      },
    )
    for (let row of old) {
      await vaultOf(env).lock(row.entity.eid, async () => {
        let [source] = await meta(env).query(
          line`.entity.eid=${row.entity.eid}&.browser_login&?connection`,
          { live: true },
        )
        if (!source) return
        let legacy = source.browser_login as LegacyLogin
        let id = source.connection
          ? source.entity.eid
          : legacy.site == PILOT_ID
          ? await movedLogin(env, source, legacy)
          : undefined
        if (!id) return
        let oldSession = savedId(legacy.revision)
        if (legacy.remember) {
          let saved = await fromVault<{ until: number } & SignInState>(
            env,
            oldSession,
          )
          if (saved && saved.until > browserNow(env)) {
            let next = savedId(browserRevision(id, legacy))
            await vaultOf(env).lock(next, async () => {
              if (!await vaultOf(env).read(next)) {
                await keep(env, next, 'Managed browser sign-in', saved, {
                  reused: true,
                })
              }
            })
          }
        }
        await stamp(env, {
          entities: [{
            entity: source.entity,
            $was: { browser_login: { revision: token(legacy.revision) } },
            browser_login: null,
          }],
        })
        // Leave saved browser state to its existing expiry so an active run
        // can still finish through a deploy.
        if (!source.connection) await erase(env, [legacy.revision])
      }).catch((error) =>
        caught(error, {
          request: 'migrate browser sign-in',
          space,
          connection: row.entity.eid,
        })
      )
    }
  }

  let browserCredential = async (env: E, login: BrowserLogin) => {
    if (!login.row) return
    let c = ctxOf(env)
    let integration = await known(c.graph.read, login.name)
    let hosts = await reachOf(c.vault, integration, login.row)
    if (hosts.includes(new URL(login.site.origin).hostname)) {
      return await loginCredential(c, login.row)
    }
  }
  let browserTried: BrowserSignIns<E>['browserTried'] = async (
    env,
    connection,
    took,
    reason,
  ) => {
    let [b] = await meta(env).query(
      line`.entity.eid=${connection}&.connection&?${ANSWERED}&?${REFUSED}`,
      { live: true },
    )
    if (!b) return
    let marks = !took
      ? refusedFor(b, reason ?? '')
      : b[ANSWERED] && !b[REFUSED]
      ? undefined
      : { entity: { eid: connection }, [ANSWERED]: {}, [REFUSED]: null }
    if (marks) await stamp(env, { entities: [marks] })
  }
  let browserVault = (env: E): BrowserVault => ({
    read: (id) => fromVault(env, id),
    keep: (id, name, data, how) => keep(env, id, name, data, how),
    erase: (ids) => erase(env, ids),
    lock: (id, work) => vaultOf(env).lock(id, work),
  })
  return {
    browserLogin,
    browserLogins,
    browserCredential,
    migrateBrowserSignIns,
    browserTried,
    browserVault,
  }
}
