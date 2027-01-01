// The Operator's store as its page reads and writes it: @yaks/api's `/apply`,
// `/query` and `/ws`, each request as the person the kernel vouched for. Many
// people share a space's store: this says who asks, and @yaks/api answers and
// sends each only what the store's own scope shows them (./graph.ts
// `sighted`), a reply's text as it is written included. Each writes only what
// is theirs to write (`mayWrite`).
//
// The object the store stands in (./operator-object.ts) hands this its `/api/*` requests
// from people who write in the space, and only theirs, and the sockets it
// accepted; its other sockets (a build's page, a lent browser) are not this
// door's. A person's chat page watches its conversation here too
// (@yaks/operator/operator-talk), answered by the Operator's frames
// (operator-host.ts `operatorFrames`).
// A socket stands by its person's seat in the space (@yaks/durable-object/seats):
// once they no longer write there it hears nothing more, and closes.
import { TASKS } from './operator-kernel-marks.ts'
import {
  addFromPage,
  type TaskAdding,
  taskDetailItem,
  taskPageDetail,
  taskPageRows,
} from './operator-tasks.ts'
import { minted } from '@yaks/graph/identity'
import { calledRow, type Calling, callingAsked } from './operator-calling.ts'
import {
  type HistoryAsked,
  historyAsked,
  historyRow,
  type OperatorRead,
} from './operator-history.ts'
import { api, type Handler, subscriptions } from '@yaks/api'
import { beside, computed, type Reached } from '@yaks/api/reached'
import { type Hibernation, socketRenewals } from '@yaks/durable-object'
import { type Seated, seated } from '@yaks/durable-object/seats'
import { type Clock, system } from '@yaks/fp'
import { type Level, writes } from '@yaks/member'
import {
  actAsked,
  type Acted,
  actedRow,
  type Acting,
} from '@yaks/dashboard/updates-act'
import {
  joinAsked,
  type Joined,
  joinedRow,
  type Joining,
} from './operator-join.ts'
import { searchAsked, searchRow } from './operator-search.ts'
import type { Destination } from '@yaks/ux/jump'
import { UPDATE_WAITING, waitingBundle } from '@yaks/dashboard/update-waiting'
import { cardsSpace, updateRows } from '@yaks/dashboard/update-rows'
import { draftRows, draftsSpace, operatorWrite } from './operator-drafts.ts'
import { partRows, partsAsked } from './operator-part.ts'
import { updatePart } from '@yaks/dashboard/update-cards'
import {
  type ReadSettings,
  settingsRow,
  settingsSpace,
} from './operator-settings.ts'
import {
  type Read,
  type Reading,
  readingAsked,
  readingRow,
} from './operator-reading.ts'
import {
  pressAsked,
  type Pressed,
  pressedRow,
  type Pressing,
} from './operator-press.ts'
import {
  confirmAsked,
  type Confirmed,
  confirmedRow,
  type Confirming,
} from './operator-consent.ts'
import { CallError } from '@yaks/tools/errors'
import { retried } from './operator-retried.ts'
import { retryAsked } from './operator-retry.ts'
import { stopAsked } from './operator-stop.ts'
import { stopped } from './operator-stopped.ts'
import { talkAsked } from './operator-talk.ts'
import { sendAsked, type Sending } from './operator-send.ts'
import { matchesAsked, pickOf } from './operator-matches.ts'
import { repairsSpace } from '@yaks/dashboard/space-apps'
import {
  type Kept,
  keptRow,
  type Said,
  saidAsked,
} from '@yaks/connector/person-said'
import { repairingAsked, repairingRow } from './operator-repairs.ts'
import {
  inspectAsked,
  type Inspected,
  type Inspecting,
  inspectRow,
} from './operator-inspect.ts'
import { fixesSpace, fixRows } from '@yaks/dashboard/dashboard'
import {
  type UpdatesAsked,
  updatesAsked,
  type UpdatesFound,
  updatesRow,
} from '@yaks/dashboard/updates-read'
import { trialDoc } from '@yaks/trial/vocab'
import { line, whole } from '@yaks/query'
import type { Bundle, ReadOpts } from '@yaks/graph'
import { about, mayWrite, owns } from './operator-access.ts'
import { openAsked, openRow, settleAsked } from './operator-open.ts'
import { operatorRemove, removeAsked } from './operator-removing.ts'
import { copiedRow, copyAsked } from './operator-skill-copy.ts'
import { requestAsked } from '@yaks/selling/support-contract'
import { escalationsMoved } from './operator-escalation-move.ts'
import { addressed, Stale } from '@yaks/graph'
import { spaceOf } from './operator-root.ts'
import type { OperatorStore } from './operator-store.ts'
import { paged } from './operator-kernel-marks.ts'
import { PROTOCOL } from '@yaks/identity/socket-bearer'
import { protocolled } from '@yaks/identity/socket-door'
import {
  filtered,
  movesUpdates,
  shownFile,
  updatesOf,
  waitingOf,
} from './operator-updates.ts'

// What a socket is opened with, beside its person and level.
type Opened = ReadOpts & { contentApp?: string; whole?: boolean }

// What the store is read with for a person: the level its scope asks. A
// content panel reads as nobody who writes here, and only about its app; the
// platform's admin inspecting the store reads every row.
let reads = ({ person, level, contentApp, whole }: Opened): ReadOpts =>
  whole ? { person, administrative: true } : contentApp
    ? {
      person,
      level: null,
      visibility: about(contentApp),
      // Read by the page's own lines (operator-host.ts `operatorFrames`).
      ...{ contentApp },
    }
    : { person, level }

/** Who a request is from, as the kernel said: a person who writes in a
 * space (./operator-person-door.ts). */
export type Asker = {
  person: string
  space: string
  contentApp?: string
  taskSeat?: Level
  /** the platform's admin inspecting the store, on the kernel's own word
   * (build-door.ts `INSPECT`): every row is read, whoever's it is */
  whole?: boolean
  /** a conversation read as they read it (./operator-person-door.ts), which shares and bounds
   * such reads; none are answered without */
  conversation?: (asked: Reading) => Promise<Response>
  /** a site search of the space's work as they may open it */
  search?: (q: string) => Promise<Destination[]>
  /** what they bring as they come to the space, on the kernel's own write
   * alone (./operator-kernel-marks.ts `KEPT`) */
  join?: (joining: Joining) => Promise<Joined>
  /** the object's alarm, once what a write owes has armed it (./operator-object.ts) */
  arming?: () => Promise<void> | undefined
  /** which of these repairs are underway, whoever they run for, on the
   * kernel's own read alone (./operator-kernel-marks.ts `KEPT`) */
  repairs?: (ids: string[]) => Promise<string[]>
  /** asked by the kernel itself (./operator-kernel-marks.ts `KEPT`), which alone removes and
   * settles what is here and files a support request */
  kept?: boolean
  /** a tool of the Operator's called as theirs, on the kernel's own write
   * alone */
  call?: (calling: Calling) => Promise<unknown>
  /** what operator_read reads as theirs, on the kernel's own read alone */
  history?: (asked: HistoryAsked) => Promise<OperatorRead>
  /** every person's work here, on the kernel's own read for
   * the platform's admin alone (./operator-kernel-marks.ts `KEPT`) */
  inspect?: (asked: Inspecting) => Promise<Inspected>
  /** what they said to an assistant elsewhere, on the kernel's own write
   * alone */
  said?: (said: Omit<Said, 'person'> & { told?: true }) => Promise<Kept>
  /** words sent as theirs, on the kernel's own write alone (./operator-kernel-marks.ts `KEPT`);
   * nothing where they name what is not theirs */
  send?: (
    sending: Sending,
  ) => Promise<{ request: string; bundles?: Bundle[] } | undefined>
  /** Approve or Decline on an approval's card, pressed as theirs */
  press?: (pressing: Pressing) => Promise<Pressed>
  /** a contact card's number agreed to or its code given, as theirs
   * (./operator-object.ts) */
  confirm?: (confirming: Confirming) => Promise<Confirmed>
  /** what they do with an update of theirs */
  update?: (acting: Acting) => Promise<Acted>
}

/** What the door asks of the object it stands in. */
export type Seating = {
  /** `person`'s seat in the space as the directory has it now, an
   * administrator's (`administrative`, as the kernel vouched at the
   * handshake) read as theirs: the level it gives, or null for none
   * (@yaks/durable-object/seats says when it is read). */
  seat: (
    person: string,
    administrative: boolean,
    contentApp?: string,
  ) => Promise<Level | null>
  report?: (error: Error) => void
  clock?: Clock
  hold?: (work: Promise<void>) => void
  /** The object's alarm, shared with its other work. */
  arm?: (at: number) => Promise<void>
  /** the person's conversations, as their chat pages watch them
   * (operator-host.ts `operatorFrames`); none are answered without */
  talks?: Reached
  /** The space persona as it reads on its base, with the offered voices. */
  settings?: (space: string) => Promise<ReadSettings | undefined>
}

/** Whether the person's live read answers `line`: their Updates count, or
 * their Updates cards in the space. */
let personal = (asked: string) =>
  asked == UPDATE_WAITING || cardsSpace(asked) != undefined

// The line a posted `/query` asks, or none for a body that is not one, which
// @yaks/api refuses.
let lineIn = (body: string): string => {
  try {
    let said = JSON.parse(body)
    return String(said?.q ?? '')
  } catch {
    return ''
  }
}

// The bundles a posted `/apply` writes, or none for a body that is not a
// write, which @yaks/api refuses.
let bundlesIn = (body: string): Bundle[] => {
  try {
    let said = JSON.parse(body)
    let bundles = Array.isArray(said) ? said : said?.bundles
    return Array.isArray(bundles) ? bundles : []
  } catch {
    return []
  }
}

// A page-only task_new is one title and a replay id. No plan, filing,
// unrelated patches or caller-supplied identity may ride on this grant.
let pageAdd = (bundles: Bundle[]): TaskAdding | undefined => {
  let called = callingAsked(bundles)
  if (
    !called || bundles.length != 1 || called.to != 'task_new' ||
    !minted(called.id) || called.talk
  ) return
  let { args, id } = called
  return typeof args.title == 'string' && Object.keys(args).length == 1 &&
      Object.keys(bundles[0].call as object).length == 2
    ? { id, title: args.title }
    : undefined
}

/** Whether a request is one a viewer of the space may make here: a site
 * search, or what the kernel asks for the Tasks page, and nothing else. */
export let viewing = async (request: Request): Promise<boolean> => {
  let url = new URL(request.url)
  if (
    request.headers.get(TASKS) == '1' &&
    request.headers.get('x-yak-kernel') == '1'
  ) {
    return url.pathname == '/api/query' || url.pathname == '/api/apply'
  }
  if (url.pathname != '/api/query') return false
  let line = request.method == 'POST'
    ? lineIn(await request.clone().text())
    : url.searchParams.get('q') ?? ''
  return !!searchAsked(line)
}

/** The Operator store's door: its `/api` requests, its pages' sockets, and
 * the seats they hold. */
export type OperatorApi =
  & Pick<Seated, 'message' | 'close' | 'wake' | 'renew' | 'reseat'>
  & {
    answer: (
      request: Request,
      who: Asker,
      administrative?: boolean,
      level?: Level | null,
    ) => Response | Promise<Response>
  }

/** The store's door on any machine: its requests, and what a socket watches. */
export type StoreDoor = {
  /** what a socket's lines are watched in, each read as its opener reads */
  subs: Parameters<typeof seated>[0]
  /** `/api/apply`, `/api/query` or `/api/vocab`, asked by `who` */
  answer: (
    request: Request,
    who: Asker,
    administrative?: boolean,
  ) => Response | Promise<Response>
  /** what a socket `who` opened reads */
  sees: (who: Asker, administrative?: boolean) => ReadOpts
  renewals?: ReturnType<typeof socketRenewals>
}

/** @yaks/api over `store`, whatever holds its sockets. */
export let storeDoor = (
  store: OperatorStore,
  { clock = system, hold, arm, talks, settings: choices }: Omit<
    Seating,
    'seat' | 'report'
  >,
): StoreDoor => {
  let subs = subscriptions(store.g)
  let renewals = arm && socketRenewals(arm, { now: clock.now, keep: hold })
  // What a person's Dashboard asks of the store, on its socket and its
  // `/query` alike: their Updates cards, and their own requests in progress.
  let cardsRead = async (asked: string, read?: ReadOpts) => {
    let person = read?.person, space = await spaceOf(store)
    if (!person || !space || cardsSpace(asked) != space) return []
    let { updates } = await updatesOf(store, person, space, 50)
    return updateRows(person, space, updates)
  }
  let fixesRead = async (asked: string, read?: ReadOpts) => {
    let person = read?.person, space = await spaceOf(store)
    if (!person || !space || fixesSpace(asked) != space) return []
    let { fixesIn } = await import('./operator-host.ts')
    return fixRows(person, space, await fixesIn(store, person, clock.now()))
  }
  let waiting = computed(store.g, {
    affects: (bundles) => movesUpdates(store, bundles),
    hold,
    clock,
    read: async (line, read) => {
      if (cardsSpace(line) != undefined) return cardsRead(line, read)
      let person = read?.person, space = await spaceOf(store)
      if (!person || !space) return []
      let count = await waitingOf(store, person, space)
      return [waitingBundle(person, { space, slug: '', count })]
    },
    renewAt: renewals?.at,
    tags: { request: 'Operator Updates' },
  })
  // The person's drafts, as their page graph holds them
  // (@yaks/operator/operator-drafts): read again only when a draft moves.
  let drafts = computed(store.g, {
    affects: (bundles) => bundles.some((b) => 'draft' in b || '$delete' in b),
    hold,
    clock,
    read: async (asked, read) => {
      let person = read?.person, space = await spaceOf(store)
      if (!person || !space || draftsSpace(asked) != space) return []
      return draftRows(space, await store.g.read(line`.draft.by=${person}&*`))
    },
    tags: { request: 'Operator drafts' },
  })
  // What a reply's parts show (./operator-part.ts), read as the person who
  // asks, so it answers only what is theirs to see. A conversation's own
  // entries move nothing a part shows.
  let shows = computed(store.g, {
    affects: (bundles) => bundles.some((b) => !('entry' in b)),
    hold,
    clock,
    read: async (line, read) => {
      let asked = partsAsked(line), space = await spaceOf(store)
      if (!read?.person || !asked || asked.space != space) return []
      let rows = await store.g.read(whole(asked.query), read)
      if (!Array.isArray(rows)) return []
      // One of the person's Updates carries its card's row, so the page
      // draws the card Updates does (@yaks/dashboard/update-cards `parts`).
      let asks = rows.some((r) => r.decision || r.notification)
      let updates = asks
        ? (await updatesOf(store, read.person, space, 50)).updates
        : []
      let held = new Map(updates.map((u) => [u.eid, u]))
      return partRows(
        space,
        rows.map((r) => {
          let update = held.get(r.entity.eid)
          return update ? { ...r, updatePart: updatePart(space, update) } : r
        }),
      )
    },
    tags: { request: 'Operator parts' },
  })
  // The Operator's name and voice, off its persona, as its settings page
  // draws them (@yaks/operator/operator-settings): read again when a write
  // may have moved the persona, by the page or by the Operator itself.
  let persona: string | undefined
  let settings = computed(store.g, {
    affects: (bundles) =>
      bundles.some((b) =>
        b.entity.eid === persona &&
        ('doc' in b || 'speech' in b || 'persona' in b || 'tombstone' in b)
      ),
    hold,
    clock,
    read: async (asked, read) => {
      let space = await spaceOf(store)
      if (!read?.person || !space || settingsSpace(asked) != space) return []
      let { personaFor } = await import('./operator-model.ts')
      persona = personaFor(space)
      let settings = await choices?.(space)
      return settings ? [settingsRow(space, settings)] : []
    },
    tags: { request: 'Operator settings' },
  })
  // The rounds a person picks in, or one round as they tap through it, as
  // the Matches page draws them (@yaks/operator/operator-matches): read again
  // when a trial's rows move, a pick in the chat or the page among them.
  let trials = ['$delete', ...Object.keys(trialDoc.$defs ?? {})]
  // The reads load on the first ask: few stores hold a round.
  let picking = () => import('./operator-matches-answer.ts')
  let matchesAt = async (person: string, space: string, round: string) =>
    (await picking()).matchesRead(store.g, person, space, round)
  let matches = computed(store.g, {
    affects: (bundles) => bundles.some((b) => trials.some((key) => key in b)),
    hold,
    clock,
    read: async (asked, read) => {
      let person = read?.person, space = await spaceOf(store)
      let page = matchesAsked(asked)
      if (!person || !space || page?.space != space) return []
      return matchesAt(person, space, page.round)
    },
    tags: { request: 'Operator matches' },
  })
  // A change to a repair prompts the page graph to read the viewer's
  // status again. No request or diagnostic information crosses this socket.
  let repairs = computed(store.g, {
    affects: async (bundles) => {
      if (
        bundles.some((b) =>
          (b.operator_arrival as { channel?: string } | undefined)?.channel ==
            'error' ||
          (b.session as { ended?: boolean } | undefined)?.ended ||
          'stop' in b || 'failed' in b || 'provisional' in b
        )
      ) return true
      // An ordinary chat answer needn't ask every open Dashboard to read
      // the tracker. Only signal for the answers to a repair request.
      let answered = bundles.flatMap((b) => {
        let id = (b.operator_answer as { request?: string } | undefined)
          ?.request
        return id ? [id] : []
      })
      return !!answered.length && !!(await store.g.read(
        line`.entity.eid=${answered} (.operator_arrival.channel=error|.operator_request.channel=error) .limit=1 .fields=entity.eid`,
      )).length
    },
    signals: () => true,
    read: () => Promise.resolve([]),
    hold,
    clock,
    tags: { request: 'App repairs' },
  })
  // The member's own requests in progress on the Dashboard.
  let fixes = computed(store.g, {
    affects: (bundles) =>
      bundles.some((b) =>
        'operator_arrival' in b || 'operator_answer' in b || 'failed' in b
      ),
    hold,
    clock,
    read: fixesRead,
    tags: { request: 'Operator fixes' },
  })
  let theirs = beside(
    beside(
      beside(
        beside(subs, waiting, personal),
        drafts,
        (asked) => draftsSpace(asked) != undefined,
      ),
      settings,
      (asked) => settingsSpace(asked) != undefined,
    ),
    matches,
    (asked) => matchesAsked(asked) != undefined,
  )
  let active = beside(
    theirs,
    repairs,
    (asked) => repairsSpace(asked) != undefined,
  )
  let shown = beside(
    beside(active, fixes, (asked) => fixesSpace(asked) != undefined),
    shows,
    (asked) => partsAsked(asked) != undefined,
  )
  // Its chat pages' conversations, each socket carrying where its tab is
  // (./operator-object.ts).
  let heard = talks
    ? beside(shown, talks, (asked) => talkAsked(asked) != undefined)
    : shown
  // Until a kept store's owners are all written, a file's bytes are hidden
  // from everyone (operator-owner-move.ts), its own person too. So a query of files
  // finishes that first, or where the store may write no more for now, is
  // asked again rather than answered without them.
  let owned = async (): Promise<Response | undefined> => {
    let { ownerBackfill } = await import('./operator-owner-move.ts')
    while (await ownerBackfill(store)) {
      let wait = store.waiting?.()
      if (!wait) continue
      return Response.json({
        error: 'Unavailable',
        message: 'Your files here are still being sorted. Ask again soon.',
      }, {
        status: 503,
        headers: { 'retry-after': String(Math.ceil(wait / 1000)) },
      })
    }
  }
  let conversed = async (asked: Reading, who: Asker): Promise<Response> => {
    if (asked.space != who.space || !who.conversation) return Response.json([])
    let answer = await who.conversation(asked)
    // One that is missing, or not theirs, is no row, as any query's is: a 404
    // from here says the object has no such door (./store-answer.ts
    // `storeAnswer`).
    if (answer.status == 404) return Response.json([])
    if (!answer.ok) return answer
    let said = await answer.json() as Read
    if (asked.page) return Response.json([readingRow(asked, said)])
    let { title, task, standing, read, aside, lines, begun } = said
    let { person } = who
    return Response.json([
      readingRow(asked, {
        title,
        task,
        standing,
        read,
        aside,
        lines,
        person,
        begun,
      }),
    ])
  }
  // A person's Updates as the platform asks for them, by the space the kernel
  // vouched for: a store nobody has talked in yet does not name its own.
  let updatesAt = async (
    { person, space }: Asker,
    asked: UpdatesAsked,
  ): Promise<Bundle[]> => {
    if (asked.space != space) return []
    if (!asked.shown) {
      return [updatesRow(asked, await filtered(store, person, space, asked))]
    }
    try {
      let { shown, eid = '' } = asked
      let file = await shownFile(store, person, space, shown, eid)
      return [updatesRow(asked, { file: file as UpdatesFound['file'] })]
    } catch (e) {
      if (e instanceof CallError && e.code == 'missing') return []
      throw e
    }
  }
  let query = async (
    request: Request,
    who: Asker,
    administrative: boolean,
  ): Promise<Response> => {
    if (who.whole && !who.taskSeat) return await as(who)(request)
    let said = request.method == 'POST'
      ? await request.clone().text()
      : new URL(request.url).searchParams.get('q') ?? ''
    let line = request.method == 'POST' ? lineIn(said) : said
    if (who.taskSeat && !who.contentApp) {
      let item = taskDetailItem(line)
      if (item) {
        return Response.json(
          await taskPageDetail(store, {
            ...who,
            role: who.taskSeat,
            administrative,
          }, item),
        )
      }
      return Response.json(await taskPageRows(store, who.person, line))
    }
    let reading = readingAsked(line)
    if (reading) return conversed(reading, who)
    if (!who.contentApp) {
      let search = searchAsked(line)
      if (search) {
        return Response.json(
          who.search && search.space == who.space
            ? [searchRow(search, await who.search(search.q))]
            : [],
        )
      }
      let repairs = repairingAsked(line)
      if (repairs) {
        return Response.json(
          who.repairs && repairs.space == who.space
            ? [repairingRow(repairs, await who.repairs(repairs.ids))]
            : [],
        )
      }
      let open = who.kept ? openAsked(line) : undefined
      if (open) {
        if (open != who.space) return Response.json([])
        let { waitingFor } = await import('./operator-settle.ts')
        await escalationsMoved(store)
        let waiting = await waitingFor(store.g, {
          person: who.person,
          administrative,
        })
        return Response.json(waiting.map((o) => openRow(open, o)))
      }
      let history = historyAsked(line)
      if (history) {
        return Response.json(
          who.history && history.space == who.space
            ? [historyRow(history, await who.history(history))]
            : [],
        )
      }
      let inspect = inspectAsked(line)
      if (inspect) {
        return Response.json(
          who.inspect && inspect.space == who.space
            ? [inspectRow(inspect, await who.inspect(inspect))]
            : [],
        )
      }
      let read = cardsSpace(line) != undefined
        ? cardsRead
        : fixesSpace(line) != undefined
        ? fixesRead
        : undefined
      if (read) return Response.json(await read(line, { person: who.person }))
      let updates = updatesAsked(line)
      if (updates) return Response.json(await updatesAt(who, updates))
      if (line == UPDATE_WAITING) {
        let { person, space } = who
        let count = await waitingOf(store, person, space)
        return Response.json([
          waitingBundle(person, { space, slug: '', count }),
        ])
      }
      // Asked by the space the kernel vouched for, which a store nobody has
      // talked in yet does not name.
      let page = matchesAsked(line)
      if (page) {
        return Response.json(
          page.space == who.space
            ? await matchesAt(who.person, who.space, page.round)
            : [],
        )
      }
    }
    let wait = /\b(attachment|artifact)\b/.test(said) && await owned()
    return wait || await as(who)(request)
  }
  // What the kernel alone writes: rows removed, asks settled, and a support
  // request filed once with the person who provides it.
  let keptWrite = async (
    bundles: Bundle[],
    who: Asker,
    administrative: boolean,
  ): Promise<{ rows: Bundle[] } | { missing: string } | undefined> => {
    let removing = removeAsked(bundles)
    if (removing) {
      let ids = await addressed(store.g, removing)
      let mine = administrative ||
        (await Promise.all(ids.map((id) => owns(store, id, who))))
          .every(Boolean)
      if (!mine) {
        return {
          missing:
            'One or more IDs are unavailable in this space. Read this space with no task: it lists your tasks, conversations, wake-ups and subscriptions here, and reading one of them lists its lines. Pass only those IDs as ids.',
        }
      }
      let { remove } = await import('./operator-remove.ts')
      return { rows: operatorRemove(await remove(store, ids)) }
    }
    let settling = settleAsked(bundles)
    if (settling) {
      let { settle } = await import('./operator-settle.ts')
      await escalationsMoved(store)
      let { settled, unknown } = await settle(
        store.g,
        await addressed(store.g, settling.ids),
        settling.reason,
        { person: who.person, administrative },
      )
      return unknown.length
        ? {
          missing: `${
            unknown.join(', ')
          } names nothing waiting in this space that you may settle. Settle with this space and no ids to list those that are.`,
        }
        : { rows: settled.map((o) => openRow(who.space, o)) }
    }
    let copy = copyAsked(bundles)
    if (copy) {
      let { keepCopy } = await import('./operator-skills.ts')
      return {
        rows: [
          copiedRow(
            await keepCopy(store.g, copy, who.person, bundles[0].entity.eid),
          ),
        ],
      }
    }
    let ask = requestAsked(who.person, bundles)
    if (!ask) return
    try {
      await store.g.apply(
        [{ ...ask, $was: { decision: { question: null } } }],
        {
          trusted: true,
        },
      )
    } catch (error) {
      if (!(error instanceof Stale)) throw error
    }
    return { rows: [{ entity: ask.entity }] }
  }
  // A pick on the Matches page is made as the person, and answered with the
  // round as it then stands.
  let apply = async (
    request: Request,
    who: Asker,
    administrative: boolean,
  ): Promise<Response> => {
    let bundles = bundlesIn(await request.clone().text())
    // Refused alike whether what it names is missing or another's. A 404 from
    // here says the object has no such door (./store-answer.ts `storeAnswer`).
    let missing = (message: string) =>
      Response.json({ error: 'Denied', message }, { status: 403 })
    if (who.taskSeat) {
      let adding = pageAdd(bundles)
      if (!adding || who.contentApp || administrative) {
        return missing('Not a Tasks page submission.')
      }
      let added = await addFromPage(
        store,
        { ...who, role: who.taskSeat },
        adding,
      )
      await who.arming?.()
      return Response.json([calledRow(adding.id, added)])
    }
    let retry = retryAsked(bundles)
    if (retry) {
      let row = await retried(store, who, retry, administrative)
      if (!row) return missing('That request is missing.')
      await who.arming?.()
      return Response.json([row])
    }
    let sending = who.send && sendAsked(bundles)
    if (sending) {
      let sent = await who.send!(sending)
      return sent
        ? Response.json([
          { entity: { eid: sent.request } },
          ...sent.bundles ?? [],
        ])
        : missing('That conversation is missing.')
    }
    if (who.contentApp) return as(who)(request)
    let calling = who.call && callingAsked(bundles)
    if (calling) {
      let value = await who.call!(calling)
      await who.arming?.()
      return Response.json([calledRow(calling.id, value)])
    }
    if (who.kept) {
      let answer = await keptWrite(bundles, who, administrative)
      if (answer) {
        return 'missing' in answer
          ? missing(answer.missing)
          : Response.json(answer.rows)
      }
    }
    let said = who.said && saidAsked(bundles)
    if (said) {
      return Response.json([keptRow(who.space, await who.said!(said))])
    }
    let joining = who.join && joinAsked(bundles)
    if (joining) {
      let joined = await who.join!(joining)
      await who.arming?.()
      return Response.json([joinedRow(who.space, joined)])
    }
    let pressing = who.press && pressAsked(bundles)
    if (pressing) {
      let standing = await who.press!(pressing)
      await who.arming?.()
      return Response.json([pressedRow(pressing.approval, standing)])
    }
    let confirming = who.confirm && confirmAsked(bundles)
    if (confirming) {
      // A refusal is for the person to read on the card, so the row says it.
      let standing = await who.confirm!(confirming).catch((e): Confirmed => {
        if (e instanceof CallError) return { refused: e.message }
        throw e
      })
      await who.arming?.()
      return Response.json([confirmedRow(confirming.contact, standing)])
    }
    let acting = who.update && actAsked(bundles)
    if (acting) {
      let acted = await who.update!(acting)
      await who.arming?.()
      return Response.json([actedRow(acting.update, acted)])
    }
    let open = stopAsked(bundles)
    if (open) {
      let row = await stopped(store, who, open, administrative)
      return row ? Response.json([row]) : missing(
        'That conversation is missing.\nRead with no ' +
          'task to list your recent tasks and conversations in this space, ' +
          'and pass one of their ids.',
      )
    }
    let picked = pickOf(bundles)
    if (picked?.space != who.space) return as(who)(request)
    return Response.json(
      await (await picking()).matchesPicked(store.g, who.person, picked),
    )
  }
  let as = (who: Asker): Handler =>
    api({
      graph: store.g,
      subs,
      authenticate: () => ({ by: who.person }),
      read: () =>
        // Only people who write in the space ask here (./operator-person-door.ts).
        reads({
          person: who.person,
          level: 'editor',
          contentApp: who.contentApp,
          whole: who.whole,
        }),
      write: async (_request, bundles) => {
        let routed = operatorWrite(bundles)
        let rows = routed?.space == who.space ? routed.bundles : bundles
        await mayWrite(store, who, rows)
        return rows
      },
    })
  let answer: StoreDoor['answer'] = (request, who, administrative = false) => {
    let url = new URL(request.url)
    url.pathname = url.pathname.slice('/api'.length)
    let asked = new Request(url, request)
    return url.pathname == '/query'
      ? query(asked, who, administrative)
      : url.pathname == '/apply'
      ? apply(asked, who, administrative)
      : as(who)(asked)
  }
  return {
    subs: heard,
    renewals,
    answer,
    sees: (who, administrative = false) =>
      reads({ ...opened(who, administrative), level: 'editor' }),
  }
}

let opened = (who: Asker, administrative: boolean): Opened => ({
  person: who.person,
  administrative,
  contentApp: who.contentApp,
  ...who.whole ? { whole: true } : {},
})

/** @yaks/api over `store`, its sockets among the object's (`ctx`). */
export let operatorApi = (
  store: OperatorStore,
  ctx: Hibernation,
  { seat, report, clock = system, ...seating }: Seating,
): OperatorApi => {
  let { subs, renewals, answer } = storeDoor(store, { clock, ...seating })
  let live = seated(
    subs,
    {
      acceptWebSocket: (ws) => ctx.acceptWebSocket(ws),
      getWebSockets: () =>
        ctx.getWebSockets().filter((ws) => paged(ws.deserializeAttachment())),
      storage: ctx.storage,
      waitUntil: (work) => ctx.waitUntil?.(work),
    },
    report,
    {
      renewals,
      protocol: (request) => protocolled(request) ? PROTOCOL : undefined,
      // A socket keeps who opened it, and is read as their seat stands.
      read: (read) => reads(read ?? {}),
      seat: (read) =>
        seat(
          String(read.person),
          !!read.administrative,
          (read as Opened).contentApp,
        ),
      admits: (level) => writes(level as Level | null),
      clock,
    },
  )
  return {
    /** `/api/apply`, `/api/query`, `/api/vocab` or `/api/ws`, asked by
     * `who`. */
    answer: (
      request: Request,
      who: Asker,
      administrative = false,
      level?: Level | null,
    ): Response | Promise<Response> => {
      let { pathname } = new URL(request.url)
      if (pathname != '/api/ws' && pathname != '/api/waiting/ws') {
        return answer(request, who, administrative)
      }
      let read = opened(who, administrative)
      return live.accept(
        request,
        level === undefined ? read : { ...read, level },
      )
    },
    /** A seat in the space moved (./operator-kernel-door.ts `SEATED`). */
    reseat: live.reseat,
    /** A frame from one of its sockets: the object's `webSocketMessage`. */
    message: live.message,
    /** One of its sockets closed: the object's `webSocketClose`. */
    close: live.close,
    /** Its sockets' subscriptions opened again, as the object wakes. */
    wake: live.wake,
    renew: live.renew,
  }
}
