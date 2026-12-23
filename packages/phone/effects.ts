// The texter is lent at the effect boundary, selected by sender.via: by the
// host, or by a provider plugin beside this one (./plugin.ts).
import type { Handlers } from '@yaks/effects'
import type { Host } from '@yaks/host'
import type { Comp } from '@yaks/graph'
import type { Options } from './options.ts'
import { waitForSender } from '@yaks/mail/delivery'
import { owed, sending, unsure } from './send.ts'
import { copying } from './copy.ts'
import { type Stash, stash } from './stash.ts'

export let effects = (
  host?: Pick<Host, 'texters' | 'report'> | null,
  options: Options = {},
): Handlers => {
  let kept: Stash | undefined
  return {
    ...copying(options),
    text_post: async (event, tx, write, attempt) => {
      let [row] = await tx.get([event.entity.eid], [
        'text',
        'deliver',
        'delivered',
        'bounced',
      ])
      if (!owed(row) && !unsure(row)) return
      let text = row?.text as Comp | undefined
      let via = text?.reply_to && typeof text.via == 'string'
        ? text.via
        : options.sender?.via
      let texter = via == 'stash'
        ? kept ??= stash()
        : via
        ? host?.texters?.[via]
        : undefined
      let reason = !via
        ? 'waiting for a configured sender'
        : !texter
        ? `waiting for a texter: nothing lends ${via}`
        : texter.waiting?.()
      if (!reason) {
        return sending({
          sender: texter!,
          ...(host?.report ? { report: host.report } : {}),
        })(event, tx, write, attempt)
      }
      if (unsure(row)) {
        if (attempt?.defer) return attempt.defer(60_000, reason)
        throw new Error(reason)
      }
      return await waitForSender(write, row, reason, attempt)
    },
  }
}
