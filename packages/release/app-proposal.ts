import type { Bundle } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import { appCodes, type appStanding } from '@yaks/platform/app-authority'
import { owned } from '@yaks/platform/versions'

export type ProposalFile = { path: string; content: string }
type Mark = { by: string; at: string }
type ProposalBody = {
  app: string
  by: string
  role: string
  reviewer?: string
  operator: boolean
  base: number
  files: ProposalFile[]
}
export type Proposal = ProposalBody & {
  eid: string
  request: string
  at: string
  published?: Mark & { version: number }
  returned?: Mark & { reason: string }
  prepared?: Mark
  referred?: Mark & { reason: string }
}

export let proposalOf = (b: Bundle): Proposal => {
  let prepared = b.app_proposal_prepared as
    | (Mark & { files: ProposalFile[] })
    | undefined
  let proposal = b.app_proposal as ProposalBody
  return {
    ...proposal,
    files: prepared?.files ?? proposal.files,
    eid: b.entity.eid,
    request: String((b.doc as { body: string }).body),
    at: String((b.created as { at: string }).at),
    published: b.app_proposal_published as Proposal['published'],
    returned: b.app_proposal_returned as Proposal['returned'],
    prepared: prepared && { by: prepared.by, at: prepared.at },
    referred: b.app_proposal_referred as Proposal['referred'],
  }
}

/** What an authenticated person can see and decide on a proposal. The app's
 * current reviewer setting is read by the host. A referred Operator review
 * belongs to the owners. */
export let proposalAccess = (
  person: string,
  standing: ReturnType<typeof appStanding>,
  proposal: Pick<Proposal, 'by' | 'referred'>,
  reviewer: string | null,
): { view: boolean; review: boolean; source: boolean } => {
  let owner = standing.role == 'owner' && !standing.guest
  let author = standing.role != null && proposal.by == person
  let review = appCodes(standing) &&
    (reviewer == person ||
      owner && (!reviewer || reviewer == 'operator' && !!proposal.referred))
  return { view: review || owner || author, review, source: review || owner }
}

/** Limit a proposal to text an Update can show and a normal app can release. */
export let proposalFiles = (value: unknown): ProposalFile[] => {
  if (value == null) return []
  if (!Array.isArray(value)) throw refuse('arguments', 'Files must be a list.')
  let found = new Set<string>()
  let bytes = 0
  let encoder = new TextEncoder()
  return value.map((file: Partial<ProposalFile> | null) => {
    let { path, content } = file ?? {}
    if (
      typeof path != 'string' || typeof content != 'string' ||
      !owned(path) || path.includes('\\') ||
      [...path].some((letter) => letter.charCodeAt(0) < 32) ||
      path.split('/').some((part) =>
        !part || part == '.' || part == '..' || part == '__proto__'
      )
    ) throw refuse('arguments', 'Provide app-relative paths and text content.')
    if (found.has(path)) {
      throw refuse('arguments', `Repeated file path: ${path}.`)
    }
    found.add(path)
    bytes += encoder.encode(path).length + encoder.encode(content).length
    if (bytes > 256 * 1024) {
      throw refuse('limit', 'A proposal can carry up to 256 KiB of text files.')
    }
    return { path, content }
  })
}

/** A proposal can be returned or published once, in the same patch that
 * takes the action. The release includes its publication mark at commit. */
export let pendingProposal = {
  app_proposal_published: { '': null },
  app_proposal_returned: { '': null },
}
