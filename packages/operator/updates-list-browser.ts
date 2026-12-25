/**
 * yaks.app's Updates cards kept current (@yaks/dashboard/updates-list-browser)
 * from the tab's page graph (@yaks/dashboard/page-graph): the Operator's cards and the
 * directory's offers, each with its space's apps. A view standing hidden
 * beside another view of an Operator page (./talk-views.ts) draws only its
 * first screen of cards until shown.
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { keepUpdates } from '@yaks/dashboard/updates-list-browser'
import { updateWords } from '@yaks/dashboard/vocab'
import { offerWords, updateOffers } from '@yaks/dashboard/offer-rows'
import { appsOf, sideApps, sideWords } from '@yaks/dashboard/side-rows'
import { cards } from '@yaks/dashboard/update-cards'
import { drawn, pageGraph } from '@yaks/dashboard/page-graph'
import { VIEW as TALK_VIEW, VIEWED } from '@yaks/platform/names'
// The day's lines beside the cards, where Updates show in place.
import '@yaks/dashboard/updates-day-browser'
// The person's lists, above the cards and beside the conversation.
import './operator-lists-browser.ts'

if (inPage()) {
  keepUpdates(document, (root, { person }) => {
    let talk = root.closest<HTMLElement>(`[${TALK_VIEW}]`)
    return {
      graph: pageGraph([updateWords, offerWords, sideWords], person),
      cards,
      also: { updateOffer: updateOffers },
      // Only app titles and addresses are used by the cards.
      apps: {
        line: sideApps,
        of: (rows, space) =>
          appsOf(rows, space).map(({ eid, slug, title }) => ({
            eid,
            slug,
            title,
          })),
      },
      drawn: drawn(person, root)?.rows,
      hidden: talk
        ? { now: () => !!talk.hidden, on: talk, shown: VIEWED }
        : undefined,
    }
  })
}
