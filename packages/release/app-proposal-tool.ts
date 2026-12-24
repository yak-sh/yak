// Proposed app changes: sending one to its role's reviewer, reading them, and
// publishing or returning one. What a proposal is, and who may see or review
// it, is ./app-proposal.ts.
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { builtIn, roleLevel, writes } from '@yaks/member'
import { joined, line } from '@yaks/query'
import { refuse, text } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import type { appStanding } from '@yaks/platform/app-authority'
import { paused } from '@yaks/directory/app-birth'
import {
  pendingProposal,
  type Proposal,
  proposalAccess,
  proposalFiles,
  proposalOf,
} from './app-proposal.ts'
import { released, type Releasing } from './app-release.ts'
import type { Answer, AppWork } from './app-tools.ts'
import { acting, vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/directory/directory'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Drafting, pinRelease } from './draft-files.ts'
import type { Host } from '@yaks/platform/host'
import { filesAt } from './release-files.ts'
import type { Reach } from '@yaks/platform/tool-reach'

/** What a host lends to propose and review app changes as one person. */
export type Proposing = {
  person: string
  actor?: Who['actor']
  instrument?: Who['via']
  site: Host
  clock?: { now: () => number }
  directory: Directory
  /** where a person stands in an app */
  standing: (
    space: Space,
    app: App,
    person: string,
  ) => Promise<ReturnType<typeof appStanding>>
  /** who reviews a role's proposals: a person, the Operator, or the owners */
  reviewer: (space: Space, app: App, role: string) => Promise<string | null>
  /** the roles an app defines, as its store holds them */
  roles: (space: Space, app: App) => Promise<Bundle[]>
  release: () => Promise<Releasing>
  drafting: () => Promise<Drafting>
  /** ask the space's Operator to review a proposal */
  queue: (space: Space, app: App, proposal: string) => Promise<unknown>
  /** the sole app this caller may propose changes to */
  only?: string
  /** the one proposal an Operator's review may act on */
  scope?: { space: string; app: string; proposal: string }
}

/** What a review did. */
export type Reviewed = {
  proposal: string
  prepared?: true
  referred?: true
  returned?: true
  version?: number
}

/** A space's proposals, newest first, or one app's, or one of them. */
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

let reviewerOf = (
  host: Pick<Proposing, 'reviewer'>,
  space: Space,
  app: App,
  role: string,
) =>
  ['owner', 'editor', 'viewer'].includes(role)
    ? Promise.resolve(null)
    : host.reviewer(space, app, role)

/** What `who` may do with a proposal. */
export let proposalStanding = async (
  host: Pick<Proposing, 'standing' | 'reviewer'>,
  space: Space,
  app: App,
  who: Who,
  proposal: Proposal,
): Promise<{ view: boolean; review: boolean; source: boolean }> => {
  if (!who.person || proposal.app != app.eid || app.space != space.eid) {
    return { view: false, review: false, source: false }
  }
  let [standing, reviewer] = await Promise.all([
    host.standing(space, app, who.person),
    reviewerOf(host, space, app, proposal.role),
  ])
  return proposalAccess(who.person, standing, proposal, reviewer)
}

let scopeOf = (host: Proposing, space: Space, app: App, proposal: string) => {
  let scope = host.scope
  return scope?.space == space.eid && scope.app == app.eid &&
    scope.proposal == proposal
}

let mark = (host: Proposing, who: Who) => ({
  by: acting(who).who.actor ?? who.person!,
  at: new Date(host.clock?.now() ?? Date.now()).toISOString(),
})

let scopeWho = (host: Proposing, role: Who['role']): Who => ({
  person: host.person,
  role,
  actor: host.actor,
  via: host.instrument,
})

type Action = 'publish' | 'return' | 'prepare' | 'refer'

/** Publish, return, prepare or refer a pending proposal, by whoever may. */
export let reviewProposal = async (
  host: Proposing,
  space: Space,
  app: App,
  id: string,
  act: Action,
  reason?: string,
  submitted?: unknown,
): Promise<Reviewed> => {
  let [p] = await proposalRows(host.directory, space, app, id)
  if (!p) {
    throw refuse(
      'missing',
      refusalWords(
        'That app proposal is unavailable. Use a proposal id from ',
        commandRef('app_proposals'),
        ', which lists those you wrote or may review.',
      ),
    )
  }
  let [standing, reviewer] = await Promise.all([
    host.standing(space, app, host.person),
    reviewerOf(host, space, app, p.role),
  ])
  if (host.scope) {
    if (
      !scopeOf(host, space, app, id) || standing.role != 'owner' ||
      (reviewer != 'operator' ? act != 'prepare' : !!p.referred)
    ) throw refuse('access', 'This proposal is outside the Operator review.')
  } else if (
    act == 'prepare' || act == 'refer' ||
    !proposalAccess(host.person, standing, p, reviewer).review
  ) {
    throw refuse(
      'access',
      'Ask the assigned reviewer to publish or return this proposal.',
    )
  }
  if (p.published || p.returned) {
    throw refuse('conflict', 'This proposal has already been reviewed.')
  }
  let who = scopeWho(host, standing.role)
  if (host.scope) who.actor = space.eid
  let reviewing = {
    entity: { eid: id },
    $was: {
      ...pendingProposal,
      ...host.scope ? { app_proposal_referred: { '': null } } : {},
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
    await host.directory.stamp({
      entities: [{
        ...reviewing,
        $was: { ...pendingProposal, app_proposal_prepared: { '': null } },
        app_proposal_prepared: { ...mark(host, who), files },
      }],
    }, vouched(who))
    return { proposal: id, prepared: true }
  }
  if (act == 'refer') {
    let note = text(reason, 'reason').trim()
    if (!note) {
      throw refuse('arguments', 'Tell the owner what needs their judgment.')
    }
    await host.directory.stamp({
      entities: [{
        ...reviewing,
        $was: { ...pendingProposal, app_proposal_referred: { '': null } },
        app_proposal_referred: { ...mark(host, who), reason: note },
      }],
    }, vouched(who))
    return { proposal: id, referred: true }
  }
  if (act == 'return') {
    let note = text(reason, 'reason').trim()
    if (!note) {
      throw refuse('arguments', 'Tell the proposer why it was returned.')
    }
    await host.directory.stamp({
      entities: [{
        ...reviewing,
        app_proposal_returned: { ...mark(host, who), reason: note },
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
  paused(space, host.site)
  let [lent, drafts] = await Promise.all([host.release(), host.drafting()])
  let live = app.source ? await filesAt(lent.raw, app.source) : {}
  let bytes = new Map<string, Uint8Array>()
  let next = { ...live }
  for (let { path, content } of files) {
    let data = new TextEncoder().encode(content)
    let sha = sha256(data)
    bytes.set(sha, data)
    next[path] = sha
  }
  let prepared = await pinRelease(
    drafts,
    space,
    app,
    next,
    live,
    (sha) => bytes.get(sha),
    lent.clock,
  )
  await prepared.kept
  let out = await released(
    lent,
    space,
    app,
    who,
    lent.store(space, app),
    {
      files: prepared.files,
      expectedVersion: p.base,
      message: `Publish app proposal ${p.eid}`,
      purgeInBackground: true,
      tests: { skip: false },
      recordWith: (version, actor) => [{
        ...reviewing,
        app_proposal_published: { ...mark(host, actor), version },
      }],
    },
  )
  return { proposal: id, version: out.version }
}

let chooseRole = async (
  host: Proposing,
  space: Space,
  app: App,
  who: Who,
  asked: unknown,
  copy = false,
) => {
  let names = who.roles ?? [who.role!]
  let definitions = who.roles ? await host.roles(space, app) : []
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
  host: Proposing,
  { who, space, app }: { who: Who; space: Space; app: App },
  args: { role?: unknown; request: unknown; files?: unknown; copy?: boolean },
): Promise<{ proposal: string; base: number; reviewer: string | null }> => {
  if (host.only && host.only != app.eid) {
    throw refuse(
      'access',
      'This conversation can propose changes to its own app.',
    )
  }
  let role = await chooseRole(host, space, app, who, args.role, args.copy)
  let reviewer = await reviewerOf(host, space, app, role)
  let request = text(args.request, 'request').trim()
  if (!request || request.length > 10_000) {
    throw refuse('arguments', 'Describe the change in up to 10,000 characters.')
  }
  let files = proposalFiles(args.files)
  let id = mint()
  let base = app.version ?? 0
  await host.directory.stamp({
    entities: [{
      entity: { eid: id },
      app_proposal: {
        app: app.eid,
        by: host.person,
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
    await host.queue(space, app, id).catch((error) => {
      caught(error, { request: 'queue proposal review', app: app.slug })
      if (reviewer == 'operator') {
        return host.directory.stamp({
          entities: [{
            entity: { eid: id },
            $was: { ...pendingProposal, app_proposal_referred: { '': null } },
            app_proposal_referred: {
              by: space.eid,
              at: mark(host, who).at,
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

let target = async (
  reach: Pick<Reach, 'rows'>,
  host: Proposing,
  args: Comp,
): Promise<{ space: Space; app: App; who: Who }> => {
  if (!host.scope) return await reach.rows(args)
  let at = await host.directory.appAt(host.scope.app)
  if (
    !at || at.space.eid != host.scope.space ||
    args.proposal != host.scope.proposal ||
    ![at.app.slug, at.app.eid].includes(String(args.app)) ||
    args.space != null &&
      ![at.space.slug, at.space.eid].includes(String(args.space))
  ) throw refuse('access', 'This app is outside the Operator review.')
  return { ...at, who: scopeWho(host, 'owner') }
}

type Rows = Pick<Reach, 'rows'>
type Work = Pick<AppWork, 'proposing'>

/** app_propose: send a change to its reviewer. */
export let proposed = async (
  reach: Rows,
  { proposing: host }: Work,
  args: Comp,
): Promise<Answer> => {
  let at = await reach.rows(args)
  let value = await proposeAppChange(host, at, {
    role: args.role,
    request: args.request,
    files: args.files,
  })
  return {
    text: 'Saved the proposal for review. The live app is unchanged.',
    value,
    space: at.space,
  }
}

/** app_proposals: the proposals this caller wrote or may review. */
export let listed = async (
  reach: Rows,
  { proposing: host }: Work,
  args: Comp,
): Promise<Answer> => {
  let { who, app, space } = await target(reach, host, args)
  let id = args.proposal == null ? undefined : text(args.proposal, 'proposal')
  let proposals: Proposal[] = []
  for (let p of await proposalRows(host.directory, space, app, id)) {
    if (host.scope) {
      if (scopeOf(host, space, app, p.eid)) proposals.push(p)
      continue
    }
    let standing = await proposalStanding(host, space, app, who, p)
    if (standing.view) {
      proposals.push(standing.source ? p : { ...p, files: [] })
    }
  }
  let value = { proposals }
  return { text: JSON.stringify(value), value, space }
}

/** app_proposal_review: act on a proposal as its reviewer. */
export let reviewed = async (
  reach: Rows,
  { proposing: host }: Work,
  args: Comp,
): Promise<Answer> => {
  let { app, space } = await target(reach, host, args)
  let act = args.act
  if (
    act !== 'publish' && act !== 'return' && act !== 'prepare' &&
    act !== 'refer'
  ) {
    throw refuse('arguments', 'Choose a proposal review action.')
  }
  let value = await reviewProposal(
    host,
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
}
