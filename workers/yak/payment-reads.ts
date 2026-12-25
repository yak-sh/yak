// A space's payments as its Selling and Billing pages draw them
// (@yaks/billing/plan-rows, @yaks/selling/payment-rows): its plan card,
// where it stands with selling
// and whom it is billed to, which no store holds, read of the space's row
// and its payment provider for the page graph's door (reach-door.ts) and the
// page's first paint (manage.ts). The door reads them again each time the
// directory says the space's row moved (side.ts `paymentRows`).
//
// And what those pages write there, done as the space's owner: the cap on
// its use past the plan, an invoice asked for, its seller's account disconnected, and
// a button that leaves for the provider's page, answered with where to go.
import { part as readPart, type Progress } from '@yaks/effects/progress'
import { invoicing } from '@yaks/billing/plan-invoice'
import type { Bundle } from '@yaks/graph'
import { billedRows, missingRow, planRow } from '@yaks/billing/plan-rows'
import {
  type Part,
  type PaymentAct,
  sellingRow,
} from '@yaks/selling/payment-rows'
import { CallError } from '@yaks/tools/errors'
import { type Donations, donationsOf } from '@yaks/selling/donation-loans'
import { billedTo, planCard } from '@yaks/billing/billing'
import { checkout, invoice, portal, setCap, setFilesExtra } from './billing.ts'
import { caught, defect } from '@yaks/workerd/defects'
import type { Directory } from './directory.ts'
import { reachableSpaces } from '@yaks/friends/friend-reads'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { sentence } from '@yaks/dashboard/page-parts'
import { payments, shareDonationAccount, via } from './payments.ts'
import {
  connect,
  disconnect,
  feeOf,
  linkable,
  linking,
  refusedSell,
  selling,
} from './sell.ts'

/** The space `eid` as `person`, its owner, holds it; none for anybody else,
 * or a space in the trash. */
export let ownedSpace = async (
  dir: Directory,
  person: string,
  eid: string,
): Promise<Space | undefined> =>
  (await dir.seated(person)).find((s) =>
    s.space.eid == eid && !s.space.trashed && s.role == 'owner'
  )?.space

let report =
  (space: Pick<Space, 'slug'>, request: string) => (error: unknown) =>
    caught(error, { request, space: space.slug })

export let invoiceProgress = async (
  dir: Directory,
  space: Pick<Space, 'slug'> & Partial<Pick<Space, 'eid'>>,
): Promise<Progress | null> => {
  let read = await readPart(
    () => invoicing(dir, space.eid ?? space),
    report(space, 'read invoice request'),
  )
  return read.ok ? read.value : {
    state: 'failed',
    message:
      'We couldn’t check for a pending invoice. Reload Billing before making another purchase.',
  }
}

/** What `space` shares of its donation account and borrows, and the
 * spaces its owner `person` could share it with. */
export let donationAccountsFor = async (
  dir: Directory,
  space: Space,
  person: string,
): Promise<Donations | null> => {
  let read = await readPart(
    () => donationsOf(dir, space, via, () => reachableSpaces(dir, person)),
    report(space, 'read donation accounts'),
  )
  return read.ok ? read.value : null
}

/** The rows of `space` the page graph's `part` line holds, as its owner
 * `person` reads them. */
export let paymentRead = async (
  env: Env,
  dir: Directory,
  space: Space & { invoicing?: Progress | null },
  part: Exclude<Part, 'allowances'>,
  person: string,
  donationAccounts?: Donations | null,
): Promise<Bundle[]> => {
  let pay = await payments(env)
  if (part == 'planCard') {
    let pending = space.invoicing === undefined
      ? await invoiceProgress(dir, space)
      : space.invoicing
    return [planRow(space.eid, {
      ...pending ? { invoicing: pending } : {},
      ...planCard(pay.plans, space),
      provider: pay.name,
    })]
  }
  if (part == 'selling') {
    // Only where the provider can be asked at all, since a button that
    // cannot work is worse than no block.
    if (!pay.shops.on()) return []
    let [linked, fee, donations] = await Promise.all([
      readPart(
        () => linkable(env, space),
        report(space, 'read seller linking'),
      ),
      readPart(
        async () => space.seller?.house ? 0 : await feeOf(dir, space),
        report(space, 'read seller fee'),
      ),
      donationAccounts === undefined
        ? donationAccountsFor(dir, space, person)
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
  let payer = await readPart(
    () => billedTo(pay.plans, space),
    report(space, 'read billing customer'),
  )
  return payer.ok ? billedRows(space.eid, payer.value) : [
    missingRow(
      'billedTo',
      space.eid,
      `We couldn’t read your billing contact from ${pay.name}. Manage billing shows your receipts.`,
    ),
  ]
}

// What a refusal the billing doors answered says.
let refusing = (no: string | null) => {
  if (no) throw new CallError('arguments', sentence(no))
}

// Where a billing door's answer sends the person: its `url`, or its refusal.
let followed = async (answer: Response) => {
  let out = await answer.json() as {
    url?: string
    error?: { message: string }
  }
  if (!out.url) refusing(out.error?.message ?? 'That did not go through')
  return out.url!
}

/** Do `act` on `space` as `person`, its owner, signed in with `req`'s
 * session, and answer the rows it moved. */
export let paymentApply = async (
  act: PaymentAct,
  env: Env,
  req: Request,
  dir: Directory,
  space: Space,
  person: string,
): Promise<Bundle[]> => {
  if (act.overageCap) {
    let { cap } = act.overageCap
    refusing(await setCap(env, req, space, cap))
    return [
      act,
      ...await paymentRead(
        env,
        dir,
        {
          ...space,
          overage: { spent: 0, billed: 0, ...space.overage, cap },
        },
        'planCard',
        person,
      ),
    ]
  }
  if (act.filesExtra) {
    let { gb } = act.filesExtra
    refusing(await setFilesExtra(env, req, space, gb))
    return [
      act,
      ...await paymentRead(
        env,
        dir,
        { ...space, extraFiles: gb },
        'planCard',
        person,
      ),
    ]
  }
  if (act.invoiceAsk) {
    let { email, name } = act.invoiceAsk
    refusing(await invoice(env, req, space, { email, name }))
    return [act]
  }
  if (act.sellStop) {
    if (space.seller?.account) await disconnect(env, space)
    return [
      act,
      ...await paymentRead(
        env,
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
    await shareDonationAccount(env, dir, space, person, act.donationLoan)
    return [act, ...await paymentRead(env, dir, space, 'selling', person)]
  }
  if (!act.leave) return []
  let { door, tier, per } = act.leave
  let url = door == 'checkout'
    ? await followed(
      await checkout(env, req, space, {
        tier: tier == 'pro' ? 'pro' : 'plus',
        per: per == 'year' ? 'year' : 'month',
      }),
    )
    : door == 'portal'
    ? await followed(await portal(env, req, space))
    : door == 'link'
    ? await linking(env, space, person)
    : await started(env, dir, space, person)
  return [{ ...act, leave: { ...act.leave, url } }]
}

// The provider's own hosted onboarding for a new account. A call to it that
// fails is filed, and the page says so.
let started = async (
  env: Env,
  dir: Directory,
  space: Space,
  person: string,
) => {
  let no = refusedSell(space, env)
  if (no) throw new CallError('conflict', no)
  try {
    return (await connect(env, space, await dir.emailAt(person) ?? '')).url
  } catch (e) {
    defect(e, { request: 'start selling' })
    let { name } = await payments(env)
    throw new CallError(
      'conflict',
      `We couldn't reach ${name} just now. Try again in a minute.`,
    )
  }
}
