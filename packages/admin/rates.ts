// `admin_budget` and `admin_fee`: a space's budget and fee, and the platform's
// own. One implementation, over what its host lends: the whole directory
// (`directory`), which only reads, or `rates`, which a saved account reads and
// sets (./account-rates.ts). Composed in a store other people's turns also run
// over, they refuse whoever is lent neither. A Worker takes this module as the
// package's tools, so nothing here reaches the box.
import type { Bundle } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { said } from '@yaks/tools/result'
import { refuse } from '@yaks/tools/arguments'
import {
  budgetLines,
  type FreeBudget,
  freeBudgetLine,
  type SpaceBudget,
} from '@yaks/billing/budget'
import {
  type BudgetDirectory,
  freePlan,
  standing,
} from '@yaks/billing/budget-door'
import { rate } from '@yaks/selling/fee'
import { feeOf } from '@yaks/selling/sell'
import { perUnit } from '@yaks/text/money'

/** What the platform takes from a sale, in basis points, and the rate as a
 * person reads it. */
export type Fee = { bps: number; rate: string; space?: string }

/** Budgets and fees as one caller reaches them. */
export type Rates = {
  budget: (space: string) => Promise<SpaceBudget>
  freeBudget: () => Promise<FreeBudget>
  /** a space's, else the platform's default */
  fee: (space?: string) => Promise<Fee>
  /** absent where they are only read */
  set?: {
    /** dollars a month; '' hands the space back to its plan's */
    budget: (space: string, dollars: string) => Promise<SpaceBudget>
    compute: (
      space: string,
      fields: Record<string, string>,
    ) => Promise<SpaceBudget>
    freeBudget: (dollars: string) => Promise<FreeBudget>
    fee: (bps: number, space?: string) => Promise<Fee>
  }
}

/** What the host lends: the directory an admin's view reads, or the rates as
 * the account a call names (`as`) reaches them. */
export type RateOptions = {
  directory?: BudgetDirectory
  rates?: (as?: string) => Promise<Rates>
}

/** The rates a directory reads. */
export let directoryRates = (dir: BudgetDirectory): Rates => {
  let named = async (slug: string) => {
    let space = await dir.space(slug)
    if (!space) throw refuse('missing', `no space is called "${slug}"`)
    return space
  }
  return {
    budget: async (slug) => standing(dir, await named(slug)),
    freeBudget: async () => freePlan(await dir.freeBudget()),
    fee: async (slug) => {
      let space = slug ? await named(slug) : await dir.platform()
      if (!space) {
        throw refuse('missing', 'the directory has not seeded yet')
      }
      let bps = await feeOf(dir, space)
      return { bps, rate: rate(bps), ...slug ? { space: space.slug } : {} }
    },
  }
}

/** The implementations of `admin_budget` and `admin_fee`. */
export let runs = (_host: unknown, options: RateOptions = {}): Runs => {
  let reached = async (as?: string): Promise<Rates> => {
    if (options.directory) return directoryRates(options.directory)
    if (options.rates) return await options.rates(as)
    throw refuse('access', 'only the platform’s admin reads this')
  }
  let setting = (rates: Rates) => {
    if (rates.set) return rates.set
    throw refuse('access', 'this is only read here, never set')
  }
  // A call's words. What is malformed is refused before an account is read.
  let words = (call: Bundle) => {
    let args = argsOf(call)
    return (name: string): string | undefined =>
      typeof args[name] == 'string'
        ? (args[name] as string).trim() || undefined
        : undefined
  }
  return {
    admin_budget: async (call: Bundle) => {
      let word = words(call)
      let space = word('space'), tier = word('tier')
      let dollars = word('dollars'), compute = word('compute')
      if (tier ? tier != 'free' || space : !space) {
        throw refuse('arguments', 'choose a space or the Free plan')
      }
      if (dollars != null && !/^(\d+(\.\d+)?|plan)$/.test(dollars)) {
        throw refuse('arguments', `not a number of dollars: ${dollars}`)
      }
      if (tier && dollars == 'plan') {
        throw refuse(
          'arguments',
          'give the monthly Free plan budget in dollars',
        )
      }
      if (compute != null && (tier || dollars != null)) {
        throw refuse(
          'arguments',
          'set compute for a space, separately from dollars',
        )
      }
      let rates = await reached(word('as'))
      if (tier) {
        return [said(
          call,
          freeBudgetLine(
            dollars == null
              ? await rates.freeBudget()
              : await setting(rates).freeBudget(dollars),
          ),
        )]
      }
      if (compute != null) {
        let fields = Object.fromEntries(
          ['awake', 'command', 'image'].flatMap((key) => {
            let value = word(key)
            return value == null ? [] : [[key, value]]
          }),
        )
        return [said(
          call,
          budgetLines(
            await setting(rates).compute(space!, { ...fields, compute }),
          ),
        )]
      }
      return [said(
        call,
        budgetLines(
          dollars == null
            ? await rates.budget(space!)
            : await setting(rates).budget(
              space!,
              dollars == 'plan' ? '' : dollars,
            ),
        ),
      )]
    },
    admin_fee: async (call: Bundle) => {
      let word = words(call)
      let bps = word('bps'), space = word('space')
      if (bps != null && !/^\d+$/.test(bps)) {
        throw refuse(
          'arguments',
          `not a whole number of basis points: ${bps}`,
        )
      }
      let rates = await reached(word('as'))
      let now = bps == null
        ? await rates.fee(space)
        : await setting(rates).fee(Number(bps), space)
      return [said(
        call,
        `${now.space ? now.space + ' · ' : ''}${now.bps} bps — ${
          perUnit(now.rate, 'sale')
        }`,
      )]
    },
  }
}
