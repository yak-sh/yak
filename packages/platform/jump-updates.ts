import { snippet } from '@yaks/graph/hit'
import { named, split } from '@yaks/fts/term'
import type { Destination } from '@yaks/ux/jump'
import { SHOWN } from '@yaks/dashboard/update-rows'
import type { Placed } from '@yaks/dashboard/updates-view'
import type { Update } from './update-rows.ts'
import { updateResultAt } from './update-cards.ts'

/** Only the cards a person's Updates search draws have links. */
export let updateResults = (
  q: string,
  updates: Placed<Update>[],
): Destination[] => {
  if (!q) return []
  let terms = split(q)
  let substring = !terms.some((word) => word.startsWith('"'))
  let words = substring ? terms.map(named) : terms
  return updates.slice(0, SHOWN).map((u) => {
    let heading = u.doc?.title || u.subject || u.words
    let title = heading.replace(/\s+/g, ' ').slice(0, 120)
    let excerpts = [u.doc?.body, u.words, u.subject].flatMap((text) =>
      text && (text != heading || text.length > 120)
        ? [snippet(text, words, { before: 10, substring })]
        : []
    )
    return {
      title,
      fullText: true,
      rank: u.rank,
      subtitle: excerpts.find((s) => s.includes('\x01')) ??
        (u.space.title || u.space.slug),
      href: updateResultAt(q, u),
      group: u.message ? 'Message' : 'Update',
    }
  })
}
