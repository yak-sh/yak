// The `yak/admin` tools facet: the platform admin's reads of any space's
// budget and fee (vocab/admin.vocab.json). Each only reads, through the whole
// directory its host lends for one admin's view (`directory`): composed in a
// store other people's turns also run over, they refuse whoever is lent none.
import type { Bundle } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { said } from '@yaks/tools'
import { refuse } from '@yaks/tools/arguments'
import { budgetLines, freeBudgetLine } from '@yaks/platform/budget'
import {
  type BudgetDirectory,
  freePlan,
  standing,
} from '@yaks/platform/budget-door'
import { rate } from '@yaks/platform/fee'
import { perUnit } from '@yaks/platform/price'
import { feeOf } from '@yaks/platform/sell'

/** What the host lends: the directory an admin's view reads. */
export type AdminOptions = { directory?: BudgetDirectory }

let text = (v: unknown) => typeof v == 'string' ? v.trim() : ''

export let runs = (_host: unknown, options: AdminOptions = {}): Runs => {
  let whole = () => {
    if (options.directory) return options.directory
    throw refuse('access', 'only the platform’s admin reads this')
  }
  return {
    admin_budget: async (call: Bundle) => {
      let dir = whole(), args = argsOf(call)
      let slug = text(args.space), tier = text(args.tier)
      if (tier) {
        if (tier != 'free' || slug) {
          throw refuse('arguments', 'choose a space or the Free plan')
        }
        return [said(call, freeBudgetLine(freePlan(await dir.freeBudget())))]
      }
      let space = slug ? await dir.space(slug) : null
      if (!space) throw refuse('missing', `no space is called "${slug}"`)
      return [said(call, budgetLines(await standing(dir, space)))]
    },
    admin_fee: async (call: Bundle) => {
      let dir = whole(), slug = text(argsOf(call).space)
      let space = await (slug ? dir.space(slug) : dir.platform())
      if (!space) {
        throw refuse(
          'missing',
          slug
            ? `no space is called "${slug}"`
            : 'the directory has not seeded yet',
        )
      }
      let bps = await feeOf(dir, space)
      return [said(
        call,
        `${slug ? space.slug + ' · ' : ''}${bps} bps — ${
          perUnit(rate(bps), 'sale')
        }`,
      )]
    },
  }
}
