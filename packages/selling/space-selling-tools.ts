import type { Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { saying } from '@yaks/tools/value'
import type { SpaceReach } from '@yaks/platform/space-reach'
import { flag, refuse, text } from '@yaks/tools/arguments'
import { vouched } from '@yaks/platform/caller'
import { donationsOf } from './donation-loans.ts'
import { rate } from './fee.ts'
import { shareDonationAccount } from './payments.ts'
import { perUnit } from '@yaks/text/money'
import {
  backTo as sellingAt,
  connect,
  disconnect,
  linkable,
  platformFee,
  refusedSell,
  type Selling,
  selling,
} from './sell.ts'

/** A person's space operations, with the selling host the sale tools run on. */
export type SellingReach = SpaceReach & { selling: () => Selling }

let sell = async (reach: SellingReach, args: Comp) => {
  let { space } = await reach.own(args)
  let { name, shops } = await reach.payments()
  if (args.disconnect != null && flag(args.disconnect, 'disconnect')) {
    if (!space.seller?.account) {
      throw refuse(
        'conflict',
        `${space.slug} is not selling through ${name}`,
      )
    }
    await disconnect(reach.selling(), space)
    return {
      text: `${space.slug} has stopped selling. Their ${name} account is ` +
        'untouched — their money, their records, their dashboard, all ' +
        'exactly where they were — and nothing here can charge on it now.',
      space,
    }
  }
  if (!shops.on()) {
    throw refuse('unavailable', 'selling is not switched on here')
  }
  let no = refusedSell(space, reach.host)
  if (no) throw refuse('limit', no)
  if (selling(space) == 'ready') {
    return {
      text: `${space.slug} is already selling: ${name} has them ready to ` +
        `take payments, and every app here can charge through POST ` +
        `/api/pay/checkout. We take ${
          rate(
            space.seller?.house ? 0 : await platformFee(reach.selling(), space),
          )
        } of ` +
        `each sale.`,
      space,
    }
  }
  // The address the platform already has for them, so the provider's form
  // opens with it filled in. Never one the agent named — the account is
  // minted against the person who is signed in, and an address an agent
  // chose would be an account onboarded to somebody else.
  let email = await reach.dir.emailAt(reach.person) ?? ''
  let made = await connect(reach.selling(), space, email)
  return {
    text:
      `Send them this link to finish setting up with ${name} — it is theirs ` +
      `alone, it is good once, and it expires:\n\n${made.url}\n\nNothing ` +
      `can be sold in ${space.slug} until they have been through it. They ` +
      `are the merchant: their charge, their money, their name on the ` +
      `statement, and refunds and disputes are theirs. We take ` +
      `${perUnit(rate(await platformFee(reach.selling(), space)), 'sale')}. ` +
      `Call space_sell again for a fresh link — it opens the ` +
      `same ${name} account, never a second one.` +
      (await linkable(reach.selling(), space)
        ? ` If they already have a ${name} account they would rather ` +
          `use, they connect it on ${sellingAt(space, reach.host)} instead.`
        : ''),
    space,
  }
}

let donationAccount = async (reach: SellingReach, args: Comp) => {
  let { space, who } = await reach.own(args)
  let withdraw = args.withdraw == null ? false : flag(args.withdraw, 'withdraw')
  if (args.borrower != null || withdraw || args.designation != null) {
    await shareDonationAccount(
      reach.selling(),
      reach.dir,
      space,
      reach.person,
      {
        borrower: text(args.borrower, 'borrower'),
        withdraw,
        designation: args.designation == null
          ? undefined
          : text(args.designation, 'designation'),
      },
      vouched(who),
    )
  }
  let { lent, borrowed } = await donationsOf(
    reach.dir,
    space,
    reach.selling().via,
  )
  return {
    text: [
      borrowed?.active
        ? `Donations go to ${borrowed.lender}’s account, designated ${borrowed.designation}.`
        : borrowed
        ? `The grant from ${borrowed.lender} for ${borrowed.designation} is currently unused.`
        : '',
      lent.length
        ? lent.map((loan) => `- ${loan.slug} — designated ${loan.designation}`)
          .join('\n')
        : 'No spaces have a grant to use this account.',
    ].filter(Boolean).join('\n\n'),
  }
}

/** The selling tools declared in space-mutations.vocab.json. */
export let runs = (reach: SellingReach): Runs => ({
  space_sell: async (call) => {
    let out = await sell(reach, argsOf(call))
    reach.reported(out.space)
    return saying(out.text)
  },
  space_donation_account: async (call) => {
    let out = await donationAccount(reach, argsOf(call))
    reach.reported(undefined)
    return saying(out.text)
  },
})
