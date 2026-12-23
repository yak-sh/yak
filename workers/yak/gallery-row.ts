// Where an app stands in the gallery, read off its row: what a space's page
// shows of the gallery, apart from gallery.ts so a page that only serves a
// space never compiles the gallery's pages and letters (T-148886). Where its
// own page is, is @yaks/platform/routes `pageAt`.
import type { Shared } from './directory.ts'
import { type Reputation, reputed } from '@yaks/platform/gallery-reputation'
export {
  type Reputation,
  reputation,
  reputed,
} from '@yaks/platform/gallery-reputation'
import { createElement as h } from 'react'

/** What yaks.app says of something shared, as a card or a page shows it:
 * any phrases of the caller's own, then each of {@link reputed}. */
export let reputationOf = (r: Reputation, first: string[] = []) =>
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

export type Standing = 'listed' | 'asked' | 'no'

export let standing = (shared: Pick<Shared, 'gallery'>): Standing =>
  shared.gallery?.listedAt ? 'listed' : shared.gallery?.askedAt ? 'asked' : 'no'

// The word the space page's pill wears, which is the same three states said
// short enough to sit beside an app's name.
export let pilled = (at: Standing) =>
  at == 'listed'
    ? 'in the gallery'
    : at == 'asked'
    ? 'waiting for the gallery'
    : ''
