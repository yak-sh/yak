/**
 * A person's Updates, read and answered across the spaces they stand in:
 * @yaks/inbox in each space's Operator store (@yaks/operator/operator-updates), with
 * what the platform holds for them beside it (offers, friend requests and
 * messages, proposed app changes), and a card's action taken. The host hands
 * in how each is reached (`Desk`); nothing here knows a binding.
 */

import { refusal } from '@yaks/api/refuse'
import type { Apps } from './updates-view.ts'
import {
  newsOrder,
  SHOWN,
  type UpdateFilter,
  updateRows,
  updateSearch,
} from './update-rows.ts'
import { type Clock, deadline } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { status } from '@yaks/graph/errors'
import {
  actionKinds,
  answerField,
  type InboxAction,
  type InboxReceipt,
} from '@yaks/inbox/actions'
import { writes } from '@yaks/platform/access'
import { EID } from '@yaks/tools/arguments'
import { CallError, refused as toolRefused } from '@yaks/tools/errors'
import type { Acted, Acting } from './updates-act.ts'
import { type Snooze, snoozeUntil } from '@yaks/wake/snooze'
import { background, caught } from '@yaks/workerd/defects'
import type { Role, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { timeZone } from '@yaks/platform/local-time'
import { drawnRows } from './page-graph.ts'
import {
  backTo,
  chatPath,
  type MarkedApp,
  talkPath,
} from '@yaks/platform/routes'
import { appRows } from './side-rows.ts'
import { offerRows, type Update } from './offer-rows.ts'
import { waitingBundle, waitingFrom } from './update-waiting.ts'

/** Who reads and answers: the person, and what they may do in a space. */
export type Reader = {
  person: string | null
  role: Role | null
  until?: number
  administrative?: boolean
}

/** A space a person reads Updates in, and who they are there. */
export type Seat<W extends Reader = Reader> = { space: Space; who: W }

/** How a host reaches what Updates are read from and answered in. */
export type Desk<W extends Reader = Reader> = {
  /** yaks.app's address, which a form's way back is held to. */
  host: Host
  /** The clock a slow archive read is given up by. */
  clock?: Clock
  /** Their Updates in a space's Operator store, narrowed by `filter`, and how
   * many wait on them. */
  read: (
    space: Space,
    who: W,
    filter: UpdateFilter,
  ) => Promise<{ updates: Update[]; waiting: number }>
  /** How many of those wait on them. */
  count: (space: Space, who: W) => Promise<number>
  /** What they do with one, in a space's Operator store; a refusal is
   * thrown as a `CallError`, its words for them to read. */
  act: (space: Space, who: W, acting: Acting) => Promise<Acted>
  /** The offers and requests the platform holds for them in a space, the
   * answered ones too where `history`, with each proposal's files where
   * `files`. */
  requests: (
    space: Space,
    who: W,
    history: boolean,
    files: boolean,
  ) => Promise<Update[]>
  /** Their friends' messages, as their own space's Updates show them. */
  messages: (space: Space, who: W, q?: string) => Promise<Update[]>
  /** Every space the person has a seat in. */
  seated: (person: string) => Promise<{ space: Space; role: Role }[]>
  /** Their seat in one space. */
  seat: (space: string, person: string) => Promise<{
    space?: Space | null
    role?: Role | null
    administrative?: boolean
  }>
  /** Publish or return a proposed app change. */
  proposal: (
    space: Space,
    who: W,
    proposal: string,
    verdict: 'publish' | 'return',
    reason: string,
  ) => Promise<InboxReceipt>
  /** Answer an offered app or domain, and say which it was. */
  transfer: (
    space: Space,
    who: W,
    transfer: string,
    answer: string,
  ) => Promise<'app' | 'domain'>
  /** Answer a friend request or suggestion, and where they stand after it
   * where `receipt` asks. */
  friend: (
    who: W,
    person: string,
    verdict: string,
    receipt: boolean,
  ) => Promise<'friend' | 'asking' | undefined>
  /** Reply to a friend's message. */
  message: (who: W, friend: string, words: string) => Promise<void>
}

/** One of a person's Updates, with the space whose Operator wrote it. */
export type Placed = Update & { space: Space }

/** A person's Updates, and how many wait on them: what needs them, and what
 * they have not read, which the side counts beside "Updates from
 * <Operator>" and the Operator switcher beside each space. */
export type Updates = { updates: Placed[]; waiting: number }

/** One space's Updates as read: the Operator's (`cards`) and what the
 * directory holds (`offers`), and all of them placed in the space. */
export type Read = Updates & {
  space: Space
  cards: Update[]
  offers: Update[]
}

/** A space whose Operator did not answer. Archive reads already reported
 * their failure. */
export type Missed = { space: Space; error?: unknown }

/** Several spaces' Updates as one list. `marked` answers once what a page
 * draws of them is marked read. */
export type Across = Updates & {
  by: Map<string, number>
  missed: Missed[]
  read: Read[]
  marked: Promise<void>
}

/** The person's Updates from every space's Operator. */
export let ALL: string = talkPath('updates')

/** An archive snapshot finishes even if an Operator or the directory is
 * unavailable. */
export let ARCHIVE_WAIT: number = 3000

/** Report a failed archive read where it is replaced by a partial page.
 * A failure arriving after the deadline is still reported. */
export let archiveRead = <T>(
  clock: Clock | undefined,
  asking: Promise<T>,
  request: string,
  space: string,
): Promise<T | null> => {
  let failed = (error: unknown) => caught(error, { request, space })
  return deadline(
    asking.catch((error) => {
      failed(error)
      return null
    }),
    { wait: ARCHIVE_WAIT, clock, failed },
    null,
    request,
  )
}

/** A person's Updates across the spaces they stand in, as one list, what
 * needs them first and then newest first, each with its space, and how many
 * wait on them in all and in each space (`by`, by slug). A space whose
 * Operator did not answer is left out, its failure in `missed` for the
 * caller. `seen` marks read what a page draws of them (`SHOWN`), behind the
 * answer. */
export let updatesAcross = async <W extends Reader>(
  desk: Desk<W>,
  seats: Seat<W>[],
  { seen = false, filter = {} }: { seen?: boolean; filter?: UpdateFilter } = {},
): Promise<Across> => {
  let { q, archived, snoozed } = filter
  let missed: Missed[] = []
  let read = await Promise.all(seats.map(async ({ space, who }) => {
    let missing = (error?: unknown): Read => {
      missed.push({ space, error })
      return { space, waiting: 0, updates: [], cards: [], offers: [] }
    }
    try {
      let asking = Promise.all([
        desk.read(space, who, filter),
        archived || snoozed ? [] : offersIn(desk, space, who, q),
      ]).then(([{ updates, waiting }, offers]) => ({
        space,
        waiting: waiting + offers.filter((u) => u.needs).length,
        updates: [...updates, ...offers].map((u) => ({ ...u, space })),
        cards: updates,
        offers,
      }))
      return archived
        ? await archiveRead(
          desk.clock,
          asking,
          'Archived updates',
          space.slug,
        ) ?? missing()
        : await asking
    } catch (error) {
      return missing(error)
    }
  }))
  let updates = read.flatMap((r) => r.updates).sort(newsOrder)
  let marked = seen && !q && !archived && !snoozed
    ? markSeen(desk, seats, read, updates)
    : Promise.resolve()
  return {
    updates,
    waiting: read.reduce((n, r) => n + r.waiting, 0),
    by: new Map(read.map((r) => [r.space.slug, r.waiting])),
    missed,
    read,
    marked,
  }
}

// The unread Operator Updates a page draws, marked read in each one's space
// behind the read, which no page waits for. One past what it draws stays
// new.
let markSeen = <W extends Reader>(
  desk: Desk<W>,
  seats: Seat<W>[],
  read: Read[],
  news: Placed[],
) => {
  let drawn = new Set(news.slice(0, SHOWN).map((u) => u.eid))
  let marked = Promise.all(seats.map(({ space, who }, i) => {
    let seen = read[i].cards.filter((u) => u.unread && drawn.has(u.eid))
      .map((u) => u.eid)
    return seen.length &&
      desk.act(space, who, { update: space.eid, act: 'seen', seen }).catch((
        error,
      ) => caught(error, { request: 'updates seen', space: space.slug }))
  })).then(() => {})
  background(marked)
  return marked
}

/** A person's Updates in one space, and what it read (`read`): the
 * Operator's and the directory's. `seen` marks what they read now as read,
 * and answers once it has. */
export let updatesOf = async <W extends Reader>(
  desk: Desk<W>,
  space: Space,
  who: W,
  seen = false,
): Promise<Updates & { read: Read[] }> => {
  let { updates, waiting, missed, read, marked } = await updatesAcross(
    desk,
    [{ space, who }],
    { seen },
  )
  if (missed.length) throw missed[0].error
  await marked
  return { updates, waiting, read }
}

/** The seats and the platform's share of their Updates counts. */
export let waitingSeats = async <W extends Reader>(
  desk: Desk<W>,
  person: string,
): Promise<{ space: Space; role: Role; bundle: Bundle }[]> =>
  Promise.all(
    (await desk.seated(person))
      .filter(({ space, role }) => !space.trashed && writes(role))
      .map(async ({ space, role }) => {
        let requests = await desk.requests(
          space,
          { person, role } as W,
          false,
          false,
        )
        return {
          space,
          role,
          bundle: waitingBundle(person, {
            space: space.eid,
            slug: space.slug,
            count: requests.filter((u) => u.needs).length,
          }),
        }
      }),
  )

/** The person's Updates badges as rows: each seat's (`waitingSeats`) with
 * what its Operator says waits on them. It is what the page graph's
 * `UPDATE_WAITING` answers, and what a page draws its badges from, so the
 * two agree. A space whose Operator fails is left out, and reported. */
export let waitingRows = async <W extends Reader>(
  desk: Desk<W>,
  who: W & { person: string },
): Promise<Bundle[]> => {
  let seats = await waitingSeats(desk, who.person)
  let rows = await Promise.all(seats.map(async ({ space, role, bundle }) => {
    try {
      let count = await desk.count(space, { ...who, role })
      waitingFrom(bundle).count += count
      return [bundle]
    } catch (e) {
      caught(e, { request: 'Updates count', space: space.slug })
      return []
    }
  }))
  return rows.flat()
}

/** What the platform holds for a person beside their Operator's Updates in
 * a space, and their friends' unread messages, which Updates shows as the
 * friend chat holds them and never marks read. */
export let offersIn = async <W extends Reader>(
  desk: Desk<W>,
  space: Space,
  who: W,
  q?: string,
): Promise<Update[]> => {
  let offers = (await Promise.all([
    desk.requests(space, who, !!q, true),
    desk.messages(space, who, q),
  ])).flat()
  if (!q) return offers
  let search = updateSearch(q)
  return offers.flatMap((u) => {
    let rank = search(u)
    return rank == 3 ? [] : [{ ...u, rank }]
  })
}

/** The rows a page carries for the cards it draws of `updates`, which its
 * page graph starts with until its watches answer. None where nothing was
 * read. */
export let updatesDrawn = (
  person: string,
  { updates, read = [] }: Updates & { read?: Read[] },
  apps: (space: Space) => MarkedApp[] | Apps,
): string | undefined => {
  if (!person || !read.length) return
  let shown = new Set(updates.slice(0, SHOWN).map((u) => u.eid))
  return drawnRows(
    person,
    read.flatMap(({ space, cards, offers }) => [
      ...updateRows(person, space.eid, cards.filter((u) => shown.has(u.eid))),
      ...offerRows(person, space.eid, offers.filter((u) => shown.has(u.eid))),
      ...appRows(person, space.eid, apps(space)),
    ]),
  )
}

/** Commit the action where the card came from and return its receipt. */
let commitAction = async <W extends Reader>(
  desk: Desk<W>,
  space: Space,
  who: W,
  { kind, target, answer }: InboxAction,
  receipt: boolean,
  id: string,
): Promise<InboxReceipt> => {
  switch (kind) {
    case 'approveProposal':
    case 'returnProposal': {
      let review = desk.proposal(
        space,
        who,
        target,
        kind == 'approveProposal' ? 'publish' : 'return',
        answer,
      )
      // Leaving Updates can cancel its fetch while the release holds its
      // fence. Keep the review alive through its commit or fence cleanup.
      background(review.then(() => {}, () => {}))
      return await review
    }
    case 'transfer': {
      let kind = await desk.transfer(space, who, target, answer)
      return {
        label: answer == 'decline'
          ? 'Declined'
          : kind == 'domain'
          ? 'Domain accepted'
          : 'App accepted',
      }
    }
    case 'friend': {
      let standing = await desk.friend(who, target, answer, receipt)
      return {
        label: answer == 'declined'
          ? 'Dismissed'
          : standing == 'friend'
          ? 'Friends'
          : 'Request sent',
      }
    }
    case 'dismiss':
      await desk.act(space, who, { update: target, act: 'dismiss' })
      return { label: 'Dismissed' }
    case 'snooze':
      await desk.act(space, who, {
        update: target,
        act: 'snooze',
        until: answer,
      })
      return { label: 'Snoozed' }
    case 'unsnooze':
      await desk.act(space, who, { update: target, act: 'unsnooze' })
      return { label: 'Back in Updates' }
    case 'choose':
      await desk.act(space, who, {
        update: target,
        act: 'choose',
        choice: answer,
      })
      return { label: 'Answer sent' }
    case 'seen':
      await updatesOf(desk, space, who, true)
      return { label: 'Read' }
    case 'message':
      await desk.message(who, target, answer)
      return { label: 'Sent' }
    case 'reply': {
      // Words about an update go on in its chat; words that answer what a
      // stranger's conversation raised stay in Updates.
      let { request } = await desk.act(space, who, {
        update: target,
        act: 'reply',
        say: answer,
        id,
      })
      return request
        ? { label: 'Sent', href: chatPath(space.slug, request) }
        : { label: 'Answer sent' }
    }
  }
}

// The one action an Updates card sends, as its bundle.
let readAction = (items: unknown) => {
  if (!Array.isArray(items) || items.length != 1) {
    throw new CallError('arguments', 'Send one action from an Updates card.')
  }
  let { entity, inboxAction: action } = items[0] ?? {}
  if (
    typeof entity?.eid != 'string' || !EID.test(entity.eid) ||
    typeof action?.space != 'string' || !EID.test(action.space) ||
    !actionKinds.includes(action.kind) ||
    typeof action.target != 'string' || !EID.test(action.target) ||
    typeof action.answer != 'string'
  ) {
    throw new CallError('arguments', 'Send one action from an Updates card.')
  }
  return {
    entity: { eid: entity.eid } as { eid: string },
    action: action as InboxAction,
  }
}

/** Whether a batch is an Updates card's action rather than rows to keep. */
export let acting = (bundles: unknown): boolean =>
  Array.isArray(bundles) &&
  bundles.some((b) => b && typeof b == 'object' && 'inboxAction' in b)

/** A stopwatch each part of an action is timed by. */
export type Timing = {
  time: <T>(name: string, run: () => Promise<T>) => Promise<T>
}

/** An Updates card's action, written to the page graph's door: it is done,
 * and answered with its receipt. It only needs the space and the caller's
 * seat. */
export let updatesApply = async <W extends Reader>(
  desk: Desk<W>,
  items: unknown,
  person: string,
  until: number | undefined,
  c: Timing,
): Promise<Response> => {
  try {
    let { entity, action } = readAction(items)
    let { space, role, administrative } = await c.time(
      'updates_seat',
      () => desk.seat(action.space, person),
    )
    let who = {
      person,
      role: administrative ? 'owner' as const : role ?? null,
      until,
      administrative,
    } as W
    if (!space || space.trashed || !writes(who.role)) {
      throw new CallError(
        'access',
        'The requested update is no longer available.',
      )
    }
    let at = space
    let inboxReceipt = await c.time(
      `updates_${action.kind}`,
      () => commitAction(desk, at, who, action, true, entity.eid),
    )
    return Response.json([{ entity, inboxReceipt }])
  } catch (error) {
    if (error instanceof CallError) {
      return Response.json({ error: error.code, message: error.message }, {
        status: toolRefused(error).status,
      })
    }
    let code = (error as { status?: number } | null)?.status ?? status(error)
    if (code >= 400 && code < 500) {
      return Response.json(refusal(error), { status: code })
    }
    caught(error, { request: 'Updates action' })
    // A failed round trip may have committed the action. Let sync retry.
    return new Response(null, { status: 503 })
  }
}

/** A card's action posted as a plain form, as a page that has not taken
 * its forms by script sends it: back to the page it was on, or on to the
 * conversation it started. */
export let updatesAnswer = async <W extends Reader>(
  desk: Desk<W>,
  req: Request,
  space: Space,
  who: W,
): Promise<Response> => {
  let form = await req.formData()
  let field = (name: string) => String(form.get(name) ?? '')
  // Back to the page the card was on: the space's Updates, or every space's.
  let to = new URL(
    backTo(desk.host, field('back'), talkPath('updates', space.slug)),
  )
  let kind = actionKinds.find((kind) => form.has(kind))
  if (!kind) {
    throw new CallError('arguments', 'Send one action from an Updates card.')
  }
  let { href } = await commitAction(
    desk,
    space,
    who,
    {
      kind,
      space: space.eid,
      target: field(kind),
      // A page without script says which time was pressed; the clock is
      // the one Cloudflare places the request in.
      answer: kind == 'snooze'
        ? snoozeUntil(
          field('until') as Snooze,
          Date.now(),
          timeZone((req as { cf?: { timezone?: unknown } }).cf?.timezone),
          field('date'),
        ) ?? ''
        : field(answerField(kind)),
    },
    false,
    field('id'),
  )
  return new Response(null, {
    status: 303,
    headers: { location: href ?? to.pathname + to.search },
  })
}
