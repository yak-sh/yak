import { released } from '@yaks/platform/app-release'
import { pinRelease } from '@yaks/platform/draft-files'
import { draftHost } from './draft-files.ts'
import { mint } from '@yaks/graph'
import { builtIn, roleLevel, writes } from '@yaks/member'
import { sha256 } from '@yaks/graph/sha256'
import {
  pendingProposal,
  type Proposal,
  proposalAccess,
  proposalFiles,
  proposalOf,
} from '@yaks/platform/app-proposal'
import type { App, Space } from '@yaks/platform/directory-types'
import { joined, line } from '@yaks/query'
import { refuse, str, text } from '@yaks/tools/arguments'
import { caught } from '@yaks/workerd/defects'
import {
  appRoleFor,
  appRoleReviewer,
  appRoleRows,
  appStore,
  type Directory,
} from './directory.ts'
import type { Env } from './env.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { filesAt } from '@yaks/platform/release-files'
import { type Who } from './session.ts'
import { acting, vouched } from '@yaks/platform/caller'
import { APP, type Args, type Ctx, inAppRows, SPACE } from './tool.ts'
import type { Row } from './tool-words.ts'

export type { Proposal }

export let proposalRows = async (
  dir: Directory,
  space: Space,
  app?: App,
  proposal?: string,
): Promise<Proposal[]> =>
  (await dir.read(joined([
    line`.app_proposal.app.app.space=${space.eid}`,
    ...app ? [line`.app_proposal.app=${app.eid}`] : [],
    ...proposal ? [line`.entity.eid=${proposal}`] : [],
    line`?doc&?created&?app_proposal_published&?app_proposal_returned&?app_proposal_prepared&?app_proposal_referred&.order=-created.at`,
  ], '&'))).map(proposalOf)

let reviewerOf = (env: Env, space: Space, app: App, role: string) =>
  ['owner', 'editor', 'viewer'].includes(role)
    ? Promise.resolve(null)
    : appRoleReviewer(env, space, app, role)

export let proposalStanding = async (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
  proposal: Proposal,
): Promise<{ view: boolean; review: boolean; source: boolean }> => {
  if (!who.person || proposal.app != app.eid || app.space != space.eid) {
    return { view: false, review: false, source: false }
  }
  let [standing, reviewer] = await Promise.all([
    appRoleFor(env, dir, space, app, who.person),
    reviewerOf(env, space, app, proposal.role),
  ])
  return proposalAccess(who.person, standing, proposal, reviewer)
}

let scopeOf = (ctx: Ctx, space: Space, app: App, proposal: string) => {
  let scope = ctx.proposalReview
  return scope?.space == space.eid && scope.app == app.eid &&
    scope.proposal == proposal
}

let mark = (ctx: Ctx, who: Who) => ({
  by: acting(who).who.actor ?? who.person!,
  at: new Date(ctx.env.CLOCK?.now() ?? Date.now()).toISOString(),
})

let scopeWho = (ctx: Ctx, role: Who['role']): Who => ({
  person: ctx.person,
  role,
  actor: ctx.who?.actor,
  via: ctx.who?.instrument,
})

type Action = 'publish' | 'return' | 'prepare' | 'refer'

export let reviewProposal = async (
  ctx: Ctx,
  space: Space,
  app: App,
  id: string,
  act: Action,
  reason?: string,
  submitted?: unknown,
) => {
  let [p] = await proposalRows(ctx.dir, space, app, id)
  if (!p) throw refuse('missing', 'That app proposal is unavailable.')
  let [standing, reviewer] = await Promise.all([
    appRoleFor(ctx.env, ctx.dir, space, app, ctx.person),
    reviewerOf(ctx.env, space, app, p.role),
  ])
  if (ctx.proposalReview) {
    if (
      !scopeOf(ctx, space, app, id) || standing.role != 'owner' ||
      (reviewer != 'operator' ? act != 'prepare' : !!p.referred)
    ) throw refuse('access', 'This proposal is outside the Operator review.')
  } else if (
    act == 'prepare' || act == 'refer' ||
    !proposalAccess(ctx.person, standing, p, reviewer).review
  ) {
    throw refuse(
      'access',
      'Ask the assigned reviewer to publish or return this proposal.',
    )
  }
  if (p.published || p.returned) {
    throw refuse('conflict', 'This proposal has already been reviewed.')
  }
  let who = scopeWho(ctx, standing.role)
  if (ctx.proposalReview) who.actor = space.eid
  let reviewing = {
    entity: { eid: id },
    $was: {
      ...pendingProposal,
      ...ctx.proposalReview ? { app_proposal_referred: { '': null } } : {},
    },
  }
  if (act == 'prepare') {
    if (p.files.length) {
      throw refuse('conflict', 'The proposal already has files.')
    }
    if ((app.version ?? 0) != p.base) {
      throw refuse('stale', 'The proposed app version is no longer live.')
    }
    let files = proposalFiles(submitted)
    if (!files.length) {
      throw refuse('arguments', 'Include the proposed file changes.')
    }
    await ctx.dir.stamp({
      entities: [{
        ...reviewing,
        $was: { ...pendingProposal, app_proposal_prepared: { '': null } },
        app_proposal_prepared: { ...mark(ctx, who), files },
      }],
    }, vouched(who))
    return { proposal: id, prepared: true }
  }
  if (act == 'refer') {
    let note = text(reason, 'reason').trim()
    if (!note) {
      throw refuse('arguments', 'Tell the owner what needs their judgment.')
    }
    await ctx.dir.stamp({
      entities: [{
        ...reviewing,
        $was: { ...pendingProposal, app_proposal_referred: { '': null } },
        app_proposal_referred: { ...mark(ctx, who), reason: note },
      }],
    }, vouched(who))
    return { proposal: id, referred: true }
  }
  if (act == 'return') {
    let note = text(reason, 'reason').trim()
    if (!note) {
      throw refuse('arguments', 'Tell the proposer why it was returned.')
    }
    await ctx.dir.stamp({
      entities: [{
        ...reviewing,
        app_proposal_returned: { ...mark(ctx, who), reason: note },
      }],
    }, vouched(who))
    return { proposal: id, returned: true }
  }
  if ((app.version ?? 0) != p.base) {
    throw refuse(
      'stale',
      'The app changed after this proposal. Ask for an updated proposal against the current version.',
    )
  }
  if (p.files.length && submitted != null) {
    throw refuse(
      'arguments',
      'Publish the submitted files or return the proposal.',
    )
  }
  let files = submitted == null ? p.files : proposalFiles(submitted)
  if (!files.length) {
    throw refuse(
      'arguments',
      'Add the reviewed file changes before publishing.',
    )
  }
  let [{ paused }, { releaseHost }] = await Promise.all([
    import('./tools.ts'),
    import('./release-host.ts'),
  ])
  paused(ctx, space)
  let live = app.source
    ? await filesAt(r2RawObjects(ctx.env.BLOBS), app.source)
    : {}
  let bytes = new Map<string, Uint8Array>()
  let next = { ...live }
  for (let { path, content } of files) {
    let data = new TextEncoder().encode(content)
    let sha = sha256(data)
    bytes.set(sha, data)
    next[path] = sha
  }
  let prepared = await pinRelease(
    draftHost(ctx.env, ctx.dir),
    space,
    app,
    next,
    live,
    (sha) => bytes.get(sha),
    ctx.clock,
  )
  await prepared.kept
  let out = await released(
    releaseHost({ ...ctx, buildApp: 'member' }),
    space,
    app,
    who,
    appStore(ctx.env.STORE, space, app, ctx.env),
    {
      files: prepared.files,
      expectedVersion: p.base,
      message: `Publish app proposal ${p.eid}`,
      purgeInBackground: true,
      tests: { skip: false },
      recordWith: (version, actor) => [{
        ...reviewing,
        app_proposal_published: { ...mark(ctx, actor), version },
      }],
    },
  )
  return { proposal: id, version: out.version }
}

let chooseRole = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  asked: unknown,
  copy = false,
) => {
  let names = who.roles ?? [who.role!]
  let definitions = who.roles ? await appRoleRows(ctx.env, space, app) : []
  if (copy) {
    names = names.filter((name) => writes(roleLevel([name], definitions)))
      .sort((a, b) =>
        Number(builtIn(a)) - Number(builtIn(b)) || a.localeCompare(b)
      )
  }
  if (!copy && names.length > 1 && asked == null) {
    throw refuse('arguments', `Choose a role you hold: ${names.join(', ')}.`)
  }
  let name = asked == null ? names[0] : text(asked, 'role')
  if (!names.includes(name)) throw refuse('access', 'Choose a role you hold.')
  if (
    !builtIn(name) &&
    !definitions.some((row) =>
      (row.app_role as { name: string } | undefined)?.name == name
    )
  ) throw refuse('access', 'This app role has been removed.')
  return name
}

/** Submit reviewed source changes from a caller admitted to this app. */
export let proposeAppChange = async (
  ctx: Ctx,
  { who, space, app }: { who: Who; space: Space; app: App },
  args: { role?: unknown; request: unknown; files?: unknown; copy?: boolean },
) => {
  if (ctx.contentApp && ctx.contentApp != app.eid) {
    throw refuse(
      'access',
      'This conversation can propose changes to its own app.',
    )
  }
  let role = await chooseRole(ctx, space, app, who, args.role, args.copy)
  let reviewer = await reviewerOf(ctx.env, space, app, role)
  let request = text(args.request, 'request').trim()
  if (!request || request.length > 10_000) {
    throw refuse('arguments', 'Describe the change in up to 10,000 characters.')
  }
  let files = proposalFiles(args.files)
  let id = mint()
  let base = app.version ?? 0
  await ctx.dir.stamp({
    entities: [{
      entity: { eid: id },
      app_proposal: {
        app: app.eid,
        by: ctx.person,
        role,
        ...reviewer && reviewer != 'operator' ? { reviewer } : {},
        operator: reviewer == 'operator',
        base,
        files,
      },
      doc: { title: `Proposal for ${app.title ?? app.slug}`, body: request },
    }],
  }, vouched(who))
  if (reviewer == 'operator' || !files.length) {
    let { queueProposalReview } = await import('./operator-proposal.ts')
    await queueProposalReview(ctx.env, space, app, id).catch((error) => {
      caught(error, { request: 'queue proposal review', app: app.slug })
      if (reviewer == 'operator') {
        return ctx.dir.stamp({
          entities: [{
            entity: { eid: id },
            $was: { ...pendingProposal, app_proposal_referred: { '': null } },
            app_proposal_referred: {
              by: space.eid,
              at: mark(ctx, who).at,
              reason:
                'The Operator could not start its review. Please review the proposal.',
            },
          }],
        })
      }
      return undefined
    })
  }
  return { proposal: id, base, reviewer }
}

let offered = async (ctx: Ctx, args: Args) => {
  let target = await inAppRows(ctx, args, false, false)
  let value = await proposeAppChange(ctx, target, {
    role: args.role,
    request: args.request,
    files: args.files,
  })
  return {
    text: 'Saved the proposal for review. The live app is unchanged.',
    value,
    space: target.space,
  }
}

let target = async (ctx: Ctx, args: Args) => {
  if (!ctx.proposalReview) {
    return await inAppRows(ctx, args, false, false)
  }
  let at = await ctx.dir.appAt(ctx.proposalReview.app)
  if (
    !at || at.space.eid != ctx.proposalReview.space ||
    args.proposal != ctx.proposalReview.proposal ||
    ![at.app.slug, at.app.eid].includes(String(args.app)) ||
    args.space != null &&
      ![at.space.slug, at.space.eid].includes(String(args.space))
  ) throw refuse('access', 'This app is outside the Operator review.')
  return { ...at, who: scopeWho(ctx, 'owner') }
}

let address = { space: SPACE, app: APP }
let identify = { ...address, proposal: str('the app proposal id') }
let files = {
  type: 'array',
  description: 'text files of the change, each {path, content}',
  items: {
    type: 'object',
    properties: { path: str('app-relative path'), content: str('text') },
    required: ['path', 'content'],
  },
}
export let proposalTools: Row[] = [{
  name: 'app_propose',
  destructive: false,
  input: {
    type: 'object',
    properties: {
      ...address,
      request: str('the change requested, in the requester’s own words'),
      files,
      role: str('which of your app roles to send the proposal through'),
    },
    required: ['app', 'request'],
  },
  run: offered,
}, {
  name: 'app_proposals',
  readOnly: true,
  input: { type: 'object', properties: identify, required: ['app'] },
  run: async (ctx, args) => {
    let { who, app, space } = await target(ctx, args)
    let id = args.proposal == null ? undefined : text(args.proposal, 'proposal')
    let proposals = []
    for (let p of await proposalRows(ctx.dir, space, app, id)) {
      if (ctx.proposalReview) {
        if (scopeOf(ctx, space, app, p.eid)) proposals.push(p)
        continue
      }
      let standing = await proposalStanding(
        ctx.env,
        ctx.dir,
        space,
        app,
        who,
        p,
      )
      if (standing.view) {
        proposals.push(standing.source ? p : { ...p, files: [] })
      }
    }
    let value = { proposals }
    return { text: JSON.stringify(value), value, space }
  },
}, {
  name: 'app_proposal_review',
  destructive: true,
  input: {
    type: 'object',
    properties: {
      ...identify,
      act: { type: 'string', enum: ['publish', 'return', 'prepare', 'refer'] },
      reason: str('why the proposal is being returned'),
      files,
    },
    required: ['app', 'proposal', 'act'],
  },
  run: async (ctx, args) => {
    let { app, space } = await target(ctx, args)
    let act = args.act
    if (
      act !== 'publish' && act !== 'return' && act !== 'prepare' &&
      act !== 'refer'
    ) {
      throw refuse('arguments', 'Choose a proposal review action.')
    }
    let value = await reviewProposal(
      ctx,
      space,
      app,
      text(args.proposal, 'proposal'),
      act,
      args.reason == null ? undefined : text(args.reason, 'reason'),
      args.files,
    )
    return {
      text: value.prepared
        ? 'Saved the proposed files for review.'
        : value.referred
        ? 'Sent the proposal to the space owners.'
        : value.returned
        ? 'Returned the proposal.'
        : `Released v${value.version}.`,
      value,
      space,
    }
  },
}]
