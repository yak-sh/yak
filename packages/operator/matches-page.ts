// A space's Matches as a page, over its Operator's store.
import type { Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import type { Beside } from './talk-side.ts'
import type { Bundle } from '@yaks/graph'
import type { Host } from '@yaks/platform/host'
import { createElement as h } from 'react'
import { drawnRows } from '@yaks/dashboard/page-graph'
import {
  matchesOf,
  matchesPage as matchesLine,
  matchesRow,
} from './operator-matches.ts'
import {
  matchesAt,
  matchesSearch,
  type MatchesView,
  matchesView,
} from './operator-matches-view.ts'
import { talkPage } from './talk-page.ts'

/** What the host reads for Matches: a query of the space's Operator store. */
export type MatchesHost<E> = {
  query: (env: E, space: Space, who: Who, q: string) => Promise<unknown>
}

/** A space's Matches, beside the chat app's side. */
export type MatchesPage<E> = (
  req: Request,
  env: E,
  space: Space,
  who: Who,
  beside?: Beside,
) => Promise<Response>

/** A space's Matches (@yaks/operator/operator-matches-view), beside the
 * chat app's side: the rounds to pick in, or with `?round=` one round's next
 * pair. The view is drawn from the row the Operator's store answers, which
 * the page carries for the browser to draw again as it moves. */
export let matchesPages = <E extends Host>(
  host: MatchesHost<E>,
): MatchesPage<E> =>
async (
  req: Request,
  env: E,
  space: Space,
  who: Who,
  beside: Beside = {},
) => {
  let round = new URL(req.url).searchParams.get('round') ?? ''
  let read = matchesOf(
    await host.query(
      env,
      space,
      who,
      matchesLine(space.eid, round),
    ) as Bundle[],
  ) ?? { rounds: [] }
  let person = who.person ?? ''
  let view: MatchesView = {
    person,
    space: { eid: space.eid, slug: space.slug, operator: space.operator },
    round,
  }
  return talkPage(env, space, who, beside, {
    title: 'Pick between drafts',
    status: 200,
    // The shared side watches Updates counts, and loads its lists after paint.
    listed: null,
    current: ['updates'],
    here: matchesAt(space, round),
    search: matchesSearch(),
    skip: ['#content', 'Skip to content'],
    main: h(
      'div',
      { className: 'Talk_Column Updates' },
      h(
        'div',
        {
          id: 'matches',
          'data-view': 'matches',
          'data-matches-view': JSON.stringify(view),
        },
        matchesView(view, read),
        h('script', {
          type: 'application/json',
          'data-page-graph': '',
          dangerouslySetInnerHTML: {
            __html: drawnRows(person, [matchesRow(space.eid, round, read)]),
          },
        }),
      ),
    ),
  })
}
