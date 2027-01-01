// What a space's phone line costs it: its monthly price and its calls.
import { type Bundle, token } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { PLATFORM_SPACE } from '@yaks/platform/names'
import { line as q } from '@yaks/query'
import { monthOf } from './meter.ts'
import type { Mark } from '@yaks/phone/number-host'
import type { Ledger } from './model-spend.ts'

/** Spend `dollars` on the space holding a line, and in the same write move
 * the line's `mark` from `before` to `through`, so a charge asked for twice is
 * made once; whether it was made now. The platform covers a carrier charge once
 * the paying space is erased. */
export let spendLine = async (
  ledger: Pick<Ledger, 'query' | 'write'>,
  line: { eid: string; space: string; number: string },
  now: Date,
  dollars: number,
  { mark, before, through, calls }: Mark,
): Promise<boolean> => {
  let stillHeld: Bundle = {
    entity: { eid: line.eid },
    $was: {
      tombstone: { '': null },
      phone_line: {
        number: token(line.number),
        returned: null,
        [mark]: token(before ?? null),
        ...calls ? { call_marks: token(calls.before ?? null) } : {},
      },
    },
    phone_line: {
      [mark]: through,
      ...calls ? { call_marks: calls.through } : {},
    },
  }
  while (true) {
    let [payer] = await ledger.query(q`.entity.eid=${line.space}&.space`, {
      live: true,
    })
    payer ??= (await ledger.query(q`.space.store=${PLATFORM_SPACE}`, {
      live: true,
    }))[0]
    if (!payer) throw new Error('The platform space is missing')
    try {
      await ledger.write({
        entities: [{
          entity: payer.entity,
          $was: {
            tombstone: { '': null },
            space: { slug: token((payer.space as { slug: string }).slug) },
          },
          spend: { month: monthOf(now), texts: dollars },
        }, stillHeld],
      })
      return true
    } catch (error) {
      if (!(error instanceof Stale)) throw error
      if (error.eid == line.eid) return false
    }
  }
}
