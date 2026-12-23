import { answerTransfer, transferUpdates } from './app-transfer.ts'
import { type Snooze, snoozeUntil } from '@yaks/wake/snooze'
import { timeZone } from '@yaks/platform/local-time'
import { answerProposal, proposalUpdates } from './app-proposal-updates.ts'
import {
  answerFriend,
  friendUpdates,
  messageUpdates,
  replyFriend,
} from './friends.ts'
// Updates from the Operator (T-140508): what happened in a space, as messages
// from its Operator a person can reply to, at `/<space>/updates`
// (@yaks/platform/routes `talkPath('updates', …)`), beside the chat app's side
// (operator-page.ts `updatesPage`). They are @yaks/inbox's, read in the
// Operator's store (@yaks/platform/operator-updates): what needs the person first, with a
// button for each choice, then what happened, newest first. A choice, or
// words about one, go into their conversation, and the chat they went to
// opens. Every space's together are at `/updates` (`allUpdatesCards`), the
// same read across the spaces a person talks with an Operator in
// (`updatesAcross`).
import type { Bundle } from '@yaks/graph'
import { bound, type Env } from './env.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Who } from './session.ts'
import { createElement as h, Fragment, type ReactNode } from 'react'
import { operatorDoor } from './build-door.ts'
import { backTo, chatPath, talkPath } from '@yaks/platform/routes'
import { apex } from '@yaks/platform/host'
import { browserImmutable } from '@yaks/platform/kept'
import type { Update } from '@yaks/platform/operator-updates'
import {
  type Apps,
  bySha,
  cardsView,
  type Spot,
  spotOf,
  type UpdatesView,
} from '@yaks/dashboard/updates-view'
import { cards, chatAt, draftAt } from '@yaks/platform/views'
import {
  newsOrder,
  SHOWN,
  type UpdateFilter,
  updateRows,
  updateSearch,
} from '@yaks/dashboard/update-rows'
import { offerRows } from '@yaks/platform/update-rows'
import { appRows } from '@yaks/platform/side-rows'
import type { MarkedApp } from '@yaks/platform/routes'
import { drawnRows } from '@yaks/platform/page-graph'
import { daySlot, type Said } from '@yaks/platform/updates-day'

export { type Apps, bySha, chatAt, draftAt }
import { PICTURES } from '@yaks/session/conversation'
import { background, caught } from '@yaks/workerd/defects'
import { deadline } from '@yaks/fp'
import { attachmentKey } from '@yaks/platform/attachment-key'
import { type Directory, directory, directoryOf, fetch } from './directory.ts'
import { inApp } from './tool.ts'
import { EID } from '@yaks/tools/arguments'
import { draftsOf, theirs } from './written.ts'
import { CallError, refused as toolRefused } from '@yaks/tools/errors'
import { refusal } from '@yaks/api/refuse'
import { status } from '@yaks/graph/errors'
import { writes } from '@yaks/member'
import { waitingBundle, waitingFrom } from '@yaks/platform/update-waiting'
import {
  actionKinds,
  answerField,
  type InboxAction,
  type InboxReceipt,
} from '@yaks/inbox/actions'
import type { Clock } from './timing.ts'

/** A space a person reads Updates in, and who they are there. */
export type Seat = { space: Space; who: Who }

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

/** An archive snapshot finishes even if an Operator or the directory is
 * unavailable. */
export let ARCHIVE_WAIT = 3000

/** Report a failed archive read where it is replaced by a partial page.
 * A failure arriving after the deadline is still reported. */
export let archiveRead = <T>(
  env: Env,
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
    { wait: ARCHIVE_WAIT, clock: env.CLOCK, failed },
    null,
    request,
  )
}

type Asking = { seen?: boolean; filter?: UpdateFilter; dir?: Directory }

/** A person's Updates across the spaces they stand in: @yaks/inbox read in
 * each space's Operator store (@yaks/platform/operator-updates), as one list, what needs
 * them first and then newest first, each with its space, and how many wait
 * on them in all and in each space (`by`, by slug). A space whose Operator
 * did not answer is left out, its failure in `missed` for the caller. One space's Updates
 * are this read of that space alone (`updatesOf`). `seen` marks read what a
 * page draws of them (`SHOWN`), behind the answer. */
export let updatesAcross = async (
  env: Env,
  seats: Seat[],
  { seen = false, filter = {}, dir }: Asking = {},
): Promise<
  Updates & {
    by: Map<string, number>
    missed: Missed[]
    read: Read[]
    marked: Promise<void>
  }
> => {
  let { q, archived, snoozed } = filter
  let args = q || archived || snoozed ? filter : {}
  let index = archived || snoozed
    ? undefined
    : dir ?? directory(bound(env.DIRECTORY, fetch, env))
  let missed: Missed[] = []
  let read = await Promise.all(seats.map(async ({ space, who }) => {
    let missing = (error?: unknown): Read => {
      missed.push({ space, error })
      return { space, waiting: 0, updates: [], cards: [], offers: [] }
    }
    try {
      let asking = Promise.all([
        operatorDoor(env, space, who, 'updates', args) as Promise<
          { updates: Update[]; waiting: number }
        >,
        index ? offersIn(env, index, space, who, q) : [],
      ]).then(([{ updates, waiting }, offers]) => ({
        space,
        waiting: waiting + offers.filter((u) => u.needs).length,
        updates: [...updates, ...offers].map((u) => ({ ...u, space })),
        cards: updates,
        offers,
      }))
      return archived
        ? await archiveRead(env, asking, 'Archived updates', space.slug) ??
          missing()
        : await asking
    } catch (error) {
      return missing(error)
    }
  }))
  let updates = read.flatMap((r) => r.updates).sort(newsOrder)
  let marked = seen && !q && !archived && !snoozed
    ? markSeen(env, seats, read, updates)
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
let markSeen = (env: Env, seats: Seat[], read: Read[], news: Placed[]) => {
  let drawn = new Set(news.slice(0, SHOWN).map((u) => u.eid))
  let marked = Promise.all(seats.map(({ space, who }, i) => {
    let seen = read[i].cards.filter((u) => u.unread && drawn.has(u.eid))
      .map((u) => u.eid)
    return seen.length &&
      operatorDoor(env, space, who, 'updates', { seen }).catch((error) =>
        caught(error, { request: 'updates seen', space: space.slug })
      )
  })).then(() => {})
  background(marked)
  return marked
}

/** A person's Updates in one space, and what it read (`read`): the
 * Operator's and the directory's. `seen` marks what they read now as read,
 * and answers once it has. */
export let updatesOf = async (
  env: Env,
  space: Space,
  who: Who,
  seen = false,
  dir?: Directory,
): Promise<Updates & { read: Read[] }> => {
  let { updates, waiting, missed, read, marked } = await updatesAcross(env, [{
    space,
    who,
  }], { seen, dir })
  if (missed.length) throw missed[0].error
  await marked
  return { updates, waiting, read }
}

// What the directory holds for a person beside their Operator's
// Updates: apps offered to the space, and friend requests and suggestions.
let requestsOf = async (
  env: Env,
  dir: Directory,
  space: Space,
  who: Who,
  history = false,
  includeFiles = true,
) =>
  (await Promise.all([
    transferUpdates(dir, space, who, history),
    friendUpdates(dir, space, who),
    proposalUpdates(env, dir, space, who, includeFiles),
  ])).flat()

/** The seats and the directory's share of their Updates counts. */
export let waitingSeats = async (env: Env, dir: Directory, person: string) =>
  Promise.all(
    (await dir.seated(person))
      .filter(({ space, role }) => !space.trashed && writes(role))
      .map(async ({ space, role }) => {
        let requests = await requestsOf(
          env,
          dir,
          space,
          { person, role },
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
 * `UPDATE_WAITING` answers (reach-door.ts), and what a page draws its badges
 * from, so the two agree. A space whose Operator fails is left out, and
 * reported. */
export let waitingRows = async (
  env: Env,
  dir: Directory,
  who: Who & { person: string },
): Promise<Bundle[]> => {
  let seats = await waitingSeats(env, dir, who.person)
  let rows = await Promise.all(seats.map(async ({ space, role, bundle }) => {
    try {
      let answer = await operatorDoor(env, space, { ...who, role }, 'updates', {
        count: true,
      }) as { waiting: number }
      waitingFrom(bundle).count += answer.waiting
      return [bundle]
    } catch (e) {
      caught(e, { request: 'Updates count', space: space.slug })
      return []
    }
  }))
  return rows.flat()
}

/** What the directory holds for a person beside their Operator's Updates
 * in a space (`requestsOf`), and their friends' unread messages, which
 * Updates shows as the friend chat holds them and never marks read. */
export let offersIn = async (
  env: Env,
  dir: Directory,
  space: Space,
  who: Who,
  q?: string,
) => {
  let offers = (await Promise.all([
    requestsOf(env, dir, space, who, !!q),
    messageUpdates(dir, space, who, q),
  ])).flat()
  if (!q) return offers
  let search = updateSearch(q)
  return offers.flatMap((u) => {
    let rank = search(u)
    return rank == 3 ? [] : [{ ...u, rank }]
  })
}

/** How long the Updates page waits on the day's lines beyond its other
 * reads before it is drawn without them, for the browser to say once their
 * rows answer: they are a curiosity, never worth a slow page. */
export let DAY_WAIT = 500

/** A snapshot of the archive or search results. Actions return here so the
 * list is read again after a write. */
export let historyCards = (
  env: Env,
  { updates }: Updates,
  apps: (space: Spot) => Apps,
  view: Pick<UpdatesView, 'back' | 'here' | 'filter'>,
) =>
  h(
    'div',
    { className: 'Update_List' },
    cardsView(
      cards,
      { person: '', spaces: [], apex: apex(env), ...view },
      updates,
      apps,
    ),
  )

export let archiveUnavailable = (space?: Space) =>
  h(
    'p',
    { className: 'Note', role: 'status', 'data-updates-unavailable': '' },
    `Archived updates${
      space ? ` from ${space.operator} in ${space.title || space.slug}` : ''
    } could not be loaded. Reload to try again.`,
  )

/** What the Updates page shows under its bar: the day, then what waits on
 * the person, the rows of their servers' `lists` that wait before the
 * Updates that need them, then what happened. */
export let updates = (
  env: Env,
  space: Space,
  {
    person,
    friends,
    lists,
    apps = [],
    news,
    day,
  }: {
    person: string
    friends: boolean
    lists: ReactNode
    apps?: MarkedApp[]
    news?: Updates & { read?: Read[] }
    day?: Said
  },
) =>
  h(
    Fragment,
    null,
    about(space),
    daySlot({ person, space: space.eid, friends }, day),
    lists,
    listed(env, person, [space], news ?? { updates: [], waiting: 0 }, () =>
      apps, {
      drawn: news != null,
    }),
  )

let about = (space: Space) =>
  h(
    'p',
    { className: 'Note Update_About' },
    `${space.operator} posts app activity and requests that need your attention in Updates. Ask about an update to open the related chat.`,
  )

/** The person's Updates from every space's Operator, at `/updates`. */
export let ALL = talkPath('updates')

/** The introduction shared by the streamed page and the in-place view. */
export let allUpdatesIntro = h(
  'p',
  { className: 'Note Update_About' },
  'Updates and requests from the Operators of all your spaces. Ask about an update to open the related chat.',
)

/** Every space's Updates as a view on a page opened at another of its views
 * (@yaks/platform/talk-views): the cards of each of `spaces` are drawn in
 * the browser from the tab's page graph as its watches answer. */
export let allLater = (
  env: Env,
  spaces: Spot[],
  person: string,
) =>
  h(
    Fragment,
    null,
    allUpdatesIntro,
    listed(env, person, spaces, { updates: [], waiting: 0 }, () => [], {
      back: ALL,
      drawn: false,
    }),
  )

// The cards of `news` in `spaces`, as a view the browser draws again from
// the page graph (@yaks/platform/updates-list-browser), carrying the rows
// they were drawn from, which the page graph starts with until its watches
// answer. `back` is the page of every space's Updates. Where `drawn` is
// false the browser draws them all, and the server none.
let listed = (
  env: Env,
  person: string,
  spaces: Spot[],
  { updates, read = [] }: Updates & { read?: Read[] },
  apps: (space: Spot) => Apps,
  { back, drawn = true }: { back?: string; drawn?: boolean } = {},
) => {
  let view: UpdatesView = {
    person,
    spaces: spaces.map(spotOf),
    apex: apex(env),
    ...back ? { back } : {},
  }
  let shown = new Set(updates.slice(0, SHOWN).map((u) => u.eid))
  let rows = read.flatMap(({ space, cards, offers }) => [
    ...updateRows(person, space.eid, cards.filter((u) => shown.has(u.eid))),
    ...offerRows(person, space.eid, offers.filter((u) => shown.has(u.eid))),
    ...appRows(person, space.eid, apps(space)),
  ])
  return h(
    'div',
    {
      className: 'Update_List',
      'data-view': 'updates',
      'data-updates-view': JSON.stringify(view),
    },
    drawn ? cardsView(cards, view, updates, apps) : null,
    person && read.length
      ? h('script', {
        type: 'application/json',
        'data-page-graph': '',
        dangerouslySetInnerHTML: { __html: drawnRows(person, rows) },
      })
      : null,
  )
}

/** The person's Updates from every space's Operator together, newest first
 * with what needs them ahead: each card names the space and Operator it came
 * from, acts as it does on that space's page, and comes back here. A space
 * whose Operator did not answer says so. `apps` are each space's, by slug. */
export let allUpdatesCards = (
  env: Env,
  news: Updates & { read: Read[] },
  apps: Map<string, Apps>,
  missed: Space[] = [],
  person = '',
  history?: Pick<UpdatesView, 'here' | 'filter'>,
) =>
  h(
    Fragment,
    null,
    missed.map((space) =>
      history?.filter?.archived ? archiveUnavailable(space) : h(
        'p',
        { className: 'Note' },
        `${space.operator} in ${
          space.title || space.slug
        } could not be reached just now. Open this page again to try.`,
      )
    ),
    history
      ? history.filter?.archived && missed.length && !news.updates.length
        ? null
        : historyCards(
          env,
          news,
          (space) => apps.get(space.slug) ?? [],
          { back: ALL, ...history },
        )
      : listed(
        env,
        person,
        news.read.map((r) => r.space),
        news,
        (space) => apps.get(space.slug) ?? [],
        { back: ALL },
      ),
  )

/** Commit the action where the card came from and return its receipt. */
let commitAction = async (
  env: Env,
  space: Space,
  who: Who,
  { kind, target, answer }: InboxAction,
  receipt: boolean,
  id: string,
): Promise<InboxReceipt> => {
  switch (kind) {
    case 'approveProposal':
    case 'returnProposal': {
      let review = answerProposal(
        env,
        directoryOf(env.STORE, env),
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
      let kind = await answerTransfer(env, space, who, target, answer)
      return {
        label: answer == 'decline'
          ? 'Declined'
          : kind == 'domain'
          ? 'Domain accepted'
          : 'App accepted',
      }
    }
    case 'friend': {
      let standing = await answerFriend(env, who, target, answer, receipt)
      return {
        label: answer == 'declined'
          ? 'Dismissed'
          : standing == 'friend'
          ? 'Friends'
          : 'Request sent',
      }
    }
    case 'dismiss':
      await operatorDoor(env, space, who, 'updates', { dismiss: target })
      return { label: 'Dismissed' }
    case 'snooze':
      await operatorDoor(env, space, who, 'updates', {
        snooze: target,
        until: answer,
      })
      return { label: 'Snoozed' }
    case 'unsnooze':
      await operatorDoor(env, space, who, 'updates', { unsnooze: target })
      return { label: 'Back in Updates' }
    case 'choose':
      await operatorDoor(env, space, who, 'updates', {
        choose: target,
        choice: answer,
      })
      return { label: 'Answer sent' }
    case 'seen':
      await updatesOf(env, space, who, true)
      return { label: 'Read' }
    case 'message':
      await replyFriend(env, who, target, answer)
      return { label: 'Sent' }
    case 'reply': {
      // Words about an update go on in its chat; words that answer what a
      // stranger's conversation raised stay in Updates.
      let { request } = await operatorDoor(env, space, who, 'updates', {
        reply: target,
        say: answer,
        id,
      }) as { request?: string }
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

/** An Updates card's action, written to the page graph's door (reach-door.ts):
 * it is done, and answered with its receipt. It only needs the space and the
 * caller's seat. */
export let updatesApply = async (
  items: unknown,
  env: Env,
  dir: Directory,
  person: string,
  until: number | undefined,
  c: Clock,
): Promise<Response> => {
  try {
    let { entity, action } = readAction(items)
    let { space, role, administrative } = await c.time(
      'updates_seat',
      () => dir.seat(action.space, person, true),
    )
    let who = {
      person,
      role: administrative ? 'owner' as const : role ?? null,
      until,
      administrative,
    }
    if (!space || space.trashed || !writes(who.role)) {
      throw new CallError(
        'access',
        'The requested update is no longer available.',
      )
    }
    let inboxReceipt = await c.time(
      `updates_${action.kind}`,
      () => commitAction(env, space, who, action, true, entity.eid),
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
export let updatesAnswer = async (
  req: Request,
  env: Env,
  space: Space,
  who: Who,
) => {
  let form = await req.formData()
  let field = (name: string) => String(form.get(name) ?? '')
  // Back to the page the card was on: the space's Updates, or every space's.
  let to = new URL(
    backTo(env, field('back'), talkPath('updates', space.slug)),
  )
  let kind = actionKinds.find((kind) => form.has(kind))
  if (!kind) {
    throw new CallError('arguments', 'Send one action from an Updates card.')
  }
  let { href } = await commitAction(
    env,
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

/** A file kept in the space, as a page shows it: a picture in place, and
 * anything else saved. */
export let fileAnswer = async (
  env: Env,
  space: Space,
  file: { address: string; media_type: string },
  req?: Request,
) => {
  let kept = await env.BLOBS.get(attachmentKey(space, file.address))
  if (!kept) {
    return new Response('The requested file is missing.', { status: 404 })
  }
  let shows = PICTURES.includes(file.media_type)
  return new Response(kept.body, {
    headers: {
      'content-type': shows ? file.media_type : 'application/octet-stream',
      'content-disposition': shows ? 'inline' : 'attachment',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': named(req, file)
        ? browserImmutable
        : 'private, no-store',
    },
  })
}

let named = (req: Request | undefined, file: { address: string }) =>
  !!req && new URL(req.url).searchParams.get('sha') == file.address

/** What a choice of a person's question shows, read from their Updates
 * (`?shown=<question>&eid=<file>`): a file kept in the space, a picture
 * opening in place and anything else saved; or an app's draft
 * (`?draft=<app>`), sent on to the reader's own preview link (preview.ts
 * `linkOf`), which the platform lets the page frame. Undefined for a read
 * that names neither. */
export let shownAnswer = async (
  req: Request,
  env: Env,
  space: Space,
  who: Who,
): Promise<Response | undefined> => {
  let q = new URL(req.url).searchParams
  let missing = (what: string) =>
    new Response(`That ${what} is missing.`, { status: 404 })
  if (q.has('shown')) {
    let file = await operatorDoor(env, space, who, 'updates', {
      shown: q.get('shown'),
      eid: q.get('eid') ?? '',
    }).catch((e) => e?.status == 404 ? null : Promise.reject(e)) as
      | { address: string; media_type: string }
      | null
    return file ? fileAnswer(env, space, file, req) : missing('file')
  }
  if (!q.has('draft')) return undefined
  if (!env.SESSION_SECRET) return missing('draft')
  let dir = directoryOf(env.STORE)
  // A draft by its own id, or an app's, whose draft is the reader's own
  // (written.ts `theirs`).
  let shown = q.get('draft')!
  if (!/^[0-9a-f-]{36}$/i.test(shown)) return missing('draft')
  let named = await dir.draftAt(shown)
  let held = await dir.appAt(named?.app ?? shown)
  if (!held || held.app.space != space.eid) return missing('draft')
  let ctx = { env, dir, person: who.person ?? '' }
  let found = await inApp(ctx, { space: space.slug, app: held.app.slug })
    .catch((e) => e instanceof CallError ? null : Promise.reject(e))
  if (!found) return missing('draft')
  let of = named?.draft ??
    theirs(await draftsOf(dir, found.app), found.who)
  if (!of) return missing('draft')
  let { linkOf } = await import('./preview.ts')
  let { at } = await linkOf(ctx, space, found.app, found.who, of)
  return new Response(null, { status: 302, headers: { location: at } })
}
