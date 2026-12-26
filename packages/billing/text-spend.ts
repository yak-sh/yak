// What a text costs the space it is sent or heard for: the space's one budget
// (D-131886, M-42105), the dollars its models and voice spend. A text that
// leaves through a phone the platform pays for (@yaks/phone/plugin) is held on the
// budget before it goes, refused there when the budget cannot pay, and
// charged once it went; one that arrives is counted (at
// `costOf`), never refused, since a text turned away at
// the door is somebody's words lost. A text through a
// number a person connected of their own is theirs to pay
// and is counted nowhere here.
import type { Texter } from '@yaks/host/senders'
import { usage } from '@yaks/phone/resale'
import { ModelError } from '@yaks/model'
import { CallError } from '@yaks/tools/errors'
import { segments } from '@yaks/phone'
import type { Space } from '@yaks/platform/directory-types'
import { charge, type Ledger, onHold } from './model-spend.ts'
import { refuse } from '@yaks/tools/arguments'

/** Dollars a segment of a text costs a space: Telnyx's US rate, $0.004 a
 * segment each way, with the carriers' pass-through fees (up to about
 * $0.004) on top, and our share (@yaks/phone/resale `usage`). */
export let PER_SEGMENT: number = usage(0.008)

/** The dollars `text` costs, sent or received. */
export let costOf = (text: string): number => segments(text) * PER_SEGMENT

/**
 * The dollars sending `text` costs: its segments, to each number it reaches,
 * since a group text is carried to everyone in it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { PER_SEGMENT, sentCost } from '@yaks/billing/text-spend'
 * equal(sentCost({ text: 'Hi' }), PER_SEGMENT)
 * equal(sentCost({ text: 'Hi', group: ['+12695550199'] }), 2 * PER_SEGMENT)
 * ```
 */
export let sentCost = (text: { text: string; group?: string[] }): number =>
  costOf(text.text) * (1 + (text.group?.length ?? 0))

/** Whether `error` is a text refused for the space's budget (`charged`). */
export let unpaid = (error: unknown): boolean =>
  error instanceof CallError && error.code == 'limit'

/**
 * `texter`, its texts paid from `space`'s budget: each held before it goes,
 * refused in the directory's own transaction when the budget cannot pay it
 * (model-spend.ts `onHold`), which rejects as a `limit` refusal in words for
 * the person, and charged once it went, for the words that went where the
 * texter cut them (`TextReceipt.sent`). A send its provider did not answer
 * (@yaks/host/senders `Unsure`) is charged nothing then, and is charged when
 * `went` finds it sent, never refused: it already went. Its dollars are kept
 * under `person`, the one whose work the texts are, if one is.
 */
export let charged = (
  ledger: Ledger,
  space: Space,
  texter: Texter,
  person?: string,
): Texter => ({
  ...texter,
  send: (text) => {
    let cost = sentCost(text)
    return onHold(ledger, space, cost, 'texts', async (spent) => {
      let receipt = await texter.send(text)
      let { sent } = receipt
      spent(sent == null ? cost : sentCost({ ...text, text: sent }))
      return receipt
    }, { person }).catch((e) => {
      throw e instanceof ModelError && e.code == 'limit'
        ? refuse('limit', e.message)
        : e
    })
  },
  ...texter.went
    ? {
      went: async (text, since) => {
        let receipt = await texter.went!(text, since)
        if (receipt) {
          await charge(ledger, space, sentCost(text), 'texts', { person })
        }
        return receipt
      },
    }
    : {},
})
