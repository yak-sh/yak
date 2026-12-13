// A budget for a caller's own model calls: each call says what it cost and
// what the budget has spent, and a call once the budget is spent is refused
// before it is paid for. What a script or an agent draws with on its own key
// goes through one, so its spend is seen as it runs rather than on the bill.

import { measured } from './afford.ts'
import { ModelError, type Price, type Reply } from './mod.ts'
import { listPrice } from './prices.ts'

export type Budget = {
  /** the most dollars the calls may spend */
  dollars: number
  /** what was spent before these calls, as by a session's earlier runs */
  spent?: number
  /** told after each call: its model, its dollars (undefined where neither
   * the reply nor the price says) and the budget's spent total */
  say?: (line: string) => void
  /** the price a model is weighed at where its reply reports no cost */
  price?: (model: string) => Price | undefined
}

let money = (n: number) => '$' + n.toFixed(2)

/** Holds a call to the budget it was made by. */
export type Held = <Req extends { model: string }, R extends Reply>(
  call: (req: Req) => Promise<R>,
) => (req: Req) => Promise<R>

/** A budget's hold, and what it has spent so far. */
export type Budgeted = Held & { spent: () => number }

/**
 * A budget the calls it holds share: each is refused with a `ModelError`
 * coded `limit` once the calls before it spent the budget, and each reply is
 * told on `say`.
 *
 * ```ts
 * import { budget } from '@yaks/model/budget'
 * import { equal } from '@yaks/testing'
 *
 * let said: string[] = []
 * let held = budget({ dollars: 0.5, say: (line) => said.push(line) })
 * let answer = async (req: { model: string }) =>
 *   ({ id: 'r', model: req.model, items: [], cost: 0.3 })
 * let draw = held(answer), redraw = held(answer)
 * await draw({ model: 'gpt-image-2.6-sunburst' })
 * await redraw({ model: 'gpt-image-2.6-sunburst' })
 * equal(said, [
 *   'gpt-image-2.6-sunburst: $0.30 (budget $0.30 of $0.50)',
 *   'gpt-image-2.6-sunburst: $0.30 (budget $0.60 of $0.50)',
 * ])
 * equal(held.spent(), 0.6)
 * await draw({ model: 'gpt-image-2.6-sunburst' }).catch((e) => said.push(e.code))
 * equal(said.at(-1), 'limit')
 * ```
 */
export let budget = (
  { dollars, spent = 0, say = console.log, price = listPrice }: Budget,
): Budgeted => {
  let held: Held = (call) => async (req) => {
    if (spent >= dollars) {
      throw new ModelError(
        'limit',
        `Spent ${money(spent)} of a ${
          money(dollars)
        } budget. Use a mock model or a few small images, or give it a larger budget.`,
      )
    }
    let reply = await call(req)
    let cost = measured(reply, price(req.model))?.dollars
    spent += cost ?? 0
    say(
      `${req.model}: ${cost == null ? 'cost unknown' : money(cost)} (budget ${
        money(spent)
      } of ${money(dollars)})`,
    )
    return reply
  }
  return Object.assign(held, { spent: () => spent })
}
