// What the managed browser tools (@yaks/browser/tools) are
// lent for one caller: this Worker's sign-ins, browsers and attachments.
import type { Browsing } from '@yaks/browser/tools'
import { knownAll, knownIn } from '@yaks/connections'
import { fromBase64 } from '@yaks/fp'
import { line } from '@yaks/query'
import { comp } from '@yaks/connections/connection-reads'
import type { Space } from '@yaks/platform/directory-types'
import { apex, url } from '@yaks/platform/host'
import { chatPath, manageAt } from '@yaks/platform/routes'
import { attachmentId } from '@yaks/serving/space-file'
import { caught } from '@yaks/workerd/defects'
import { browserMachine } from './browser-machines.ts'
import {
  browserLogin,
  browserLogins,
  callBrowser,
  migrateBrowserSignIns,
  viewerRef,
} from './managed-browser.ts'
import { ctxOf } from './connections.ts'
import { activityViewer } from '@yaks/connector/person-wire'
import type { Ctx } from './tool.ts'

export let browserHost = (ctx: Ctx): Browsing<Space> => {
  let { env, who, activity } = ctx
  return {
    person: ctx.person,
    apex: apex(env),
    // Read as asked, since reacquiring a target replaces the caller's directory.
    enrolled: async (space) => {
      let rows = await ctx.dir.read(
        line`.connection.owner=${space.eid}&.fields=connection.integration`,
      )
      let named = rows.map((row) => ({
        connection: row.entity.eid,
        name: String(comp(row, 'connection').integration ?? ''),
      }))
      let integrations = await knownAll(
        ctxOf(env).graph.read,
        [...new Set(named.map(({ name }) => name))].filter(Boolean),
      )
      return named.map((at) => ({
        ...at,
        integration: knownIn(integrations, at.name),
      }))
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
    migrate: (space) => migrateBrowserSignIns(env, space),
    login: (connection, principal) => browserLogin(env, connection, principal),
    logins: (principal) => browserLogins(env, principal),
    machine: (space) => browserMachine(env, ctx.dir, space),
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
      let { keepFile } = await import('./operator-channels.ts')
      let { resultDoor } = await import('./build-door.ts')
      let file = await keepFile(env, space, name, type, fromBase64(base64))
      await resultDoor(env, space, ctx.person, 'file', {
        file,
        source: ctx.call,
      })
      return {
        attachment: attachmentId(file),
        name: file.name,
        type: file.mime,
        size: file.size,
      }
    },
  }
}
