// A space's Dashboard as a page, over what its host reads (`DashboardHost`).
import type { Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import type { Beside } from './talk-side.ts'
import type { Directory } from '@yaks/platform/directory-client'
import type { Bundle } from '@yaks/graph'
import { within } from '@yaks/fp'
import { type Clock, clock } from '@yaks/workerd/timing'
import { reached } from '@yaks/workerd/hops'
import { caught } from '@yaks/workerd/defects'
import { createElement as h } from 'react'
import {
  agentWork,
  operatorFixes,
  suggestions,
} from '@yaks/dashboard/dashboard'
import {
  dashboardActivity,
  dashboardOf,
  dashboardOpening,
  dashboardSuggestions,
} from '@yaks/dashboard/dashboard-view'
import { offerRows } from '@yaks/dashboard/offer-rows'
import { updateRows } from '@yaks/dashboard/update-rows'
import { type Desk, updatesOf } from '@yaks/dashboard/updates-across'
import { drawnRows } from '@yaks/dashboard/page-graph'
import { run } from '@yaks/dashboard/page-presentation'
import { openingParts } from './chat-page.ts'
import {
  dashboardAt,
  dashboardOn,
  html,
  iconCount,
  talkPage,
} from './talk-page.ts'
import type { PageEnv, PersonRows } from './updates-pages.ts'

/** What the host reads for a Dashboard. */
export type DashboardHost<E> = {
  desk: (env: E, held?: Directory) => Desk<Who>
  rows: PersonRows<E>
  /** a query of the space's Operator store as `who` */
  query: (env: E, space: Space, who: Who, q: string) => Promise<unknown>
}

/** A space's Dashboard, beside the chat app's side. */
export type DashboardPage<E> = (
  env: E,
  space: Space,
  who: Who,
  dir: Directory,
  apps: Bundle[],
  side?: Beside | Promise<Beside>,
  c?: Clock,
  stream?: boolean,
) => Promise<Response>

/** How long a Dashboard's document waits on its Operator's part, its fixes
 * and Updates, before it is sent without them. */
export let ACTIVITY_WAIT: number = 500

/** A space's Dashboard (@yaks/dashboard/dashboard-view), at its own address,
 * beside the chat app's side: its apps to open, what it could use next, what
 * its agents did and its Updates, drawn from the rows the page carries for
 * the browser to draw again as they move. A part that could not be read is
 * drawn empty, reported, and filled as its watch answers. */
export let dashboardPages = <E extends PageEnv>(
  host: DashboardHost<E>,
): DashboardPage<E> =>
async (
  env: E,
  space: Space,
  who: Who,
  dir: Directory,
  apps: Bundle[],
  side: Beside | Promise<Beside> = {},
  c: Clock = clock(),
  stream = true,
) => {
  let person = who.person ?? ''
  // Each part read, or none where it failed, its answer marked on the
  // request's timing (`at_dashboard_<part>`, timing.ts) to say which one the
  // page stood on.
  let spared = <T>(part: string, read: Promise<T>, none: T) =>
    read.then(
      (out) => reached(`dashboard_${part}`, out),
      (error) => {
        caught(error, { request: `dashboard ${part}`, space: space.slug })
        return none
      },
    )
  let recent: Bundle[] = []
  let activity = stream
    ? Promise.all([
      spared('work', host.rows(env, dir, person, agentWork(space.eid)), [])
        .then((rows) => recent = rows),
      spared(
        'fixes',
        host.query(env, space, who, operatorFixes(space.eid)) as Promise<
          Bundle[]
        >,
        [],
      ),
      spared(
        'updates',
        updatesOf(host.desk(env, dir), space, who, false),
        null,
      ),
    ])
    : null
  reached('dashboard_apps', apps)
  let beside = reached('dashboard_side', await side)
  let view = dashboardAt(env, space, who)
  let chat = openingParts(env, space, who, 'new', beside)
  let snapshot = (rows: Bundle[]) =>
    h('script', {
      type: 'application/json',
      'data-page-graph': '',
      dangerouslySetInnerHTML: { __html: drawnRows(person, rows) },
    })
  // The in-place navigator and the kept-picture bootstrap read through the
  // last byte before drawing. Give them a complete frame and let the same
  // Dashboard watches that handle live changes fill in the secondary panels.
  if (!activity) {
    let pending = dashboardActivity(view, dashboardOf(view, apps, true))
    return c.measure('render', () =>
      talkPage(
        env,
        space,
        who,
        beside,
        dashboardOn(view, apps, [...pending, snapshot(apps)], undefined, true),
        [chat],
      ))
  }
  let offered = within(
    spared(
      'suggestions',
      host.rows(env, dir, person, suggestions(space.eid)),
      [],
    ),
    ACTIVITY_WAIT,
    env.CLOCK,
  ).then((rows) => rows ?? [])
  let offerSlot = h('template', { 'data-dashboard-suggestions': '' })
  let offerContents = offered.then((rows) =>
    html(dashboardSuggestions(view, dashboardOpening(view, rows).suggestions))
  )
  let finish = (all: Bundle[], waiting = 0, pending = false) =>
    html([
      dashboardActivity(view, dashboardOf(view, all, pending)),
      snapshot(all),
      waiting ? run(iconCount(String(waiting))) : null,
    ])
  // The rest of the document, its scripts too, waits on the activity, which
  // waits on the Operator: a phone's open stood 7 s on it with its apps sent
  // and nothing it could press.
  // Past `ACTIVITY_WAIT` the page is finished with the activity still
  // pending, and the browser's watches (dashboard-browser.ts) fill it in.
  let workReady = within(activity, ACTIVITY_WAIT, env.CLOCK)
  let contents = offered.then((ideas) => {
    let rows = [...apps, ...ideas]
    return workReady.then((read) => {
      if (!read) return finish([...rows, ...recent], 0, true)
      let [work, fixes, news] = read
      return finish([
        ...rows,
        ...work,
        ...fixes,
        ...(news?.read ?? []).flatMap((r) => [
          ...updateRows(person, r.space.eid, r.cards),
          ...offerRows(person, r.space.eid, r.offers),
        ]),
      ], news?.updates.filter((u) => u.needs).length)
    }).catch((error) => {
      caught(error, { request: 'dashboard activity', space: space.slug })
      return finish(rows)
    })
  })
  let slot = h('template', { 'data-dashboard-activity': '' })
  return c.measure('render', () =>
    talkPage(
      env,
      space,
      who,
      beside,
      dashboardOn(view, apps, slot, offerSlot),
      [chat],
      [
        { marker: html(offerSlot), contents: offerContents },
        { marker: html(slot), contents },
      ],
    ))
}
