/** Owner grants for donation checkout on a connected account. */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/guard'
import { sha256 } from '@yaks/graph/sha256'
import { type Line, line } from '@yaks/query'
import { opened, signed } from '@yaks/secrets/signed'
import { CallError } from '@yaks/tools/errors'
import { SLUG } from '@yaks/platform/names'
import type { SpaceChoice } from '@yaks/platform/space-pick'

type Seller = {
  via: string
  account: string
  ready: boolean
  house?: boolean
}

type Space = {
  eid: string
  slug: string
  title: string
  seller: Seller | null
  trashed?: unknown
}

export type DonationDirectory = {
  at: (eid: string) => Promise<Space | null>
  space: (slug: string) => Promise<Space | null>
  role: (space: Space, person: string) => Promise<string | null>
  read: (query: Line) => Promise<Bundle[]>
  stamp: (
    patch: { entities: Bundle[] },
    headers?: Record<string, string>,
  ) => Promise<Bundle[]>
}

type Loan = {
  lender: string
  borrower: string
  account: string
  by: string
  at: string
  designation?: string
}

export type Donations = {
  canLend: boolean
  lent: { borrower: string; slug: string; title: string; designation: string }[]
  /** The spaces the reader could let take donations here: those they can
   * reach, but this one and those already let. */
  spaces?: SpaceChoice[]
  borrowed?: { lender: string; designation: string; active: boolean }
}

let loanEid = (borrower: string) => derivedEid(`donation-loan|${borrower}`)

let loanOf = (row?: Bundle) => row?.donation_loan as Loan | undefined

let incoming = async (dir: DonationDirectory, borrower: string) =>
  loanOf(
    (await dir.read(line`.entity.eid=${loanEid(borrower)}&.donation_loan`))[0],
  )

let title = (space: Space) => space.title.trim() || space.slug

let oneLine = (value: string) => value.trim().replace(/\s+/g, ' ')

let designationOf = (loan: Loan, borrower: Space) =>
  loan.designation ||
  Array.from(oneLine(title(borrower))).slice(0, 200).join('')

export let donationSeller = (
  space: Space | null,
  via: string,
): string | null => {
  let seller = space?.seller
  return !space?.trashed && seller?.via == via && seller.ready && !seller.house
    ? seller.account || null
    : null
}

let borrowedFrom = async (
  dir: DonationDirectory,
  borrower: Space,
  via: string,
) => {
  let loan = await incoming(dir, borrower.eid)
  if (!loan) return null
  let lender = await dir.at(loan.lender)
  return lender && !lender.trashed
    ? {
      lender,
      account: loan.account,
      designation: designationOf(loan, borrower),
      ready: donationSeller(lender, via) == loan.account,
    }
    : null
}

export let borrowedDonation = async (
  dir: DonationDirectory,
  borrower: Space,
  via: string,
): Promise<
  {
    lender: Space
    account: string
    designation: string
    ready: boolean
  } | null
> => {
  if (borrower.trashed || donationSeller(borrower, via)) return null
  let found = await borrowedFrom(dir, borrower, via)
  return found?.ready ? found : null
}

let outgoing = (dir: DonationDirectory, space: Space) =>
  dir.read(line`.donation_loan.lender=${space.eid}&.donation_loan`)

/** Spaces with a grant on this connected account. */
export let donationBorrowers = async (
  dir: DonationDirectory,
  lender: Space,
  account: string,
): Promise<Space[]> => {
  let rows = await outgoing(dir, lender)
  return (await Promise.all(rows.map(async (row) => {
    let loan = loanOf(row)!
    return loan.account == account ? await dir.at(loan.borrower) : null
  }))).filter((space): space is Space => !!space && !space.trashed)
}

export let donationsOf = async (
  dir: DonationDirectory,
  space: Space,
  via: string,
  reach?: () => Promise<SpaceChoice[]>,
): Promise<Donations> => {
  let canLend = !!donationSeller(space, via)
  let [rows, incoming, reached] = await Promise.all([
    outgoing(dir, space),
    borrowedFrom(dir, space, via),
    canLend && reach ? reach() : undefined,
  ])
  let lent = await Promise.all(rows.map(async (row) => {
    let loan = loanOf(row)!
    let borrower = await dir.at(loan.borrower)
    return borrower && {
      borrower: loan.borrower,
      slug: borrower.slug,
      title: title(borrower),
      designation: designationOf(loan, borrower),
    }
  }))
  let granted = new Set(rows.map((row) => loanOf(row)!.borrower))
  return {
    canLend,
    lent: lent.flatMap((row) => row ? [row] : []),
    ...(reached
      ? {
        spaces: reached.filter((s) =>
          s.eid != space.eid && !granted.has(s.eid)
        ),
      }
      : {}),
    ...(incoming
      ? {
        borrowed: {
          lender: title(incoming.lender),
          designation: incoming.designation,
          active: incoming.ready && !donationSeller(space, via),
        },
      }
      : {}),
  }
}

/** Grant or withdraw a loan as the lending space's owner, against the grant read. */
export let changeDonationLoan = async (
  dir: DonationDirectory,
  lender: Space,
  owner: string,
  via: string,
  act: { borrower: string; withdraw: boolean; designation?: string },
  headers: Record<string, string> = {},
): Promise<
  {
    borrower: Space
    account: string
  } | undefined
> => {
  if (lender.trashed || await dir.role(lender, owner) != 'owner') {
    throw new CallError('forbidden', 'Only an owner can lend this account.')
  }
  let name = act.borrower.trim().toLowerCase()
  let borrower = /^[0-9a-f-]{36}$/.test(name)
    ? await dir.at(name)
    : SLUG.test(name)
    ? await dir.space(name)
    : null
  if (
    !borrower || borrower.eid == lender.eid ||
    (!act.withdraw && borrower.trashed)
  ) {
    throw new CallError(
      'arguments',
      'Choose another space to receive donations.',
    )
  }
  let eid = loanEid(borrower.eid)
  let held = await incoming(dir, borrower.eid)
  let guard = {
    entity: { eid },
    $was: { donation_loan: { at: token(held?.at ?? null) } },
  }
  let asOwner = { ...headers, 'x-yak-person': owner }
  if (act.withdraw) {
    if (held?.lender == lender.eid) {
      await dir.stamp(
        { entities: [{ ...guard, donation_loan: null }] },
        asOwner,
      )
    }
    return
  }
  if (held && held.lender != lender.eid) {
    throw new CallError(
      'conflict',
      'That space already has a donation account grant.',
    )
  }
  let account = donationSeller(lender, via)
  if (!account) {
    throw new CallError(
      'conflict',
      'Connect a payment account ready to take payments first.',
    )
  }
  let designation = oneLine(act.designation ?? '') || null
  if (designation && Array.from(designation).length > 200) {
    throw new CallError(
      'arguments',
      'Use 200 characters or fewer for the designation.',
    )
  }
  if (held?.account == account && (held.designation ?? null) == designation) {
    return { borrower, account }
  }
  await dir.stamp({
    entities: [{
      ...guard,
      donation_loan: {
        lender: lender.eid,
        borrower: borrower.eid,
        account,
        by: owner,
        at: new Date().toISOString(),
        designation,
      },
    }, {
      entity: { eid: lender.eid },
      $was: { seller: { account: token(account), ready: token(true) } },
    }],
  }, asOwner)
  return { borrower, account }
}

let label = 'yaks.app/lent-donation'

let route = (account: string, tags: Record<string, string>): string =>
  sha256(JSON.stringify([
    account,
    tags.space,
    tags.app,
    tags.gift_app,
    tags.fund,
    tags.designation,
    tags.gift_mode,
    tags.covered,
    tags.buyer,
    tags.via,
    ...(tags.fundraiser ? [tags.fundraiser] : []),
  ]))

/** Attest to the route at checkout time so it survives withdrawal and account
 * changes. Account owners can edit Stripe metadata. */
export let signDonation = (
  secret: string,
  account: string,
  tags: Record<string, string>,
): Promise<string> => signed(label, route(account, tags), secret)

/** Whether the checkout was issued for this destination on this account. */
export let verifiedDonation = async (
  secret: string | undefined,
  account: string,
  tags: Record<string, string>,
): Promise<boolean> =>
  !!(secret && tags.donation_route && tags.fund && tags.space &&
    tags.gift_app &&
    await opened(label, tags.donation_route, secret) == route(account, tags))
