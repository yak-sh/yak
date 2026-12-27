// Wrap a mail sender or native model provider in the space's meter.
import type { Host } from '@yaks/platform/host'
import { type Sender, Undeliverable } from '@yaks/mail'
import {
  type Listed,
  ModelError,
  type Native,
  type Price,
  type Spending,
} from '@yaks/model'
import type { Space } from '@yaks/platform/directory-types'
import { counted } from './counted-spend.ts'
import { type Ledger, reserved, type SpendWrite } from './model-spend.ts'
import { refusedSpend } from './standing.ts'

/**
 * A letter counted against `space`: the month's allowance read before it
 * goes, the count written after it went.
 *
 * It wraps the transport rather than sitting in the effect, so the two rules
 * ride the one seam @yaks/mail already has: over the allowance the letter is
 * `Undeliverable`, which the sending effect comes to rest on as
 * `bounced{reason}` naming the ceiling, with nothing failed; and a transport
 * that refused for its own reasons never reaches the count.
 */
export let charging = (
  host: Host,
  write: SpendWrite,
  space: Space,
  sender: Sender,
  firstMail: () => Promise<unknown>,
): Sender => ({
  send: async (m) => {
    let no = refusedSpend(space, 'emails', host)
    if (no) throw new Undeliverable(no)
    let receipt = await sender.send(m)
    await counted(write, space)
    // A Plus plan space's first letter sets its subdomain up for mail.
    if (!m.connection) await firstMail()
    return receipt
  },
})

// ---- the models (D-40545) ---------------------------------------------------
//
// A model call is counted where it happens, like a letter and for the same
// reason: nothing in the analytics knows which space asked. The budget is
// read before the call and the call weighed after it, by its model's price in
// the catalogue (@yaks/serving/store-models). Each call reserves its bounded maximum first.

/**
 * The door an app reaches its models' own API through: the own door of the
 * first provider config.ts `answering` names whose door answers the model
 * asked for (@yaks/serving/app-providers `native`), OpenAI's for the chat models apps
 * already name and Workers AI's binding for the rest: `./api/ai/run`,
 * documents and embeddings are lent it. A call that could not be counted, with
 * no namespace to count it in or no space to count it against, is refused
 * before anything is spent, since nothing reaches a provider unmetered.
 *
 * Each call holds what its provider quotes against the space's budget
 * (model-spend.ts) and settles at its cost. Over the budget it throws a
 * `ModelError` coded `limit` carrying the ceiling's sentence, which a
 * transcript comes to rest on (@yaks/session `LIMIT`) and the direct door
 * answers 429 with. What the provider says is the platform's to hear (the
 * account's own credit spent, a model it prices nothing for) is reported.
 * A `visitor`'s calls, named by who they are, are held to their share of
 * the budget and to the calls one visitor may ask for in a day as well.
 * Calls that cost a sliver of a cent, such as {@link embeddings}', `hold` on
 * the space's tab (model-spend.ts `tabbed`) instead.
 */
export let metered = (
  account: () => Promise<{ space: Space; ledger: Ledger } | undefined>,
  native: (
    spending: Spending,
    model: string,
  ) => Promise<(Native & { provider: string }) | undefined>,
  now: () => Date | undefined,
  report: (e: unknown, model: string, space: Space) => void,
  rows?: {
    price(name: string): Promise<Price | undefined>
    answered(provider: string, name: string, info: Listed): Promise<void>
  },
  visitor?: string,
  hold: typeof reserved = reserved,
): Native => ({
  run: async (model, input, options) => {
    let paying = await account()
    let provider = ''
    let door = paying
      ? await native({
        hold: (quote) =>
          hold(paying.ledger, paying.space, quote, undefined, {
            visitor,
            source: provider,
            now: now(),
          }),
        answered: (name, info) =>
          rows?.answered(provider, name, info) ?? Promise.resolve(),
        report: (e, model) => report(e, model, paying.space),
      }, model)
      : undefined
    if (!door) {
      throw new ModelError(
        'unbound',
        'No model can be asked here: nothing binds this store to a provider ' +
          'and to the space that pays for it',
        false,
      )
    }
    provider = door.provider
    return await door.run(model, input, options)
  },
})
