// A person's Updates as pages: one space's, and every space's together, over
// what their host reads (`UpdatesHost`).
import type { Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import type { Beside } from './talk-side.ts'
import type { Directory } from '@yaks/platform/directory-client'
import { talkPath } from '@yaks/platform/routes'
import type { Bundle } from '@yaks/graph'
import { type Clock as Time, within } from '@yaks/fp'
import { type Clock, clock } from '@yaks/workerd/timing'
import { caught } from '@yaks/workerd/defects'
import { createElement as h } from 'react'
import { FRIENDS, friendsOf } from '@yaks/dashboard/account-rows'
import { run } from '@yaks/dashboard/page-presentation'
import {
  DAY_WAIT,
  dayLine,
  daySlot,
  friendsLine,
  type Said,
} from '@yaks/dashboard/updates-day'
import { dayOf } from '@yaks/dashboard/visit-counts'
import type { UpdateFilter } from '@yaks/dashboard/update-rows'
import { type Apps, updatesAt } from '@yaks/dashboard/updates-view'
import {
  ALL,
  archiveRead,
  type Desk,
  type Seat as SeatOf,
  updatesAcross,
  updatesDrawn,
  updatesOf,
} from '@yaks/dashboard/updates-across'
import {
  allUpdatesCards,
  allUpdatesPage as allUpdatesColumn,
  archiveUnavailable,
  updatesPage as updatesColumn,
} from '@yaks/dashboard/updates-page'
import { type ChatEnv, type ChatHost, openingParts } from './chat-page.ts'
import {
  allAt,
  besides,
  html,
  iconCount,
  ownSpace,
  talkPage,
  updatesFor,
} from './talk-page.ts'

type Seat = SeatOf<Who>

/** The settings of a deployment these pages read. */
export type PageEnv = ChatEnv & { CLOCK?: Time }

/** The rows the directory answers `person` for a line of their page graph. */
export type PersonRows<E> = (
  env: E,
  dir: Directory,
  person: string,
  line: string,
) => Promise<Bundle[]>

/** What the host reads for a person's Updates. */
export type UpdatesHost<E> = {
  desk: (env: E, held?: Directory) => Desk<Who>
  lists: ChatHost<E>['lists']
  rows: PersonRows<E>
  /** the last day's visits to the space's `apps`, as its page graph's rows */
  visits: (env: E, space: string, apps: string[]) => Promise<Bundle[]>
}

/** One space's Updates, and every space's together. */
export type UpdatesPages<E> = {
  updatesPage: (
    env: E,
    space: Space,
    who: Who,
    side?: Beside | Promise<Beside>,
    filter?: UpdateFilter,
    opened?: boolean,
    c?: Clock,
    dir?: Directory,
  ) => Promise<Response>
  allUpdatesPage: (
    env: E,
    home: Seat,
    seats: Seat[],
    side: Beside | Promise<Beside>,
    apps: Promise<Map<string, Apps>>,
    opened?: boolean,
    c?: Clock,
    dir?: Directory,
    filter?: UpdateFilter,
  ) => Promise<Response>
}

/** A person's Updates over what `host` reads. */
export let updatesPages = <E extends PageEnv>(
  host: UpdatesHost<E>,
): UpdatesPages<E> => {
  /** Updates from the Operator (@yaks/dashboard/updates-page), beside the chat app's side.
   * Opening the inbox reads it. Looking through history leaves it unread. */
  let updatesPage = async (
    env: E,
    space: Space,
    who: Who,
    side: Beside | Promise<Beside> = {},
    filter: UpdateFilter = {},
    opened = true,
    c: Clock = clock(),
    dir?: Directory,
  ) => {
    // Opening the visible Updates reads them. The other view and the day's
    // cards fetch through their usual browser doors when shown.
    let base = talkPath('updates', space.slug)
    let here = updatesAt(base, filter)
    // History reads only what it draws: the inbox, the directory's offers and
    // the day's lines are the visible Updates', never drawn here.
    if (filter.q || filter.archived || filter.snoozed) {
      let [found, beside] = await Promise.all([
        updatesAcross(host.desk(env, dir), [{ space, who }], { filter }),
        filter.archived
          ? archiveRead(
            env.CLOCK,
            Promise.resolve(side),
            'Archived updates sidebar',
            space.slug,
          )
          : side,
      ])
      if (!filter.archived && found.missed.length) throw found.missed[0].error
      return c.measure('render', () =>
        talkPage(env, space, who, beside ?? {}, {
          title: 'Updates',
          status: 200,
          listed: null,
          current: ['updates'],
          here,
          snapshot: true,
          skip: ['#content', 'Skip to content'],
          ...updatesColumn(updatesFor(env, space, who), {
            base,
            filter,
            updates: found.updates,
            missed: !!found.missed.length,
            apps: () => beside?.apps ?? [],
          }),
        }))
    }
    // The rows of their lists that wait on them stand above their Updates, so
    // the page waits for them: drawn after, they would push every Update down.
    let [news, beside, day, listed] = await Promise.all([
      updatesOf(host.desk(env, dir), space, who, opened),
      side,
      opened
        ? Promise.resolve(side).then((b) => dayIn(env, space, who, b, dir))
        : undefined,
      host.lists(env, who.person, space.eid).then((l) => l.read()),
    ])
    let chat = openingParts(env, space, who, 'new', beside)
    return c.measure('render', () =>
      talkPage(env, space, who, beside, {
        title: 'Updates',
        status: 200,
        listed,
        current: ['updates'],
        here,
        skip: ['#content', 'Skip to content'],
        ...updatesColumn(updatesFor(env, space, who), {
          base,
          updates: news.updates,
          apps: () => beside.apps ?? [],
          carried: updatesDrawn(
            who.person ?? '',
            news,
            () => beside.apps ?? [],
          ),
          day: daySlot({
            person: who.person ?? '',
            space: space.eid,
            friends: ownSpace(space, who, beside),
          }, day),
          lists: besides(space, who, listed, 'waits', here),
        }),
      }, [chat]))
  }

  // The day's lines of a space's Updates (@yaks/dashboard/updates-day), read
  // from the rows the page graph answers them from (`UpdatesHost.rows`), so
  // the page draws them and the browser's read says them the same: the last
  // day's visits to the apps beside it and, in the person's own space, their
  // friends on yaks.app now. A line not read within `DAY_WAIT` is left for the
  // browser.
  let dayIn = async (
    env: E,
    space: Space,
    who: Who,
    beside: Beside,
    dir?: Directory,
  ): Promise<Said> => {
    let apps = beside.apps ?? []
    let mates = ownSpace(space, who, beside) && who.person && dir
      ? host.rows(env, dir, who.person, FRIENDS)
      : undefined
    try {
      let [visits, friends] = await Promise.all([
        within(host.visits(env, space.eid, apps.map((a) => a.eid)), DAY_WAIT),
        mates && within(mates, DAY_WAIT),
      ])
      return {
        visits: visits ? dayLine(apps, dayOf(visits, space.eid)) : undefined,
        friends: friends ? friendsLine(friendsOf(friends)) : undefined,
      }
    } catch (e) {
      caught(e, { request: 'updates day', space: space.eid })
      return {}
    }
  }

  /** The person's Updates from every space's Operator together
   * (@yaks/dashboard/updates-page `allUpdatesCards`), sent in the same response as the opening
   * frame beside the side of `home`, the space they came from. Opening them reads
   * them in every space, where
   * `opened` says the person did. `apps` are each space's the person may
   * open, by slug. */
  let allUpdatesPage = async (
    env: E,
    home: Seat,
    seats: Seat[],
    side: Beside | Promise<Beside>,
    apps: Promise<Map<string, Apps>>,
    opened = true,
    c: Clock = clock(),
    dir?: Directory,
    filter: UpdateFilter = {},
  ) => {
    let { space, who } = home
    let base = allAt(space)
    let here = updatesAt(base, filter)
    let history = filter.q || filter.archived || filter.snoozed
      ? { here, filter }
      : undefined
    let cards = Promise.all([
      updatesAcross(host.desk(env, dir), seats, { seen: opened, filter }),
      filter.archived
        ? archiveRead(env.CLOCK, apps, 'Archived updates app links', space.slug)
        : apps,
    ]).then(([news, shelves]) => {
      if (!filter.archived) {
        for (let { space, error } of news.missed) {
          caught(error, { request: 'all updates', space: space.slug })
        }
      }
      // History draws no inbox, so it adds nothing to the installed page's
      // icon, as one space's history does (`updatesPage`).
      let waiting = history
        ? 0
        : news.updates.filter((u) => u.needs && u.space.eid == space.eid).length
      let shelf = (s: { slug: string }) => shelves?.get(s.slug) ?? []
      return html([
        allUpdatesCards(updatesFor(env, space, who), {
          spaces: news.read.map((r) => r.space),
          updates: news.updates,
          apps: shelf,
          missed: news.missed.map((m) => m.space),
          back: ALL,
          filtered: history,
          carried: history
            ? undefined
            : updatesDrawn(who.person ?? '', news, shelf),
        }),
        waiting ? run(iconCount(String(waiting))) : null,
      ])
    }).catch((error) => {
      caught(error, {
        request: filter.archived
          ? 'Archived updates cards'
          : 'all updates cards',
        space: space.slug,
      })
      return filter.archived ? html(archiveUnavailable()) : html(h(
        'p',
        { className: 'Note', role: 'status', 'data-updates-unavailable': '' },
        'Updates could not be loaded. Reload Updates to try again.',
      ))
    })
    let beside = filter.archived
      ? await archiveRead(
        env.CLOCK,
        Promise.resolve(side),
        'Archived updates sidebar',
        space.slug,
      ) ?? {}
      : await side
    let chat = openingParts(env, space, who, 'new', beside)
    let slot = h('template', { 'data-update-cards': '' })
    return c.measure('render', () =>
      talkPage(
        env,
        space,
        who,
        beside,
        {
          title: 'All updates',
          status: 200,
          listed: null,
          current: ['all'],
          here,
          snapshot: !!history,
          skip: ['#content', 'Skip to content'],
          ...allUpdatesColumn(updatesFor(env, space, who), {
            base,
            back: ALL,
            filter,
            slot,
          }),
        },
        [chat],
        { marker: html(slot), contents: cards },
      ))
  }

  return { updatesPage, allUpdatesPage }
}
