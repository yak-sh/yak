import { snippet } from '@yaks/graph/hit'
import type { Destination } from '@yaks/ux/jump'
import { SHOWN } from './update-rows.ts'
import { type Placed, updateResultAt } from './updates-view.ts'

/** Only the cards a person's Updates search draws have links. Their
 * subjects, messages and attached documents match by substring. */
export let updateResults = (q: string, updates: Placed[]): Destination[] => {
  if (!q) return []
  let words = q.split(/\s+/)
  return updates.slice(0, SHOWN).map((u) => {
    let heading = u.doc?.title || u.subject || u.words
    let title = heading.replace(/\s+/g, ' ').slice(0, 120)
    let excerpts = [u.doc?.body, u.words, u.subject].flatMap((text) =>
      text && (text != heading || text.length > 120)
        ? [snippet(text, words, { before: 10, substring: true })]
        : []
    )
    return {
      title,
      subtitle: excerpts.find((s) => s.includes('\x01')) ?? excerpts[0],
      href: updateResultAt(q, u),
      group: `${u.message ? 'Message' : 'Update'} · ${
        u.space.title || u.space.slug
      }`,
    }
  })
}
