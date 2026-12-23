// Proposing and reviewing app changes (@yaks/platform/app-proposal-tool), over
// this Worker's directory, releases and Operator.
import type { Proposing } from '@yaks/platform/app-proposal-tool'
import { appRoleFor, appRoleReviewer, appRoleRows } from './directory.ts'
import type { Ctx } from './tool.ts'

export let proposalHost = (ctx: Ctx): Proposing => ({
  person: ctx.person,
  actor: ctx.who?.actor,
  instrument: ctx.who?.instrument,
  site: ctx.env,
  clock: ctx.env.CLOCK,
  // A getter, since reacquiring a target replaces the caller's directory.
  get directory() {
    return ctx.dir
  },
  standing: (space, app, person) =>
    appRoleFor(ctx.env, ctx.dir, space, app, person),
  reviewer: (space, app, role) => appRoleReviewer(ctx.env, space, app, role),
  roles: (space, app) => appRoleRows(ctx.env, space, app),
  release: async () =>
    (await import('./release-host.ts')).releaseHost({
      ...ctx,
      buildApp: 'member',
    }),
  drafting: async () =>
    (await import('./draft-files.ts')).draftHost(ctx.env, ctx.dir),
  queue: async (space, app, proposal) =>
    await (await import('./operator-proposal.ts')).queueProposalReview(
      ctx.env,
      space,
      app,
      proposal,
    ),
  only: ctx.contentApp,
  scope: ctx.proposalReview,
})
