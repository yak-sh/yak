/**
 * A space's payments as its Selling and Billing pages draw them
 * (./payment-rows.ts, @yaks/billing/plan-rows): where it stands with selling
 * beside its plan (@yaks/billing/plan-reads), which no store holds, read of
 * the space's row and its payment provider for the page graph's door and the
 * page's first paint. The door reads them again each time the directory says
 * the space's row moved (`paymentRows`).
 *
 * And what those pages write, done as the space's owner: its plan's acts, its
 * seller's account disconnected, its donation account shared, and a button
 * that leaves to connect an account.
 *
 * @module
 */
import {
  allowancesRead,
  invoiceProgress,
  ownedSpace,
  planApply,
  type PlanHost,
  planRead,
  type PlanSpace,
  rewardsOf,
} from '@yaks/billing/plan-reads'
import { part as readPart } from '@yaks/effects/progress'
import type { Bundle } from '@yaks/graph'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { CallError } from '@yaks/tools/errors'
import type { SpaceChoice } from '@yaks/ui/space-pick'
import { caught, defect } from '@yaks/workerd/defects'
import { type Donations, donationsOf } from './donation-loans.ts'
import {
  type Part,
  type PaymentAct,
  type paymentPart,
  sellingRow,
} from './payment-rows.ts'
import { shareDonationAccount } from './payments.ts'
import {
  connect,
  disconnect,
  feeOf,
  linkable,
  linking,
  refusedSell,
  type Selling,
  selling,
} from './sell.ts'

/** What a host lends the pages' reads and writes. */
export type PaymentHost = Selling & Pick<PlanHost, 'billing'> & {
  /** the spaces `person` could share a donation account with */
  reachable: (dir: Directory, person: string) => Promise<SpaceChoice[]>
  /** how many apps of `space` its owner `person` sees */
  apps: (dir: Directory, space: Space, person: string) => Promise<number>
}

let report =
  (space: Pick<Space, 'slug'>, request: string) => (error: unknown) =>
    caught(error, { request, space: space.slug })

// What `space` shares of its donation account and borrows, and the spaces its
// owner `person` could share it with.
let donationAccountsFor = async (
  host: PaymentHost,
  dir: Directory,
  space: Space,
  person: string,
): Promise<Donations | null> => {
  let read = await readPart(
    () => donationsOf(dir, space, host.via, () => host.reachable(dir, person)),
    report(space, 'read donation accounts'),
  )
  return read.ok ? read.value : null
}

/** The rows of `space` the page graph's `part` line holds, as its owner
 * `person` reads them. */
export let paymentRead = async (
  host: PaymentHost,
  dir: Directory,
  space: PlanSpace,
  part: Exclude<Part, 'allowances'>,
  person: string,
  donationAccounts?: Donations | null,
): Promise<Bundle[]> => {
  if (part != 'selling') return await planRead(host, dir, space, part)
  let pay = await host.payments()
  // Only where the provider can be asked at all, since a button that
  // cannot work is worse than no block.
  if (!pay.shops.on()) return []
  let [linked, fee, donations] = await Promise.all([
    readPart(
      () => linkable(host, space),
      report(space, 'read seller linking'),
    ),
    readPart(
      async () => space.seller?.house ? 0 : await feeOf(dir, space),
      report(space, 'read seller fee'),
    ),
    donationAccounts === undefined
      ? donationAccountsFor(host, dir, space, person)
      : donationAccounts,
  ])
  let missing = [
    ...!linked.ok ? ['account linking'] : [],
    ...!fee.ok ? ['selling fees'] : [],
    ...!donations ? ['shared donation accounts'] : [],
  ]
  let state = selling(space)
  let due = state == 'setup' ? space.seller?.due ?? [] : []
  return [sellingRow(space.eid, {
    state,
    house: !!space.seller?.house,
    linkable: linked.ok && linked.value,
    ...due.length ? { due } : {},
    provider: pay.name,
    ...pay.shops.costs ? { costs: pay.shops.costs } : {},
    ...fee.ok ? { fee: fee.value } : {},
    ...donations ? { donations } : {},
    ...missing.length
      ? {
        missing: `We couldn’t load ${
          missing.join(', ')
        }. Reload Selling to try again.`,
      }
      : {},
  })]
}

/** What a space's payments are read of its directory row: its plan,
 * seller, use past the plan and month. */
let accountOf = (space: Space) => ({
  tier: space.tier,
  plan: space.plan,
  seller: space.seller ?? null,
  overage: space.overage ?? null,
  comped: space.comped ?? null,
  budget: space.budget,
  starter: space.starter ?? null,
  meter: space.meter,
})

/** A space's payments as the directory answers its owner `person`. The
 * allowances are the page's rows, the month as the space's row holds it. The
 * rest the page graph's door reads of the provider (`paymentRead`) on the
 * space's row as answered here, `paymentAccount`, which the page never sees. */
export let paymentRows = async (
  host: PaymentHost,
  dir: Directory,
  person: string,
  { part, space: eid }: NonNullable<ReturnType<typeof paymentPart>>,
): Promise<Bundle[]> => {
  let space = await ownedSpace(dir, person, eid)
  if (!space) return []
  if (part == 'allowances') {
    return await allowancesRead(
      dir,
      space,
      () => host.apps(dir, space, person),
    )
  }
  return [{
    entity: { eid },
    paymentAccount: {
      ...accountOf(space),
      ...part == 'planCard'
        ? { invoicing: await invoiceProgress(dir, space) }
        : {},
    },
    ...(part == 'selling'
      ? { donations: await donationAccountsFor(host, dir, space, person) }
      : {}),
  }]
}

/** The rows Selling or Billing of `space` is first drawn from: its plan card,
 * and on Selling where it stands, on Billing its month. The payer joins
 * through the page graph after paint, since that read goes to the payment
 * provider. */
export let paymentDrawn = async (
  host: PaymentHost,
  dir: Directory,
  space: Space,
  person: string,
  view: 'selling' | 'billing',
): Promise<Bundle[]> =>
  (await Promise.all(
    view == 'selling'
      ? [
        paymentRead(host, dir, space, 'planCard', person),
        paymentRead(host, dir, space, 'selling', person),
      ]
      : [
        // By its address, so the read travels with the page's admission.
        Promise.all([
          invoiceProgress(dir, { slug: space.slug }),
          rewardsOf(dir, { slug: space.slug }),
        ]).then(([invoicing, rewards]) =>
          paymentRead(
            host,
            dir,
            { ...space, invoicing, rewards },
            'planCard',
            person,
          )
        ),
        paymentRows(host, dir, person, {
          part: 'allowances',
          space: space.eid,
        }),
      ],
  )).flat()

/** Do `act` on `space` as `person`, its owner, signed in with `req`'s
 * session, and answer the rows it moved. */
export let paymentApply = async (
  act: PaymentAct,
  host: PaymentHost,
  req: Request,
  dir: Directory,
  space: Space,
  person: string,
): Promise<Bundle[]> => {
  let planned = await planApply(act, host, req, dir, space)
  if (planned) return planned
  if (act.sellStop) {
    if (space.seller?.account) await disconnect(host, space)
    return [
      act,
      ...await paymentRead(
        host,
        dir,
        { ...space, seller: null },
        'selling',
        person,
      ),
    ]
  }
  if (act.donationLoan) {
    let { borrower, withdraw, designation } = act.donationLoan
    if (
      typeof borrower != 'string' || typeof withdraw != 'boolean' ||
      (designation != null && typeof designation != 'string')
    ) {
      throw new CallError('arguments', 'Choose a space to grant or withdraw.')
    }
    await shareDonationAccount(host, dir, space, person, act.donationLoan)
    return [act, ...await paymentRead(host, dir, space, 'selling', person)]
  }
  if (!act.leave) return []
  let url = act.leave.door == 'link'
    ? await linking(host, space, person)
    : await started(host, dir, space, person)
  return [{ ...act, leave: { ...act.leave, url } }]
}

// The provider's own hosted onboarding for a new account. A call to it that
// fails is filed, and the page says so.
let started = async (
  host: PaymentHost,
  dir: Directory,
  space: Space,
  person: string,
) => {
  let no = refusedSell(space, host)
  if (no) throw new CallError('conflict', no)
  try {
    return (await connect(host, space, await dir.emailAt(person) ?? '')).url
  } catch (e) {
    defect(e, { request: 'start selling' })
    let { name } = await host.payments()
    throw new CallError(
      'conflict',
      `We couldn't reach ${name} just now. Try again in a minute.`,
    )
  }
}
