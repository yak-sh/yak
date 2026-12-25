import { proposalHost } from './connector-tools.ts'
// What saving an app's words from its page (@yaks/release/page-save) is lent
// here: its releases, its proposals and the owners' Operators.
import { pageSaves } from '@yaks/release/page-save'
import { releaseHost } from './release-host.ts'
import type { Ctx } from './tool.ts'

export let saves = pageSaves<Ctx>((ctx) => ({
  releasing: releaseHost(ctx),
  proposing: () => proposalHost(ctx),
  // A visitor's suggestion asks each owner's Operator, as their other words do
  // (support-reply.ts). A member's own note waits to be read.
  noted: async ({ space, app, owners, id, said, member }) => {
    if (member) {
      let { appNotice } = await import('./app-operator-host.ts')
      return await appNotice(ctx.env, space, app, owners[0], id, said)
    }
    let { recordEvent } = await import('./build-door.ts')
    await Promise.all(owners.map((to) =>
      recordEvent(ctx.env, space.eid, {
        id,
        to,
        subject: `Translation suggestion on the app ${app.slug}`,
        words: said,
        about: app.eid,
        needs: true,
        heard: true,
      })
    ))
  },
}))
