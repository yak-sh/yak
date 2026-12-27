// How a reputation and a gallery standing are drawn, apart from the gallery's
// own pages so a page that only serves a space never compiles them (T-148886).
import { createElement as h, type ReactNode } from 'react'
import { type Reputation, reputed } from './gallery-reputation.ts'
import type { Standing } from './gallery-review.ts'

/** What yaks.app says of something shared, as a card or a page shows it:
 * any phrases of the caller's own, then each of {@link reputed}. */
export let reputationOf = (
  r: Reputation,
  first: string[] = [],
): ReactNode =>
  h(
    'ul',
    { className: 'Reputation', 'aria-label': 'What yaks.app says of it' },
    [...first, ...reputed(r)].map((said, i) =>
      h(
        'li',
        {
          className: i == first.length && r.featured
            ? 'Reputation_Item Reputation_Item-featured'
            : 'Reputation_Item',
        },
        said,
      )
    ),
  )

// The word the space page's pill wears, which is the same three states said
// short enough to sit beside an app's name.
export let pilled = (at: Standing): string =>
  at == 'listed'
    ? 'in the gallery'
    : at == 'asked'
    ? 'waiting for the gallery'
    : ''
