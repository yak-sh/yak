import type { Destination } from '@yaks/ux/jump'
import { SHOWN } from './update-rows.ts'
import { type Placed, updateResultAt } from './updates-view.ts'

/** Only the cards a person's Updates search draws have links. Keep the
 * matched text of messages and attached documents on the card. */
export let updateResults = (q: string, updates: Placed[]): Destination[] =>
  q
    ? updates.slice(0, SHOWN).map((u) => ({
      title: (u.doc?.title || u.subject || u.words).replace(/\s+/g, ' ')
        .slice(0, 120),
      href: updateResultAt(q, u),
      group: `Update · ${u.space.title || u.space.slug}`,
    }))
    : []
