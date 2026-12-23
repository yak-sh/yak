// What the managed browser tools (@yaks/platform/managed-browser-tools) are
// lent for one caller: this Worker's sign-ins, browsers and attachments.
import type { Browsing } from '@yaks/platform/managed-browser-tools'
import { fromBase64 } from '@yaks/fp'
import { caught } from '@yaks/workerd/defects'
import { browserMachine } from './browser-machines.ts'
import {
  browserLogin,
  browserLogins,
  callBrowser,
  migrateBrowserSignIns,
  viewerRef,
} from './managed-browser.ts'
import { activityViewer } from './stream.ts'
import type { Ctx } from './tool.ts'

export let browserHost = (ctx: Ctx): Browsing => {
  let { env, who, activity } = ctx
  return {
    person: ctx.person,
    site: env,
    // A getter, since reacquiring a target replaces the caller's directory.
    get directory() {
      return ctx.dir
    },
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
      return file
    },
  }
}
