import type { Space } from '@yaks/platform/directory-types'
import type { InboxReceipt } from '@yaks/inbox/actions'
import type { Update } from '@yaks/dashboard/offer-rows'
import { refuse } from '@yaks/tools/arguments'
import {
  proposalRows,
  proposalStanding,
  type Proposing,
  reviewProposal,
} from './app-proposal-tool.ts'
import type { Directory } from '@yaks/directory/directory'
import type { Who } from '@yaks/platform/caller'

/** A space's proposals as Updates, those `who` may see. */
export let proposalUpdates = async (
  host: Proposing,
  space: Space,
  who: Who,
  includeFiles = true,
): Promise<Update[]> => {
  if (!who.person) return []
  let dir = host.directory
  let apps = new Map<string, ReturnType<Directory['appAt']>>()
  let proposals = await proposalRows(dir, space)
  let updates = await Promise.all(proposals.map(async (proposal) => {
    let app = apps.get(proposal.app)
    if (!app) apps.set(proposal.app, app = dir.appAt(proposal.app))
    let found = await app
    if (!found || found.app.trashed || found.space.eid != space.eid) return
    let standing = await proposalStanding(
      host,
      space,
      found.app,
      who,
      proposal,
    )
    if (!standing.view) return
    let { published, returned, prepared, referred } = proposal
    let needs = standing.review && !published && !returned
    let outcome = published
      ? `Released as version ${published.version}.`
      : returned
      ? `Returned for changes. ${returned.reason}`
      : referred && who.role == 'owner'
      ? `The Operator asked for an owner’s review. ${referred.reason}`
      : needs
      ? undefined
      : 'Waiting for review.'
    return {
      eid: proposal.eid,
      about: found.app.eid,
      at: published?.at ?? returned?.at ?? referred?.at ?? prepared?.at ??
        proposal.at,
      subject: `${found.app.title || found.app.slug} proposal`,
      words: proposal.request,
      needs,
      unread: false,
      dismissed: false,
      proposal: {
        files: includeFiles && needs
          ? proposal.files.map(({ path, content }) => ({ path, content }))
          : [],
        canPublish: needs && !!proposal.files.length,
        outcome,
      },
    } satisfies Update
  }))
  return updates.filter((update) => update != null)
}

/** An Updates action uses the proposal tool's current review authority. */
export let answerProposal = async (
  host: Proposing,
  space: Space,
  who: Who,
  id: string,
  act: 'publish' | 'return',
  reason?: string,
): Promise<InboxReceipt> => {
  if (!who.person) throw refuse('access', 'Sign in to review this proposal.')
  let dir = host.directory
  let [proposal] = await proposalRows(dir, space, undefined, id)
  let found = proposal && await dir.appAt(proposal.app)
  if (
    !proposal || !found || found.space.eid != space.eid || found.app.trashed
  ) {
    throw refuse('missing', 'The proposal is no longer available.')
  }
  let receipt = {
    label: act == 'publish' ? 'Approved and released' : 'Returned for changes',
  }
  let same = act == 'publish'
    ? proposal.published?.by == who.person
    : proposal.returned?.by == who.person &&
      proposal.returned.reason == reason?.trim()
  // The browser may have lost the receipt while the retained review committed.
  if (
    same &&
    (await proposalStanding(host, space, found.app, who, proposal)).review
  ) {
    return receipt
  }
  await reviewProposal(
    host,
    space,
    found.app,
    id,
    act,
    reason,
  )
  return receipt
}
