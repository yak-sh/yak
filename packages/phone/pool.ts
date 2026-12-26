// The platform's shared pool of numbers: an app in a paid space that has no
// number of its own texts from one of them, with no setup, and its space can
// still buy a number of its own (./number-tools.ts). A pool number is a
// `phone_line{…, pool}` the platform's own space holds and no row wears.
//
// Many apps text from the same few numbers, so a reply must find its app.
// Each pool number texts one person for one app: the first app to text
// someone from a number keeps that number for them (`pool_pair{number, to,
// app}`), and another app texting the same person takes the next number. A
// text that person sends to the number then reaches that app (`pairedApp`).
// So the pool needs as many numbers as the most apps that text any one
// person; past that, a text is bounced with the reason (`FULL`).
import { type Arrival, Blocked } from './text.ts'

/** Which app a pool number texts one person for. */
export type Pair = { number: string; app: string }

/** What a host lends the pool: its lines, which app each texts a person for,
 * and a way to keep one more pair. */
export type Pooling<L extends { number: string }> = {
  pool: () => Promise<L[]>
  pairs: (to: string) => Promise<Pair[]>
  pair: (claim: Pair & { to: string }) => Promise<unknown>
}

/** Why a text did not go when the pool has no numbers. */
export let EMPTY: string =
  'yaks.app has no shared numbers to text from yet. Give this app a number of its own with number_buy and number_assign.'

/** Why a text did not go when every pool number already texts the person
 * for another app. */
export let FULL: string =
  "Every one of yaks.app's shared numbers already texts this person for another app. Give this app a number of its own with number_buy and number_assign."

/**
 * The pool number `app` texts a person from, given the pool's numbers in
 * order and which app each already texts them for: the one that is already
 * the app's, else the first that texts them for no app; null when every one
 * texts them for another app.
 *
 * ```ts
 * import { pick } from '@yaks/phone/pool'
 * import { equal } from '@yaks/testing'
 *
 * let pool = ['+18005550001', '+18005550002']
 * equal(pick(pool, [], 'a'), '+18005550001')
 * equal(pick(pool, [{ number: '+18005550001', app: 'a' }], 'b'), '+18005550002')
 * equal(pick(pool, [{ number: '+18005550002', app: 'b' }], 'b'), '+18005550002')
 * equal(
 *   pick(pool, [
 *     { number: '+18005550001', app: 'a' },
 *     { number: '+18005550002', app: 'b' },
 *   ], 'c'),
 *   null,
 * )
 * ```
 */
export let pick = (
  pool: string[],
  pairs: Pair[],
  app: string,
): string | null => {
  let mine = pairs.find((p) => p.app == app && pool.includes(p.number))
  if (mine) return mine.number
  let taken = new Set(pairs.map((p) => p.number))
  return pool.find((n) => !taken.has(n)) ?? null
}

/**
 * The pool line `app` texts the person at `to` from, paired with them so
 * what they text back reaches the app. Two apps choosing for one person at
 * once both write the same pair (its eid is the number and the person); the
 * one written last stands, and the other chooses again.
 */
export let pooled = async <L extends { number: string }>(
  host: Pooling<L>,
  app: string,
  to: string,
): Promise<L> => {
  let pool = await host.pool()
  if (!pool.length) throw new Blocked(EMPTY)
  let numbers = pool.map((l) => l.number)
  let pairs = await host.pairs(to)
  for (let _ of pool) {
    let number = pick(numbers, pairs, app)
    if (!number) break
    let line = pool.find((l) => l.number == number)!
    if (pairs.some((p) => p.number == number && p.app == app)) return line
    await host.pair({ number, to, app })
    pairs = await host.pairs(to)
    if (pairs.some((p) => p.number == number && p.app == app)) return line
  }
  throw new Blocked(FULL)
}

/** The app a pool number texts the sender of `arrival` for. None for someone
 * no app texted from it, whose text has nowhere to go and is not read. */
export let pairedApp = async (
  host: Pick<Pooling<{ number: string }>, 'pairs'>,
  arrival: Pick<Arrival, 'from' | 'to'>,
): Promise<string | undefined> =>
  (await host.pairs(arrival.from)).find((p) => p.number == arrival.to)?.app
