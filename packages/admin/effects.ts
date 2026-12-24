// The `@yaks/admin/effects` facet: `support_notice` sends the owner a person's
// words as their feedback letter arrives, so he holds each support
// conversation from its first message and not only from the first answer
// (./support-copy.ts).
import type { Handlers } from '@yaks/effects'
import type { Comp } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { footerThread } from '@yaks/mail/work'
import { ADMIN } from '@yaks/platform/bots'
import { account } from './account.ts'
import { supportNow } from './api.ts'
import type { Options } from './service.ts'
import { copying } from './support-copy.ts'
import { INBOX, SENDER } from './support-scope.ts'

export let effects = (
  host: Pick<Host, 'vault' | 'config' | 'graph'>,
  options: Options = {},
): Handlers => ({
  support_notice: async (event, tx, write) => {
    let [letter] = await tx.get([event.entity.eid], ['mail', 'doc'])
    let mail = letter?.mail as Comp | undefined
    if (mail?.from != SENDER || mail.to != INBOX || !mail.verified) return
    let body = String((letter.doc as Comp | undefined)?.body ?? '')
    let thread = footerThread(body)
    if (!thread) return
    let at = await account(host)(ADMIN)
    let rows = await copying(options, tx, await supportNow(at.bearer, thread))
    if (rows.length) await write(rows)
  },
})
