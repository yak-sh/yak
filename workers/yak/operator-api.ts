// The Operator's store as its page reads and writes it: @yaks/api's `/apply`,
// `/query` and `/ws`, each request as the person the kernel vouched for. Many
// people share a space's store, so each reads only what is theirs or nobody's
// (operator-access.ts `sight`), on the socket too, a reply's text as it is
// written included (@yaks/api's transient frames go to a subscription's
// members alone), and writes only what is theirs to write (`mayWrite`).
//
// The object the store stands in (build.ts) hands this its `/api/*` requests
// from people who write in the space, and only theirs, and the sockets it
// accepted; its other sockets (a build's page, a lent browser) are not this
// door's. A person's chat page watches its conversation here too
// (@yaks/operator/operator-talk), answered by the Operator's frames
// (operator-host.ts `operatorFrames`).
// A socket outlives the seat it was opened with, so it stands by its person's
// seat as it holds it: the level the handshake read, checked on every frame in
// and every delivery out. It is read again when the directory says a seat in
// the space moved (`reseat`), once more after a socket accepted just after
// one moved, and on a frame or delivery once the held read is older than
// FRESH, so a notice that was lost costs that long. Once they no longer write
// in the space it hears nothing more, and closes.
import {
  calledRow,
  type Calling,
  callingAsked,
} from '@yaks/operator/operator-calling'
import {
  type HistoryAsked,
  historyAsked,
  historyRow,
  type OperatorRead,
} from '@yaks/operator/operator-history'
import { api, type Handler, subscriptions } from '@yaks/api'
import { beside, computed, type Reached } from '@yaks/api/reached'
import { type Hibernation, socketRenewals, sockets } from '@yaks/durable-object'
import { after, type Clock, system } from '@yaks/fp'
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
} from '@yaks/operator/operator-join'
import { searchAsked, searchRow } from '@yaks/operator/operator-search'
import {
  addAsked,
  addedRow,
  type TaskAdded,
  type TaskAdding,
  tasksAsked,
  tasksRow,
} from '@yaks/operator/operator-tasks-page'
import type { TaskDetail } from '@yaks/task/page'
import type { Destination } from '@yaks/ux/jump'
import { UPDATE_WAITING, waitingBundle } from '@yaks/dashboard/update-waiting'
import { cardsSpace, updateRows } from '@yaks/dashboard/update-rows'
import {
  draftRows,
  draftsSpace,
  operatorWrite,
} from '@yaks/operator/operator-drafts'
import {
  type ReadSettings,
  settingsRow,
  settingsSpace,
} from '@yaks/operator/operator-settings'
import {
  type Read,
  type Reading,
  readingAsked,
  readingRow,
} from '@yaks/operator/operator-reading'
import {
  pressAsked,
  type Pressed,
  pressedRow,
  type Pressing,
} from '@yaks/operator/operator-press'
import {
  confirmAsked,
  type Confirmed,
  confirmedRow,
  type Confirming,
} from '@yaks/operator/operator-consent'
import { CallError } from '@yaks/tools/errors'
import { retried } from '@yaks/operator/operator-retried'
import { retryAsked } from '@yaks/operator/operator-retry'
import { stopAsked } from '@yaks/operator/operator-stop'
import { stopped } from '@yaks/operator/operator-stopped'
import { talkAsked } from '@yaks/operator/operator-talk'
import { sendAsked, type Sending } from '@yaks/operator/operator-send'
import { matchesAsked, pickOf } from '@yaks/operator/operator-matches'
import { repairsSpace } from '@yaks/dashboard/space-apps'
import {
  type Kept,
  keptRow,
  type Said,
  saidAsked,
} from '@yaks/connector/person-said'
import { repairingAsked, repairingRow } from '@yaks/operator/operator-repairs'
import {
  inspectAsked,
  type Inspected,
  type Inspecting,
  inspectRow,
} from '@yaks/operator/operator-inspect'
import { fixesSpace, fixRows } from '@yaks/dashboard/dashboard'
import {
  type UpdatesAsked,
  updatesAsked,
  type UpdatesFound,
  updatesRow,
} from '@yaks/dashboard/updates-read'
import { trialDoc } from '@yaks/trial/vocab'
import { line } from '@yaks/query'
import type { Bundle, ReadOpts } from '@yaks/graph'
import { mayWrite, owns, sight } from '@yaks/operator/operator-access'
import { openAsked, openRow, settleAsked } from '@yaks/operator/operator-open'
import { operatorRemove, removeAsked } from '@yaks/operator/operator-removing'
import { copiedRow, copyAsked } from '@yaks/operator/operator-skill-copy'
import { requestAsked } from '@yaks/selling/support-contract'
import { escalationsMoved } from '@yaks/operator/operator-escalation-move'
import { addressed, Stale } from '@yaks/graph'
import { spaceOf } from '@yaks/operator/operator-root'
import type { OperatorStore } from '@yaks/operator/operator-store'
import { paged } from './build-door.ts'
import { PROTOCOL } from '@yaks/identity/socket-bearer'
import { protocolled } from '@yaks/identity/socket-door'
import {
  movesUpdates,
  updatesOf,
  waitingOf,
} from '@yaks/operator/operator-updates'

/** How long a socket's held seat stands unread: older, it is read again on
 * the socket's next frame or delivery, so a person whose seat was taken away
 * and whose notice (`reseat`) was lost stops hearing within this. */
export let FRESH = 30_000

/** How long a held seat stands that the directory could not confirm: a read
 * that fails keeps the hold and is tried again a FRESH later, and once the
 * seat was last read longer ago than this, the socket closes. */
export let LAPSE = 10 * 60_000

/** A socket's read as it holds its seat: `seated` is when `level` was read
 * (the clock's milliseconds). */
type Seated = ReadOpts & {
  seated?: number
  contentApp?: string
  whole?: boolean
}

/** Who a request is from, as the kernel said: a person who writes in a
 * space (build.ts `#operate`). */
export type Asker = {
  person: string
  space: string
  contentApp?: string
  /** the platform's admin inspecting the store, on the kernel's own word
   * (build-door.ts `INSPECT`): every row is read, whoever's it is */
  whole?: boolean
  /** a conversation read as they read it (build.ts), which shares and bounds
   * such reads; none are answered without */
  conversation?: (asked: Reading) => Promise<Response>
  /** a site search of the space's work as they may open it (build.ts) */
  search?: (q: string) => Promise<Destination[]>
  /** the Tasks page as they may open it, and a task added there (build.ts) */
  tasks?: {
    read: (item?: string) => Promise<Bundle[] | TaskDetail | null>
    add: (adding: TaskAdding) => Promise<TaskAdded>
  }
  /** what they bring as they come to the space, on the kernel's own write
   * alone (build.ts `KEPT`) */
  join?: (joining: Joining) => Promise<Joined>
  /** the object's alarm, once what a write owes has armed it (build.ts) */
  arming?: () => Promise<void> | undefined
  /** which of these repairs are underway, whoever they run for, on the
   * kernel's own read alone (build.ts `KEPT`) */
  repairs?: (ids: string[]) => Promise<string[]>
  /** asked by the kernel itself (build.ts `KEPT`), which alone removes and
   * settles what is here and files a support request */
  kept?: boolean
  /** a tool of the Operator's called as theirs, on the kernel's own write
   * alone */
  call?: (calling: Calling) => Promise<unknown>
  /** what operator_read reads as theirs, on the kernel's own read alone */
  history?: (asked: HistoryAsked) => Promise<OperatorRead>
  /** every person's work here or what it spent, on the kernel's own read for
   * the platform's admin alone (build.ts `KEPT`) */
  inspect?: (asked: Inspecting) => Promise<Inspected>
  /** what they said to an assistant elsewhere, on the kernel's own write
   * alone */
  said?: (said: Omit<Said, 'person'>) => Promise<Kept>
  /** words sent as theirs, on the kernel's own write alone (build.ts `KEPT`);
   * nothing where they name what is not theirs */
  send?: (
    sending: Sending,
  ) => Promise<{ request: string; bundles?: Bundle[] } | undefined>
  /** Approve or Decline on an approval's card, pressed as theirs (build.ts) */
  press?: (pressing: Pressing) => Promise<Pressed>
  /** a contact card's number agreed to or its code given, as theirs
   * (build.ts) */
  confirm?: (confirming: Confirming) => Promise<Confirmed>
  /** what they do with an update of theirs (build.ts) */
  update?: (acting: Acting) => Promise<Acted>
}

/** What the door asks of the object it stands in. */
export type Seating = {
  /** `person`'s seat in the space as the directory has it now, an
   * administrator's (`administrative`, as the kernel vouched at the
   * handshake) read as theirs: the level it gives, or null for none. Read
   * when a seat moved (`reseat`), when a held one is older than FRESH, and
   * for a socket that holds no level. */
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

/** Whether a request is one a viewer of the space may make here: a site
 * search, the Tasks page, or a task added on it, and nothing else. */
export let viewing = async (request: Request): Promise<boolean> => {
  let url = new URL(request.url)
  if (url.pathname == '/api/apply') {
    return !!addAsked(bundlesIn(await request.clone().text()))
  }
  if (url.pathname != '/api/query') return false
  let line = request.method == 'POST'
    ? lineIn(await request.clone().text())
    : url.searchParams.get('q') ?? ''
  return !!(searchAsked(line) || tasksAsked(line))
}

/** @yaks/api over `store`, its sockets among the object's (`ctx`). */
export let operatorApi = (
  store: OperatorStore,
  ctx: Hibernation,
  { seat, report, clock = system, hold, arm, talks, settings: choices }:
    Seating,
) => {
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
      let [{ personaFor }, { settingsIn }] = await Promise.all([
        import('@yaks/operator/operator-model'),
        import('./operator-persona.ts'),
      ])
      persona = personaFor(space)
      let settings = choices
        ? await choices(space)
        : await settingsIn(store.g.storage, space)
      return settings ? [settingsRow(space, settings)] : []
    },
    tags: { request: 'Operator settings' },
  })
  // The rounds a person picks in, or one round as they tap through it, as
  // the Matches page draws them (@yaks/operator/operator-matches): read again
  // when a trial's rows move, a pick in the chat or the page among them.
  let trials = ['$delete', ...Object.keys(trialDoc.$defs ?? {})]
  // The reads load on the first ask: few stores hold a round.
  let picking = () => import('@yaks/operator/operator-matches-answer')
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
  // Whether each person holds a seat, as the directory last said for their
  // socket: what it is read with.
  let members = new Map<string, boolean>()
  // The level of a socket that holds none (one accepted before sockets held
  // theirs), read once for the incarnation, until a seat moves.
  let unheld = new Map<string, Promise<Level | null>>()
  let key = (person: string, administrative: boolean, contentApp?: string) =>
    `${person} ${administrative} ${contentApp ?? ''}`
  // When the space's seats last moved, as the directory said.
  let moved = -Infinity
  // Each person's seat as it is being read for their sockets, and when a
  // read of it last failed.
  let confirming = new Map<string, Promise<Level | null>>()
  let missed = new Map<string, number>()
  // `person`'s seat read again, and each of their sockets holding what it
  // gives, as read now. A read under way is shared unless `again` (a seat
  // moved since it began), and only the last one begun is held.
  let confirm = (
    person: string,
    admin: boolean,
    contentApp?: string,
    again = false,
  ) => {
    let at = key(person, admin, contentApp)
    let under = confirming.get(at)
    if (under && !again) return under
    let seated = clock.now()
    let reading: Promise<Level | null> = seat(person, admin, contentApp).then(
      async (level) => {
        if (confirming.get(at) !== reading) return level
        missed.delete(at)
        await live.restand((read) =>
          read?.person == person && !!read.administrative == admin &&
            (read as Seated | undefined)?.contentApp == contentApp
            ? { ...read, level, seated } as Seated
            : read
        )
        return level
      },
      (e) => {
        missed.set(at, clock.now())
        if (!again) report?.(e)
        throw e
      },
    ).finally(() => {
      if (confirming.get(at) === reading) confirming.delete(at)
    })
    confirming.set(at, reading)
    return reading
  }
  let levelOf = (read: ReadOpts) => {
    let person = String(read.person), admin = !!read.administrative
    let { seated, contentApp } = read as Seated
    let at = key(person, admin, contentApp)
    if ('level' in read) {
      // A read held before holds were dated (`seated`) is read again, and
      // never lapses.
      let level = read.level as Level | null, now = clock.now()
      if (seated != undefined && now - seated < FRESH) return level
      let held = seated != undefined && now - seated > LAPSE ? null : level
      if (now - (missed.get(at) ?? -Infinity) < FRESH) {
        return held
      }
      return confirm(person, admin, contentApp).catch(() => held)
    }
    let known = unheld.get(at)
    if (!known) {
      known = seat(person, admin, contentApp)
      known.catch(() => unheld.delete(at))
      unheld.set(at, known)
    }
    return known
  }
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
  let shown = beside(active, fixes, (asked) => fixesSpace(asked) != undefined)
  let live = sockets(
    // Its chat pages' conversations, each socket carrying where its tab is
    // (build.ts).
    talks
      ? beside(shown, talks, (asked) => talkAsked(asked) != undefined)
      : shown,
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
      // A socket keeps who opened it, and is read with their sight as their
      // seat stands.
      read: (read) => {
        let person = String(read?.person)
        let { contentApp, whole } = (read ?? {}) as Seated
        if (whole) return { person, administrative: true }
        let member = !contentApp && (members.get(person) ?? false)
        return {
          person,
          ...sight(store, { person, member, contentApp }),
          ...contentApp ? { contentApp } : {},
        }
      },
      authorize: (_read, _writer, held) => {
        let person = held?.person
        if (!held || !person) return false
        return after(levelOf(held), (level) => {
          if (!(held as Seated).contentApp) members.set(person, level != null)
          return writes(level)
        })
      },
    },
  )
  // Until a kept store's owners are all written, a file's bytes are hidden
  // from everyone (operator-owner-move.ts), its own person too. So a query of files
  // finishes that first, or where the store may write no more for now, is
  // asked again rather than answered without them.
  let owned = async (): Promise<Response | undefined> => {
    let { ownerBackfill } = await import('@yaks/operator/operator-owner-move')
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
    // from here says the object has no such door (operator-page.ts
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
    let { filtered, shownFile } = await import('./operator-updates.ts')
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
    if (who.whole) return await as(who)(request)
    let said = request.method == 'POST'
      ? await request.clone().text()
      : new URL(request.url).searchParams.get('q') ?? ''
    let line = request.method == 'POST' ? lineIn(said) : said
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
        let { waitingFor } = await import('@yaks/operator/operator-settle')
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
      let tasks = tasksAsked(line)
      if (tasks) {
        return Response.json(
          who.tasks && tasks.space == who.space
            ? [tasksRow(tasks, await who.tasks.read(tasks.item))]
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
      let { remove } = await import('@yaks/operator/operator-remove')
      return { rows: operatorRemove(await remove(store, ids)) }
    }
    let settling = settleAsked(bundles)
    if (settling) {
      let { settle } = await import('@yaks/operator/operator-settle')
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
      let { keepCopy } = await import('@yaks/operator/operator-skills')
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
    // here says the object has no such door (operator-page.ts `storeAnswer`).
    let missing = (message: string) =>
      Response.json({ error: 'Denied', message }, { status: 403 })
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
    let adding = who.tasks && addAsked(bundles)
    if (adding) {
      return Response.json([
        addedRow(adding.id, await who.tasks!.add(adding)),
      ])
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
        who.whole ? { administrative: true } : sight(store, {
          person: who.person,
          member: !who.contentApp,
          contentApp: who.contentApp,
        }),
      write: async (_request, bundles) => {
        let routed = operatorWrite(bundles)
        let rows = routed?.space == who.space ? routed.bundles : bundles
        await mayWrite(store, who, rows)
        return rows
      },
    })
  return {
    /** `/api/apply`, `/api/query`, `/api/vocab` or `/api/ws`, asked by
     * `who`. */
    answer: (
      request: Request,
      who: Asker,
      administrative = false,
      level?: Level | null,
    ): Response | Promise<Response> => {
      let url = new URL(request.url)
      url.pathname = url.pathname.slice('/api'.length)
      let read: Seated = {
        person: who.person,
        administrative,
        contentApp: who.contentApp,
        ...who.whole ? { whole: true } : {},
      }
      if (url.pathname != '/ws' && url.pathname != '/waiting/ws') {
        let asked = new Request(url, request)
        return url.pathname == '/query'
          ? query(asked, who, administrative)
          : url.pathname == '/apply'
          ? apply(asked, who, administrative)
          : as(who)(asked)
      }
      if (level === undefined) return live.accept(request, read)
      let held: Seated = { ...read, level, seated: clock.now() }
      return after(live.accept(request, held), (ok) => {
        // The kernel read this seat before the socket reached here, so a
        // notice that came in the meantime found no socket of theirs.
        if (clock.now() - moved < FRESH) {
          let again = confirm(who.person, administrative, who.contentApp)
          hold?.(again.then(() => {}, () => {}))
        }
        return ok
      })
    },
    /** A seat in the space moved (build.ts `SEATED`): each person with a
     * socket here has their seat read again, once, and their sockets hold
     * what it gives now; one who no longer writes is closed. A seat that
     * could not be read is left as it was, read again after FRESH, and the
     * failure thrown, so the directory tells again. */
    reseat: async () => {
      moved = clock.now()
      unheld.clear()
      let held = new Map<string, [string, boolean, string?]>()
      for (let ws of ctx.getWebSockets()) {
        let read = (ws.deserializeAttachment() as { read?: Seated } | null)
          ?.read
        if (read?.person) {
          let admin = !!read.administrative
          held.set(key(read.person, admin, read.contentApp), [
            read.person,
            admin,
            read.contentApp,
          ])
        }
      }
      let read = await Promise.allSettled(
        [...held.values()].map(([person, admin, contentApp]) =>
          confirm(person, admin, contentApp, true)
        ),
      )
      let failed = read.find((r) => r.status == 'rejected')
      if (failed) throw failed.reason
    },
    /** A frame from one of its sockets: the object's `webSocketMessage`. */
    message: live.message,
    /** One of its sockets closed: the object's `webSocketClose`. */
    close: live.close,
    /** Its sockets' subscriptions opened again, as the object wakes. */
    wake: live.wake,
    renew: live.renew,
  }
}
