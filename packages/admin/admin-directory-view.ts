/**
 * The admin's Invites and Visitor builds pages, and the rows of the directory
 * every admin page draws: each by its renderer (./directory-view.ts) with what
 * it uses (./census.ts) and the names it points at.
 *
 * @module
 */
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import { raw } from '@yaks/html/raw'
import type { Context } from '@yaks/render'
import { dollars } from '@yaks/text/money'
import { Group } from '@yaks/ui/Group'
import { Stack } from '@yaks/ui/Stack'
import { type Refined, RefineForm, type RefineView } from '@yaks/ux/refine-form'
import type { Order } from '@yaks/ux/refine'
import { split } from '@yaks/billing/budget'
import {
  type Census,
  type Counts,
  group,
  seatPerson,
  seatSpace,
  sum,
} from './census.ts'
import { appSpace } from '@yaks/platform/directory-types'
import { newcomerIs, type Row } from '@yaks/platform/directory-row'
import type { Space } from '@yaks/platform/directory-types'
import type { Ref, Uses } from '@yaks/directory/directory-view'
import { type Host, spaceHost } from '@yaks/platform/host'
import { idOf } from '@yaks/platform/listing'
import { budget, starterOf } from '@yaks/billing/meter'
import {
  CHECKS,
  DAILY,
  PER_BUILD,
  PER_SOURCE,
} from '@yaks/billing/newcomer-builds'
import { empty, facts, listCard } from '@yaks/dashboard/page-parts'
import { ADMIN } from '@yaks/platform/routes'
import { personName, type Writers } from '@yaks/dashboard/stamps'

/** One page's reading of the directory: the rows it draws and those their
 * figures are counted from (`gather`), what each row uses, the names a row
 * points at by, and how many each list holds. */
export type Reading = {
  skin?: string
  /** what the page's list is narrowed and ordered by */
  refined?: Refined
  /** draws a row as `view`, over the host's own words */
  drawn: (row: Row, view: string, ctx?: Context) => string
  env: Host
  census: Census
  counts: Counts
  uses: Map<string, Uses>
  /** what each writer a stamp names is called (./stamps.ts `writers`) */
  writers: Writers
  spaces: Map<string, Space>
  apps: Map<string, Row>
  tests: boolean
}

/** A space's slug, by its eid. */
export let slugOf = (d: Reading, space: string): string =>
  d.spaces.get(space)?.slug ?? ''
/** A row by the name a page calls it. */
export let refOf = (d: Reading, r: Row): Ref => ({
  eid: r.entity.eid,
  name: r.person
    ? personName(r)
    : r.space
    ? r.space.slug
    : `${slugOf(d, appSpace(r))}/${r.app?.slug ?? ''}`,
})

/** The context a row is drawn with: what it uses, and its address. */
export let around = (d: Reading, r: Row): Context => {
  let space = r.app ? slugOf(d, appSpace(r)) : ''
  return {
    base: ADMIN,
    uses: d.uses.get(r.entity.eid),
    writers: d.writers,
    space,
    address: r.space
      ? spaceHost(d.env, r.space.slug)
      : r.app
      ? `${spaceHost(d.env, space)}/${r.app.slug ?? r.former?.slug ?? ''}`
      : '',
  }
}

// Who is shown: everyone with tests asked for, else nobody's work left out.
let shown = (d: Reading, rows: Row[]) =>
  d.tests ? rows : rows.filter((r) => !d.uses.get(r.entity.eid)?.test)

// Most recently active first; never-active last, by name.
let ordered = (d: Reading, rows: Row[]) =>
  [...rows].sort((a, b) =>
    (d.uses.get(b.entity.eid)?.active ?? '').localeCompare(
      d.uses.get(a.entity.eid)?.active ?? '',
    ) || refOf(d, a).name.localeCompare(refOf(d, b).name)
  )

/** A list on one card, of rows already drawn. */
export let card = (drawings: string[]): ReactElement =>
  listCard(raw(drawings.join('')))

let rows = (d: Reading, all: Row[]) =>
  all.length
    ? card(
      ordered(d, all).map((r) =>
        d.drawn(r, 'Directory.List.Tile', around(d, r))
      ),
    )
    : null
/** These rows under a heading, or nothing for none. */
export let grouped = (
  d: Reading,
  title: string,
  all: Row[],
): ReactElement | null =>
  all.length ? h(Fragment, null, h(Group, null, title), rows(d, all)) : null

// A person a row points at, by name, or said gone once erased.
let personRef = (d: Reading, eid: string): Ref => {
  let r = d.census.people.find((p) => p.entity.eid == eid)
  return r ? refOf(d, r) : { eid, name: 'Someone gone' }
}
let newest = (rows: Row[], at: (r: Row) => string) =>
  [...rows].sort((a, b) => at(b).localeCompare(at(a)))

/** Who signed up through somebody's invite (./referral.ts), newest first; with
 * tests asked for, those between test accounts too. */
export let invited = (d: Reading): Row[] =>
  newest(
    d.census.referrals.filter((r) =>
      r.referral?.inviter &&
      (d.tests || [r.referral.invitee, r.referral.inviter]
        .every((p) => !d.uses.get(idOf(p))?.test))
    ),
    (r) => r.created?.at ?? '',
  )
/** These invites on a card, each opening the person invited. */
export let referrals = (d: Reading, all: Row[]): ReactElement =>
  card(all.map((r) =>
    d.drawn(r, 'Directory.List.Tile', {
      base: ADMIN,
      invitee: personRef(d, idOf(r.referral!.invitee)),
      inviter: personRef(d, idOf(r.referral!.inviter!)),
      space: r.rewarded ? slugOf(d, idOf(r.rewarded.space)) : '',
      carries: {
        doc: { title: personRef(d, idOf(r.referral!.invitee)).name },
        created: { at: r.created?.at },
        invite: {
          from: personRef(d, idOf(r.referral!.inviter!)).name,
          first_app: r.rewarded ? 'yes' : 'no',
        },
      },
    })
  ))

// Everybody given the starter (./plans.ts `STARTER`), newest first:
// when their first space was made, what of it is left and what their spaces
// spent.
let starters = (d: Reading) => {
  let made = new Map(
    d.census.spaces.map((r) => [r.entity.eid, r.created?.at ?? '']),
  )
  let given = (r: Row) => made.get(idOf(r.started!.space!)) ?? ''
  let all = newest(
    shown(d, d.census.people.filter((r) => r.started?.space)),
    given,
  )
  return all.length
    ? card(all.map((r) => {
      let space = d.spaces.get(idOf(r.started!.space!))
      return d.drawn(r, 'Directory.Starter.Tile', {
        base: ADMIN,
        uses: d.uses.get(r.entity.eid),
        at: given(r),
        space: space?.slug ?? '',
        left: space ? starterOf(space) : 0,
        carries: {
          doc: { title: personName(r) },
          created: { at: given(r) || undefined },
          starter: {
            left: space ? starterOf(space) : 0,
            spent: d.uses.get(r.entity.eid)?.spend?.spent ?? 0,
          },
        },
      })
    }))
    : empty('Nobody has been given the starter yet')
}

// Every visitor's build (@yaks/directory/newcomer), newest first: each space the home
// page's box opened a newcomer (its `visitor_build`), and who owns it now when
// a newcomer no longer does: whoever kept it by signing up (newcomer.ts
// `keep`). One a test account kept, such as an agent's check of the path, is
// shown only with tests asked for.
let builds = (d: Reading) => {
  let owners = group(
    d.census.seats.filter((s) => s.member!.role == 'owner'),
    seatSpace,
  )
  let newcomers = new Set(
    d.census.people.filter(newcomerIs).map((r) => r.entity.eid),
  )
  return newest(
    shown(d, d.census.spaces.filter((r) => r.visitor_build)),
    (r) => r.visitor_build!.at ?? '',
  ).map((r) => ({
    r,
    space: d.spaces.get(r.entity.eid),
    keeper: (owners.get(r.entity.eid) ?? []).map(seatPerson)
      .find((p) => !newcomers.has(p)),
  }))
}

/** The orders most lists offer, over what their rows say they carry. */
export let NEWEST: Order = { key: 'newest', label: 'Newest', by: '-created.at' }
export let NAME: Order = { key: 'name', label: 'Name', by: 'doc.title' }

/** The filter and orders over the rows a page holds. */
export let rowsRefine = (view: RefineView): ReactNode =>
  h(RefineForm, { view: { items: '.Rows_Item', ...view } })

/** The visitors' builds: how many the home page's box opened today against the
 * day's cap, how many our own checks opened against theirs, how many were kept
 * and what they spent, then each of them. */
export let buildsView = (
  d: Reading,
  today: number,
  checks: number,
): ReactElement => {
  let all = builds(d)
  let spent = sum(
    all.map((b) => d.uses.get(b.space?.eid ?? '')?.spend?.spent ?? 0),
  )
  return h(
    Fragment,
    null,
    facts([
      ['Opened today', `${today} of ${DAILY}`],
      ['Our checks today', `${checks} of ${CHECKS}`],
      ['Kept', `${all.filter((b) => b.keeper).length} of ${all.length}`],
      ['Spent this month', dollars(spent)],
      [
        'Limits',
        `${
          dollars(PER_BUILD)
        } per build, ${PER_SOURCE} per day from one address`,
      ],
    ]),
    h(Group, null, 'Builds'),
    all.length
      ? card(
        all.map(({ r, space, keeper }) =>
          d.drawn(r, 'Directory.Build.Tile', {
            base: ADMIN,
            uses: space && {
              ...d.uses.get(space.eid),
              spend: {
                ...d.uses.get(space.eid)?.spend ??
                  split(budget(space).spent),
                limit: budget(space).limit,
              },
            },
            space: space && { eid: space.eid, name: space.slug },
            address: space ? spaceHost(d.env, space.slug) : '',
            trashed: !!space?.trashed,
            keeper: keeper ? personRef(d, keeper).name : '',
            carries: {
              doc: { title: space?.slug ?? '' },
              created: { at: r.visitor_build!.at },
              build: {
                spent: d.uses.get(space?.eid ?? '')?.spend?.spent ?? 0,
                kept: keeper ? 'yes' : 'no',
              },
              ...space?.trashed ? { trashed: {} } : {},
            },
          })
        ),
      )
      : empty('Nobody has built from the home page yet'),
  )
}

/** Who invited whom and the month each first app gave, then everybody given
 * the starter. Inviting yourself and making accounts for the starter are
 * against the terms, and are watched here rather than refused anywhere
 * (D-136811, 'Invites'). */
export let invitesView = (d: Reading): ReactElement => {
  let all = invited(d)
  return h(
    Fragment,
    null,
    h(
      Stack,
      { as: 'section' },
      h(Group, null, 'Signed up through an invite'),
      all.length
        ? referrals(d, all)
        : empty('Nobody has signed up through an invite yet'),
    ),
    h(
      Stack,
      { as: 'section' },
      h(Group, null, 'Given the starter'),
      starters(d),
    ),
  )
}
