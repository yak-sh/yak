// What the managed browser tools (@yaks/browser/tools) reach for one caller:
// the space's saved sign-ins, its browsers and the caller's own conversation.
// A host lends the sign-ins, the machines and where a download is kept.
import type { Browsing } from '@yaks/browser/tools'
import {
  callBrowser,
  type ManagedEnv,
  viewerRef,
} from '@yaks/browser/managed-host'
import {
  fieldsOf,
  holds,
  knownAll,
  knownIn,
  loginFields,
} from '@yaks/connections'
import type { BrowserSignIns } from '@yaks/connections/browser-signins'
import { comp } from '@yaks/connections/connection-reads'
import { fromBase64 } from '@yaks/fp'
import type { Caller } from '@yaks/identity/session'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { apex, url } from '@yaks/platform/host'
import { chatPath, manageAt } from '@yaks/platform/routes'
import { line } from '@yaks/query'
import { attachmentId } from '@yaks/serving/space-file'
import { caught } from '@yaks/workerd/defects'
import type { Binding } from './connected-activity.ts'
import { activityViewer, type WireEnv } from './person-wire.ts'

/** The caller a browser is opened for. */
export type BrowsingCtx<E> = {
  env: E
  dir: Directory
  person: string
  who?: Caller
  /** the conversation the call came from */
  activity?: Binding
  /** the app whose code is calling, which may open no browser */
  app?: unknown
  /** the invocation a run is recorded under */
  call?: string
}

/** What a host lends the browser tools. */
export type BrowserReachHost<E> =
  & Pick<
    BrowserSignIns<E>,
    'browserLogin' | 'browserLogins' | 'migrateBrowserSignIns'
  >
  & {
    /** reads the integrations the host's directory holds */
    read: (env: E) => Parameters<typeof knownAll>[0]
    /** a browser machine registered to the space */
    machine: (
      env: E,
      dir: Directory,
      space: Space,
    ) => ReturnType<Browsing<Space>['machine']>
    /** keeps a file as an attachment of the caller's */
    keep: (
      env: E,
      space: Space,
      person: string,
      file: {
        name: string
        type: string
        bytes: ReturnType<typeof fromBase64>
      },
      call?: string,
    ) => Promise<
      Parameters<typeof attachmentId>[0] & {
        name: string
        mime: string
        size?: number
      }
    >
  }

/** The browser tools' reach over what a host lends. */
export let browserReach = <E extends ManagedEnv & WireEnv>(
  host: BrowserReachHost<E>,
): (ctx: BrowsingCtx<E>) => Browsing<Space> =>
(ctx) => {
  let { env, who, activity } = ctx
  return {
    person: ctx.person,
    apex: apex(env),
    // Read as asked, since reacquiring a target replaces the caller's directory.
    enrolled: async (space) => {
      let rows = await ctx.dir.read(
        line`.connection.owner=${space.eid}&?secret`,
      )
      let named = rows.map((row) => ({
        connection: row.entity.eid,
        name: String(comp(row, 'connection').integration ?? ''),
        held: holds(row),
      }))
      let integrations = await knownAll(
        host.read(env),
        [...new Set(named.map(({ name }) => name))].filter(Boolean),
      )
      return named.map(({ held, ...at }) => {
        let integration = knownIn(integrations, at.name)
        return {
          ...at,
          enrollable: held && integration?.owner == space.eid &&
            loginFields(fieldsOf(integration)),
          integration,
        }
      })
    },
    pages: (space) => ({
      connections: manageAt(space.slug, 'connections', env),
      operator: url(env, chatPath(space.slug)),
    }),
    available: !!env.MANAGED_BROWSER && !!env.SESSION_SECRET,
    call: ctx.call,
    agent: (space) =>
      ctx.app ? null : who?.via == 'session' && who.actor == space.eid &&
          who.agent == 'operator'
        ? `operator:${space.eid}`
        : who?.grant && who.via != 'session'
        ? `${who.via}:${who.grant}`
        : null,
    conversation: who?.agent == 'operator'
      ? who.instrument ?? ''
      : activity?.kind == 'unavailable'
      ? ''
      : activity?.group ?? '',
    migrate: (space) => host.migrateBrowserSignIns(env, space),
    login: (connection, principal) =>
      host.browserLogin(env, connection, principal),
    logins: (principal) => host.browserLogins(env, principal),
    machine: (space) => host.machine(env, ctx.dir, space),
    start: (lease, site, restore) =>
      callBrowser(
        env,
        lease.connection,
        (browser) => browser.start(lease, site, restore),
      ),
    act: (connection, principal, run, action, replayable) =>
      callBrowser(
        env,
        connection,
        (browser) => browser.act(principal, run, action),
        replayable,
      ),
    watched: async (lease) => {
      if (!activity) return
      await activityViewer(
        env,
        ctx.person,
        lease.call,
        await viewerRef(env, lease),
      ).catch((error) =>
        caught(error, {
          request: 'attach managed browser viewer',
          space: lease.space,
        })
      )
    },
    keep: async (space, { name, type, base64 }) => {
      let file = await host.keep(
        env,
        space,
        ctx.person,
        { name, type, bytes: fromBase64(base64) },
        ctx.call,
      )
      return {
        attachment: attachmentId(file),
        name: file.name,
        type: file.mime,
        size: file.size,
      }
    },
  }
}
