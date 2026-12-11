// A space's payments as its Selling and Billing pages draw them
// (@yaks/platform/payment-rows): its plan card, where it stands with selling
// and whom it is billed to, which no store holds, read of the space's row
// and its payment provider for the page graph's door (reach-door.ts) and the
// page's first paint (manage.ts). The door reads them again each time the
// directory says the space's row moved (side.ts `paymentRows`).
//
// And what those pages write there, done as the space's owner: the cap on
// its AI credit, an invoice asked for, its seller's account disconnected, and
// a button that leaves for the provider's page, answered with where to go.
import type { Bundle } from '@yaks/graph'
import {
  billedRows,
  type Part,
  type PaymentAct,
  planRow,
  sellingRow,
} from '@yaks/platform/payment-rows'
import { CallError } from '@yaks/tools/errors'
import { type Donations, donationsOf } from '@yaks/platform/donation-loans'
import {
  billedTo,
  buy,
  checkout,
  invoice,
  planCard,
  portal,
  setCap,
  setFilesExtra,
} from './billing.ts'
import { caught, defect } from '@yaks/workerd/defects'
import type { Directory } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { sentence } from './html.ts'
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

/** The rows of `space` the page graph's `part` line holds. */
export let paymentRead = async (
  env: Env,
  dir: Directory,
  space: Space,
  part: Exclude<Part, 'allowances'>,
  donationAccounts?: Donations,
): Promise<Bundle[]> => {
  let pay = await payments(env)
  if (part == 'planCard') {
    return [planRow(space.eid, {
      ...planCard(pay.plans, space),
      provider: pay.name,
    })]
  }
  if (part == 'selling') {
    // Only where the provider can be asked at all, since a button that
    // cannot work is worse than no block.
    if (!pay.shops.on()) return []
    let [linked, fee, donations] = await Promise.all([
      linkable(env, space),
      space.seller?.house ? 0 : feeOf(dir, space),
      donationAccounts ?? donationsOf(dir, space, via),
    ])
    let state = selling(space)
    let due = state == 'setup' ? space.seller?.due ?? [] : []
    return [sellingRow(space.eid, {
      state,
      house: !!space.seller?.house,
      linkable: linked,
      ...due.length ? { due } : {},
      provider: pay.name,
      ...pay.shops.costs ? { costs: pay.shops.costs } : {},
      fee,
      donations,
    })]
  }
  // A read that fails is reported, and the page says only that it bills.
  let payer = await billedTo(pay.plans, space).catch((e) => {
    caught(e, { request: 'read billing customer', space: space.slug })
    return null
  })
  return billedRows(space.eid, payer)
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
  if (act.creditCap) {
    let { cap } = act.creditCap
    refusing(await setCap(env, req, space, cap))
    return [
      act,
      ...await paymentRead(env, dir, {
        ...space,
        credit: { ...space.credit!, cap },
      }, 'planCard'),
    ]
  }
  if (act.filesExtra) {
    let { gb } = act.filesExtra
    refusing(await setFilesExtra(env, req, space, gb))
    return [
      act,
      ...await paymentRead(env, dir, { ...space, extraFiles: gb }, 'planCard'),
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
      ...await paymentRead(env, dir, { ...space, seller: null }, 'selling'),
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
    return [act, ...await paymentRead(env, dir, space, 'selling')]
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
    : door == 'credit'
    ? await followed(await buy(env, req, space))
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
