// The page graph's door (D-475). A signed-in tab keeps one @yaks/client
// (@yaks/client `shared`), and this is its server: @yaks/api's `/query`,
// `/apply` and `/ws` under REACH, answered across every store the person
// reaches (reach.ts), as the browser's own session. A read is the reach's one
// answer, a write is the agent door's (agent.ts `reachWrite`, `$app` and all),
// and a watch is the reach's live watch, each subscription on the tab's one
// socket. That socket is held by its person's object for this deploy
// (`pageGraph`), since Cloudflare sheds a kernel invocation held for long; the
// kernel holds it only while the runtime cannot reach that object, or runs it
// on an older deploy's code (`socketHeld`).
//
// The person's side (@yaks/dashboard/side-rows) and their Updates badges are
// reads of the person the directory answers, live on its `/person/ws`; their
// Updates cards and drafts in a space (@yaks/dashboard/offer-rows,
// operator-drafts) are the space's Operator store's, live on its
// `/api/waiting/ws`, and a write of drafts goes to that store. Their
// conversation with that Operator (@yaks/operator/operator-talk) is its
// store's too, and the tab's whereabouts are said on to it. A space's
// visits (@yaks/dashboard/visit-counts) are in no store: they are read from
// Cloudflare's analytics here, again each time the space's apps move.
//
// Domain search offers and suggestions, and the lists a person's servers
// offer their Operator page, are read as the page asks, and
// a watch of either is answered once. The person's agents are read
// from their grants, and again each time the directory says those moved
// (@yaks/dashboard/agents `GRANTS`).
//
// A space's Settings, Domains and Trash pages (@yaks/dashboard/space-pages)
// are reads of its owner the directory answers too.
//
// A space's plan card, where it stands with selling and whom it is billed to
// (@yaks/selling/payment-rows) no store holds: each is read of the space and
// its payment provider (payment-reads.ts), and read again whenever the
// directory says the space's row moved. Its owner's acts on them are done
// here as them.
//
// What an app beside the chat is made of (@yaks/operator/app-canvas) is no
// store's: it is read here (canvas-read.ts), and read again as the rows it is
// read from move.
//
// Some writes are not rows: an Updates card's action (@yaks/dashboard/updates-across `acting`),
// the person's own account, messages and friend asks (account-writes.ts),
// who is in a space they own (people-writes.ts), and what they change of a
// space they own (space-pages.ts), are done here and answered with what they
// came to, the way the page graph shows each at once and the server confirms
// it.
import { DIRECTORY } from '@yaks/platform/names'
import { attach } from '@yaks/api'
import type { Bundle } from '@yaks/graph'
import { type Kept, watched } from '@yaks/api/reached'
import { refusal } from '@yaks/api/refuse'
import { status } from '@yaks/graph/errors'
import { doorOf, IDEMPOTENCY } from '@yaks/durable-object/door'
import {
  UPDATE_WAITING,
  waitingFrom,
  watchWaiting,
} from '@yaks/dashboard/update-waiting'
import { PAGE_PRESENCE, personLine } from '@yaks/directory/person-lines'
import { FRIENDS } from '@yaks/dashboard/account-rows'
import { cardsSpace } from '@yaks/dashboard/update-rows'
import { draftsSpace, operatorWrite } from '@yaks/operator/operator-drafts'
import { talkAsked, warmTalk } from '@yaks/operator/operator-talk'
import {
  ACTIVITY_LINE,
  ACTIVITY_LINK,
  ACTIVITY_WS,
} from '@yaks/connector/connected-activity'
import { chatPath, DRAFT_PREVIEW, upgrading } from '@yaks/platform/routes'
import { activityCall, wireOf } from '@yaks/connector/person-wire'
import { type Tab, tabSaid } from '@yaks/notify/whereabouts'
import {
  reachedWrites,
  settingsRow,
  settingsSpace,
  settingsWrite,
} from '@yaks/operator/operator-settings'
import { matchesAsked, pickOf } from '@yaks/operator/operator-matches'
import { dismissing, fixesSpace } from '@yaks/dashboard/dashboard'
import { repairRows, repairsSpace } from '@yaks/dashboard/space-apps'
import { repairStatus } from './app-errors.ts'
import { AGENTS, disconnecting, GRANTS } from '@yaks/dashboard/agents'
import { agentsIn, disconnected } from './agent-rows.ts'
import { paymentPart, paymentWrite } from '@yaks/selling/payment-rows'
import { ownedSpace, paymentApply, paymentRead } from './payment-reads.ts'
import { needDo, needWrite } from '@yaks/connections/blockers'
import { shareDonationAccount } from './payments.ts'
import { makingApp } from '@yaks/operator/app-canvas'
import { making, watchMaking } from './canvas-read.ts'
import {
  actedRow,
  actOf,
  askOf,
  connectionsMoved,
  formOf,
  pageAsked,
} from '@yaks/connections/connections-page'
import { writes } from '@yaks/member'
import { personRows, visitDay, visitsRows } from './side.ts'
import { countsSpace, daySpace } from '@yaks/dashboard/visit-counts'
import { sideApps } from '@yaks/dashboard/side-rows'
import {
  offersQuery,
  spaceLine,
  spaceWrite,
  suggestedSpace,
} from '@yaks/dashboard/space-pages'
import {
  offersFor,
  spaceApply,
  spaceRows,
  suggestedRows,
} from './space-pages.ts'
import { listRows, listsSpace } from '@yaks/operator/operator-lists'
import { REACH, TAB_PERSON } from '@yaks/dashboard/page-graph'
import { whole } from '@yaks/query'
import { CallError, refused as toolRefused } from '@yaks/tools/errors'
import { workerUpgrade } from '@yaks/workerd'
import { inReach } from './declared.ts'
import {
  builderOf,
  carried,
  seated,
  settingsAt,
  SPACE,
  storeApply,
  storeQuery,
} from './build-door.ts'
import { choicesFor } from './operator-settings.ts'
import { caught, defect, filed } from '@yaks/workerd/defects'
import {
  type Directory,
  directoryAt,
  type Seat,
  url as appUrl,
} from './directory.ts'
import type { Role } from '@yaks/platform/directory-types'
import { fetchOf } from '@yaks/store/door'
import {
  caller as callerVersion,
  newer,
  versionOf,
} from '@yaks/workerd/worker-version'
import { storeOf } from './speaks.ts'
import { jittered, opaque, unserved } from '@yaks/durable-object/resets'
import { within } from '@yaks/fp'
import type { Env } from './env.ts'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { rereading, socketsOf } from '@yaks/store/store-sockets'
import { type Reach, read, watch } from './reach.ts'
import { reachWrite } from './agent.ts'
import { admin, inAppRows } from './tool.ts'
import type { Who } from '@yaks/platform/caller'
import { nobody, vouched } from '@yaks/platform/caller'
import type { Clock } from '@yaks/workerd/timing'
import { updatesDesk } from './updates.ts'
import {
  acting,
  updatesApply,
  waitingRows,
} from '@yaks/dashboard/updates-across'
import { accountWrites } from '@yaks/friends/account-writes'
import { accountApply } from './account-writes.ts'
import { reachedApply } from './reached-writes.ts'
import { peopleWrites } from '@yaks/member/people-rows'
import { peopleApply } from './people-writes.ts'
import { connecting, connectionsRow } from './connections.ts'
import { pageOf } from '@yaks/connections/connection-reads'

let TAGS = { request: 'reach door' }

// What a page graph's socket says of its tab (@yaks/notify `tabSaid`), none
// for any other message.
let tabOf = (data: unknown): Tab | undefined => {
  if (typeof data != 'string') return
  try {
    return tabSaid(JSON.parse(data))
  } catch { /* not a tab's say */ }
}

// A refusal as @yaks/api says one, at its status; a failure is reported and
// said as 503, which the page's sync tries again.
let refused = (e: unknown): Response => {
  if (e instanceof CallError) {
    return Response.json({
      error: e.code,
      message: e.message,
      ...e.ask ? { ask: e.ask } : {},
    }, {
      status: toolRefused(e).status,
    })
  }
  let code = (e as { status?: number } | null)?.status ?? status(e)
  if (code >= 400 && code < 500) {
    return Response.json(refusal(e), { status: code })
  }
  caught(e, TAGS)
  return new Response(null, { status: 503 })
}

// What the door and its socket read for `who`, signed in as `person`.
let reading = (env: Env, dir: Directory, who: Who, person: string) => {
  let caller = { env, dir, person }
  let reach = async (): Promise<Reach[]> =>
    (await inReach(caller)).map((r) => ({
      ...r,
      who: { ...r.who, ...who.via ? { via: who.via } : {} },
    }))
  // The person's seat in the space `eid` names when `keeps` its role, or the
  // platform admin's standing there as an owner without one (tool.ts
  // `roleIn`): support acts on a person's space without joining it.
  let standing = async (eid: string, keeps: (role: Role) => boolean) => {
    let seat = (await dir.seated(person)).find((s) =>
      s.space.eid == eid && !s.space.trashed && keeps(s.role)
    )
    if (seat || !await admin({ dir, person })) return seat
    let space = await dir.at(eid)
    return space && !space.trashed
      ? { space, role: 'owner' as Role, administrative: true }
      : undefined
  }
  // The person's seat in the space a cards line asks about, when it lets
  // them write there: none, and the line is answered with nothing.
  let seatIn = (eid: string) => standing(eid, writes)
  // The Operator's settings in the space of `seat`, after writing `set`
  // there, when given, as its settings page's row.
  let settingsOf = async (
    seat: NonNullable<Awaited<ReturnType<typeof seatIn>>>,
    set?: Parameters<typeof settingsAt>[3],
  ) => {
    let now = await settingsAt(
      env,
      seat.space,
      { ...who, role: seat.role },
      set,
    )
    return settingsRow(seat.space.eid, await choicesFor(env, now))
  }
  // Visits, which no store holds: the space a visits line asks of, and its
  // rows, read of the apps there the person may open.
  let visitsOf = (line: string) => {
    let counted = countsSpace(line)
    if (counted != undefined) {
      let { space, bots } = counted
      return {
        space,
        read: async () =>
          (await visitsRows(env, dir, person, space, bots)).counts,
      }
    }
    let day = daySpace(line)
    if (day != undefined) {
      return { space: day, read: () => visitDay(env, dir, person, day) }
    }
  }
  let repairsOf = async (eid: string) => {
    let seat = await seatIn(eid)
    if (!seat) return []
    let messages = await repairStatus(env, seat.space, {
      ...who,
      person,
      role: seat.role,
    })
    return repairRows(person, eid, messages)
  }
  // What the door reads as the page asks, once: what no store holds.
  let once = (line: string) =>
    // Older Apps tabs still ask for diagnostics. Return no rows.
    line.startsWith('.appBroken.space=') || offersQuery(line) != undefined ||
    suggestedSpace(line) != undefined || listsSpace(line) != undefined
  let readOnce = async (line: string): Promise<Bundle[]> => {
    let query = offersQuery(line)
    if (query != undefined) return await offersFor(env, query)
    let suggesting = suggestedSpace(line)
    if (suggesting != undefined) {
      return await suggestedRows(env, dir, person, suggesting)
    }
    let listing = listsSpace(line)
    if (listing != undefined) {
      if (!await seatIn(listing)) return []
      let { listsOf } = await import('./operator-lists.ts')
      let { lists } = await listsOf(env, person, listing)
      return listRows(person, listing, lists)
    }
    return []
  }
  // The person's seat in the space a Connections line asks about, when they
  // own it: the page is its owners' alone (apps.ts `manage`).
  let owning = (eid: string) => standing(eid, (role) => role == 'owner')
  // The Connections page of the space `seat` is in, as `ask` asks it.
  let connectionsAt = async (
    seat: NonNullable<Awaited<ReturnType<typeof owning>>>,
    ask: string,
  ) => [
    await connectionsRow(
      env,
      dir,
      { ...who, person, role: seat.role },
      seat.space,
      ask,
    ),
  ]
  return {
    caller,
    reach,
    seatIn,
    settingsOf,
    visitsOf,
    repairsOf,
    once,
    readOnce,
    owning,
    connectionsAt,
  }
}

let signIn = () =>
  Response.json(
    { error: 'Unauthorized', message: 'Sign in again.' },
    { status: 401 },
  )

/** Who a page graph's socket is for, as the kernel read the browser's
 * session, said to the object that holds the socket (`pageGraph`) as JSON, so
 * all of it travels. The kernel carries the upgrade with none of the
 * browser's own `x-yak-` words (build-door.ts `carried`). */
export let WHO = 'x-yak-who'

// How long a tab's socket waits for its person's object. The page gives up a
// handshake after 10 s (@yaks/sync `quiet`), so the kernel must answer sooner.
let HELD_WAIT = 5_000

// How an object on older code than the kernel's declines a tab's socket.
let OLDER = 409

// The object holding a person's sockets for the deploy `env` runs. A busy
// object keeps its code for up to 30 minutes after a deploy (wrangler.toml
// `code_update_strategy`), and one holding sockets is always busy, so each
// deploy's tabs meet an object of their own: a line a new page watches never
// reaches code that does not know it (T-6182). Tabs already open stay where
// they are until they next connect.
let holderOf = (env: Env, person: string): string => {
  let id = env.CF_VERSION_METADATA?.id
  return id ? `${person}/${id}` : person
}

// A socket answered after the kernel took the tab itself: nobody reads it.
let unheard = async (answer: Response) => {
  let socket = (answer as {
    webSocket?: { accept(): void; close?(code: number, why: string): void }
  }).webSocket
  if (!socket) return await answer.body?.cancel()
  socket.accept()
  socket.close?.(1000, 'answered elsewhere')
}

// The tab's socket, held by its person's object. The runtime can refuse calls
// into one object for a minute or leave them waiting (bug e1871a99), while the
// stores behind the page answer. The object keeps nothing but its sockets, so
// the kernel then holds this one itself; when Cloudflare sheds it, the page
// connects again, by then to the object. It holds the socket too when a new
// object started on the code before this deploy (`OLDER`), which Cloudflare
// moves on within seconds: nothing failed, so nothing is reported.
let socketHeld = async (
  env: Env,
  person: string,
  make: () => Request,
): Promise<Response> => {
  let left = false
  let asked = fetchOf(
    env.PAGE_GRAPH,
    holderOf(env, person),
    jittered(env.CLOCK),
  )(() => {
    // Ends the resends of a call nobody waits for.
    if (left) throw new Error('the kernel holds this socket')
    return make()
  })
  let failure: unknown
  try {
    let answer = await within(asked, HELD_WAIT, env.CLOCK)
    if (answer?.status == OLDER) return await pageGraph(env).fetch(make())
    if (answer) return answer
    asked.then(unheard).catch(() => {})
  } catch (e) {
    if (!unserved(e) && !opaque(e)) throw e
    failure = e
  }
  left = true
  filed(
    new Error(
      'A page graph object did not take a socket; the kernel holds it',
      {
        cause: failure,
      },
    ),
    TAGS,
    { level: 'warning' },
  )
  return await pageGraph(env).fetch(make())
}

/** The page graph's door for `who`, signed in with the browser's session. */
export let reachDoor = async (
  req: Request,
  env: Env,
  dir: Directory,
  who: Who,
  c: Clock,
  reopen?: () => Directory,
): Promise<Response> => {
  let url = new URL(req.url)
  let door = url.pathname.slice(REACH.length)
  let { person } = who
  // A tab drawn for someone else than the browser is now signed in as.
  let tab = req.headers.get(TAB_PERSON) ?? url.searchParams.get(TAB_PERSON)
  if (!person || (tab && tab != person)) return signIn()
  let {
    caller,
    reach,
    seatIn,
    settingsOf,
    visitsOf,
    repairsOf,
    once,
    readOnce,
    owning,
    connectionsAt,
  } = reading(env, dir, who, person)
  try {
    // The tab's socket is held by its person's object, not by this
    // invocation: Cloudflare sheds a stateless one held for minutes, and
    // every shed dropped the tab's whole page graph (T-4523).
    if (door == '/ws' && upgrading(req)) {
      return await socketHeld(env, person, () => {
        let out = carried(req.url, req)
        out.headers.set(WHO, encodeURIComponent(JSON.stringify(who)))
        return out
      })
    }
    if (door == DRAFT_PREVIEW && req.method == 'GET') {
      let [{ previewDraft }, { draftActing }] = await Promise.all([
        import('@yaks/release/draft-actions'),
        import('./app-draft-door.ts'),
      ])
      return await previewDraft(
        draftActing({ ...caller, reopen }, req),
        url.searchParams,
      )
    }
    if (door == ACTIVITY_LINK && req.method == 'GET') {
      let absent = () =>
        new Response(null, {
          status: 404,
          headers: { 'cache-control': 'private, no-store' },
        })
      let id = url.searchParams.get('call')
      let link = id && env.WIRE ? await activityCall(env, person, id) : null
      if (!link) return absent()
      let go = (location: string) =>
        new Response(null, {
          status: 303,
          headers: { location, 'cache-control': 'private, no-store' },
        })
      if ('id' in link) {
        let target = await dir.appAt(link.id)
        if (!target) return absent()
        try {
          let { space, app } = await inAppRows(caller, {
            space: target.space.eid,
            app: target.app.eid,
          })
          return go(
            app.version
              ? appUrl(space, app, env)
              : `${chatPath(space.slug)}?app=${encodeURIComponent(app.slug)}`,
          )
        } catch (error) {
          if (error instanceof CallError) return absent()
          throw error
        }
      }
      let seat = await seatIn(link.space)
      if (!seat) return absent()
      // The chat page answers 404 for a conversation that is not theirs.
      return go(chatPath(seat.space.slug, link.task))
    }
    if (door == '/query' && req.method == 'GET') {
      let q = new URL(req.url).searchParams
      let line = q.get('q') ?? ''
      let repairs = repairsSpace(line)
      if (repairs != undefined) return Response.json(await repairsOf(repairs))
      let theirs = fixesSpace(line) ?? cardsSpace(line) ??
        matchesAsked(line)?.space
      if (theirs != undefined) {
        let seat = await seatIn(theirs)
        return Response.json(
          seat
            ? await storeQuery(
              env,
              seat.space,
              { ...who, role: seat.role },
              line,
            )
            : [],
        )
      }
      let visits = visitsOf(line)
      if (visits) return Response.json(await visits.read())
      if (once(line)) return Response.json(await readOnce(line))
      if (line == AGENTS) {
        return Response.json(await agentsIn(env, dir, person))
      }
      let paid = paymentPart(line)
      if (paid && paid.part != 'allowances') {
        let space = await ownedSpace(dir, person, paid.space)
        return Response.json(
          space ? await paymentRead(env, dir, space, paid.part, person) : [],
        )
      }
      let app = makingApp(line)
      if (app != undefined) {
        return Response.json(await making(env, dir, who, app))
      }
      let page = pageAsked(line)
      if (page) {
        let seat = await owning(page.space)
        if (!seat) return Response.json([])
        return Response.json(await connectionsAt(seat, page.ask))
      }
      let named = settingsSpace(line)
      if (named != undefined) {
        let seat = await seatIn(named)
        if (!seat) return Response.json([])
        return Response.json([await settingsOf(seat)])
      }
      if (spaceLine(line)) {
        return Response.json(await spaceRows(env, dir, person, line))
      }
      if (line != UPDATE_WAITING && personLine(line)) {
        return Response.json(await personRows(dir, person, line, env))
      }
      if (line == UPDATE_WAITING) {
        return Response.json(
          await waitingRows(updatesDesk(env, dir), { ...who, person }),
        )
      }
      return Response.json(
        await read(
          env,
          await reach(),
          whole(line),
          q.get('live') == '1',
        ),
      )
    }
    if (door == '/apply' && req.method == 'POST') {
      let bundles = await req.json() as Bundle[]
      if (bundles.length == 1 && bundles[0].appDraftAct) {
        let [{ actOnDraft }, { draftActing }] = await Promise.all([
          import('@yaks/release/draft-actions'),
          import('./app-draft-door.ts'),
        ])
        return Response.json(
          await actOnDraft(
            draftActing({ ...caller, reopen, clock: c }, req),
            bundles[0],
          ),
        )
      }
      let agent = disconnecting(bundles)
      if (agent != undefined) {
        return Response.json(
          await disconnected(env, dir, person, bundles[0], agent),
        )
      }
      let drafted = operatorWrite(bundles)
      if (drafted) {
        let seat = await seatIn(drafted.space)
        if (!seat) {
          return Response.json(
            { error: 'Forbidden', message: 'You do not write in that space.' },
            { status: 403 },
          )
        }
        return await builderOf(env, drafted.space)(() =>
          new Request('https://builder/api/apply', {
            method: 'POST',
            headers: {
              ...vouched(who),
              [SPACE]: drafted.space,
              'content-type': 'application/json',
            },
            body: JSON.stringify(drafted.bundles),
          })
        )
      }
      let paying = paymentWrite(bundles)
      if (paying) {
        let space = await ownedSpace(dir, person, paying.space)
        if (!space) {
          return Response.json(
            { error: 'Forbidden', message: 'Only the space’s owner may.' },
            { status: 403 },
          )
        }
        return Response.json(
          await paymentApply(paying.act, env, req, dir, space, person),
        )
      }
      // A step of a space's setup done from its pane, as its owner.
      let step = needWrite(bundles)
      if (step) {
        let space = await ownedSpace(dir, person, step.space)
        if (!space) {
          return Response.json(
            { error: 'Forbidden', message: 'Only the space’s owner may.' },
            { status: 403 },
          )
        }
        let asOwner = { 'x-yak-person': person }
        await needDo(
          {
            read: (q) => dir.read(q),
            mark: (need, done) =>
              dir.stamp(
                { entities: [{ entity: { eid: need }, done }] },
                asOwner,
              ),
            lend: (borrower) =>
              shareDonationAccount(env, dir, space, person, {
                borrower,
                withdraw: false,
              }),
          },
          space.eid,
          person,
          step.need,
        )
        return Response.json(bundles)
      }
      let setting = settingsWrite(bundles)
      if (setting) {
        let seat = await seatIn(setting.space)
        if (!seat) {
          return Response.json(
            { error: 'Forbidden', message: 'You do not write in that space.' },
            { status: 403 },
          )
        }
        let [{ checked }, voices] = await Promise.all([
          import('@yaks/operator/operator-persona'),
          import('@yaks/speech/choices'),
        ])
        return Response.json([
          await settingsOf(seat, checked(setting.set, voices)),
        ])
      }
      // A suggestion dismissed on a space's Dashboard, kept for good on the
      // person's row; the page graph holds the dismissal it wrote.
      let dismissed = dismissing(bundles)
      if (dismissed) {
        let seat = await seatIn(dismissed.space)
        if (!seat) {
          return Response.json(
            { error: 'Forbidden', message: 'You do not write in that space.' },
            { status: 403 },
          )
        }
        await dir.dismiss(person, dismissed.space, dismissed.name)
        return Response.json(bundles)
      }
      // A pick on the Matches page, made as the person, answered with the
      // round as it then stands.
      let picked = pickOf(bundles)
      if (picked) {
        let seat = await seatIn(picked.space)
        if (!seat) {
          return Response.json(
            { error: 'Forbidden', message: 'You do not write in that space.' },
            { status: 403 },
          )
        }
        return Response.json(
          await storeApply(
            env,
            seat.space,
            { ...who, role: seat.role },
            bundles,
          ),
        )
      }
      let space = spaceWrite(bundles)
      if (space) {
        return Response.json(
          await spaceApply(bundles, env, dir, who, person, space),
        )
      }
      let act = actOf(bundles)
      if (act) {
        let seat = await owning(act.space)
        if (!seat) {
          return Response.json(
            {
              error: 'Forbidden',
              message: 'Only this space’s owner can change its connections.',
            },
            { status: 403 },
          )
        }
        // The press, as the page's own post would make it: at the page's
        // address, so what it asks (the testing integrations it names) is
        // what a sign-in comes back to.
        let at = new URL(pageOf(env, seat.space.slug))
        at.search = new URL(act.page || '/', at).search
        let said = await connecting(
          new Request(at, { method: 'POST' }),
          env,
          seat.space,
          { ...who, role: seat.role },
          formOf(act.form),
          c,
        )
        if (said instanceof Response) {
          return Response.json([
            actedRow(act.eid, { go: said.headers.get('location') ?? at.href }),
          ])
        }
        if (said.no) throw new CallError('arguments', said.say)
        // Nothing moved yet: a passkey has to sign it first.
        if (said.passkey) {
          return Response.json([actedRow(act.eid, { passkey: said.passkey })])
        }
        return Response.json([
          actedRow(act.eid, { say: said.say }),
          ...await c.time(
            'connections_readback',
            () => connectionsAt(seat, askOf(at.searchParams)),
          ),
        ])
      }
      if (reachedWrites(bundles)) {
        return Response.json(
          await reachedApply(bundles, env, dir, who, person),
        )
      }
      if (peopleWrites(bundles)) {
        return Response.json(
          await peopleApply(bundles, env, dir, { ...who, person }),
        )
      }
      if (acting(bundles)) {
        return await updatesApply(
          updatesDesk(env, dir),
          bundles,
          person,
          who.until,
          c,
        )
      }
      if (accountWrites(bundles)) {
        return Response.json(await accountApply(bundles, env, dir, person))
      }
      let key = req.headers.get(IDEMPOTENCY)
      return Response.json(
        await reachWrite(
          caller,
          await reach(),
          bundles,
          false,
          key ? { [IDEMPOTENCY]: key } : {},
        ),
      )
    }
    return Response.json(
      { error: 'NotFound', message: `No ${door} here` },
      { status: 404 },
    )
  } catch (e) {
    return refused(e)
  }
}

// The tab's socket for `who`, signed in as `person`, as its person's object
// holds it (`pageGraph`): each line the page graph watches, across every
// store the person reaches, on the one socket.
let socketFor = (
  req: Request,
  env: Env,
  dir: Directory,
  who: Who,
  person: string,
): Response => {
  let url = new URL(req.url)
  let {
    reach,
    seatIn,
    visitsOf,
    repairsOf,
    once,
    readOnce,
    owning,
    connectionsAt,
  } = reading(env, dir, who, person)
  let stores: Promise<Reach[]> | undefined
  // The tab's lines at one store share one socket there: the directory
  // and each space's Operator see a socket per tab, not per line.
  let watching = socketsOf()
  let { socket, response } = workerUpgrade(req)
  // Where the tab is (@yaks/notify/tab), as the page graph last said it,
  // said on to each Operator whose conversation the tab watches, which
  // keeps it as the person's whereabouts there (build.ts).
  let tab: Tab | undefined
  let sayers = new Set<(tab: Tab) => void>()
  socket.addEventListener('message', (e) => {
    let said = tabOf(e.data)
    if (!said) return
    tab = said
    for (let say of sayers) say(said)
  })
  // Each socket that says the tab is told only what changed of it: the
  // friends watch's directory socket (on every framed page) and each
  // Operator's conversation alike hear its visibility, focus or idle
  // moving, never the same tab said again.
  let sayTab = (say: (frame: unknown) => void, keepWarm = false) => {
    let last: Tab | undefined
    let warmth = keepWarm ? warmTalk(say, env.CLOCK) : undefined
    let told = (next: Tab) => {
      if (
        next.visible == last?.visible && next.focused == last.focused &&
        next.idle == last.idle
      ) {
        return
      }
      last = next
      warmth?.show(next)
      say({ tab: next })
    }
    if (tab) told(tab)
    sayers.add(told)
    return () => {
      warmth?.close()
      sayers.delete(told)
    }
  }
  // A line the space's Operator store answers of the person, on the
  // tab's socket there, opened with the seat read here: the object takes
  // the kernel's word for it (build-door.ts `seated`), so a socket that
  // opens again, as every tab's does when the object takes new code,
  // costs the directory nothing. One the object closed because the seat
  // moved opens again with the seat read anew, and not at all once it is
  // gone. A space they do not write in is answered with nothing.
  let operating = (
    space: string,
    line: string,
    sink: (frame: Kept) => void,
    saying?: (say: (frame: unknown) => void) => () => void,
  ) => {
    let closed = false
    let stop: (() => void) | undefined
    seatIn(space).then((seat) => {
      if (closed) return
      if (!seat) return sink({ bundles: [], reset: true })
      let ask = builderOf(env, space)
      let held = (seat: Pick<Seat, 'space' | 'role'>) =>
        seated(seat.space, { ...who, role: seat.role })
      stop = watching(
        doorOf((req) => ask(() => req)),
        seat.space.slug,
        line,
        sink,
        held(seat),
        '/api/waiting/ws',
        saying,
        async () => {
          let now = await seatIn(space)
          return now && held(now)
        },
      )
    }, (error) => closed || sink({ refused: error }))
    return () => {
      closed = true
      stop?.()
    }
  }
  attach(
    watched({
      watch: (line, sink) => {
        if (line == ACTIVITY_LINE) {
          if (!env.WIRE || req.headers.get('origin') != url.origin) {
            sink({ bundles: [], reset: true })
            return () => {}
          }
          let ask = wireOf(env, person)
          return watching(
            doorOf((req) => ask(() => req)),
            'connected activity',
            line,
            sink,
            {},
            ACTIVITY_WS,
          )
        }
        // A read of the person the directory answers live.
        let personal = (emit: (frame: Kept) => void, of = line) =>
          watching(
            meta(env).door ?? storeOf(env.STORE, DIRECTORY),
            'directory',
            of,
            emit,
            {
              ...vouched(who),
              ...KERNEL,
              ...of == FRIENDS ? { [PAGE_PRESENCE]: '1' } : {},
            },
            '/person/ws',
            of == FRIENDS ? sayTab : undefined,
          )
        // What no store holds of a space's payments, read again each
        // time the directory says its row moved.
        let paid = paymentPart(line)
        if (paid && paid.part != 'allowances') {
          let { part, space: eid } = paid
          let asked = 0
          return personal((frame) => {
            if (frame.refused) return sink(frame)
            let mine = ++asked
            let row = frame.bundles?.find((b) => b.paymentAccount)
            ownedSpace(dir, person, eid).then(async (space) =>
              space && row
                ? await paymentRead(
                  env,
                  dir,
                  {
                    ...space,
                    ...row.paymentAccount as Partial<typeof space>,
                  },
                  part,
                  person,
                  row.donations as Parameters<typeof paymentRead>[5],
                )
                : []
            ).then(
              (bundles) => mine == asked && sink({ bundles, reset: true }),
              (error) => mine == asked && sink({ refused: error }),
            )
          })
        }
        if (line != UPDATE_WAITING && personLine(line)) {
          return personal(sink)
        }
        if (once(line)) {
          let closed = false
          readOnce(line).then(
            (bundles) => closed || sink({ bundles, reset: true }),
            (error) => closed || sink({ refused: error }),
          )
          return () => {
            closed = true
          }
        }
        // The tracker knows which problems this person encountered. A repair
        // starting or finishing in the Operator store refreshes the message.
        let repairs = repairsSpace(line)
        if (repairs != undefined) {
          return rereading(
            () => repairsOf(repairs),
            (moved) => operating(repairs, line, moved),
            sink,
          )
        }
        // The person's agents, which no store holds: read again each
        // time the directory says their grants moved.
        if (line == AGENTS) {
          return rereading(
            () => agentsIn(env, dir, person),
            (moved) => personal(moved, GRANTS),
            sink,
          )
        }
        // What an app beside the chat is made of, read again as it moves.
        let app = makingApp(line)
        if (app != undefined) return watchMaking(env, dir, who, app, sink)
        if (line == UPDATE_WAITING) {
          return watchWaiting(
            personal,
            (seat) => (emit) => operating(waitingFrom(seat).space, line, emit),
            sink,
          )
        }
        // Visits, which no store holds: read again whole each time the
        // space's apps move, the latest read the one that stands.
        let visits = visitsOf(line)
        if (visits) {
          let asked = 0
          let stop = personal((frame) => {
            if (frame.refused) return sink(frame)
            let mine = ++asked
            let latest = () => mine == asked
            visits.read().then(
              (rows) => latest() && sink({ bundles: rows, reset: true }),
              (refused) => latest() && sink({ refused }),
            )
          }, sideApps(visits.space))
          return () => {
            asked = NaN
            stop()
          }
        }
        // The Connections page, which no store answers: read again
        // whole each time the directory says it moved, as a read of the
        // person (`connectionsMoved`): the space's connections and the
        // person's, the links its apps call out through, its apps, and
        // the person's MCP servers.
        let page = pageAsked(line)
        if (page) {
          let closed = false
          let stop: (() => void) | undefined
          owning(page.space).then((seat) => {
            if (closed) return
            if (!seat) return sink({ bundles: [], reset: true })
            stop = rereading(
              () => connectionsAt(seat, page.ask),
              (moved) => personal(moved, connectionsMoved(seat.space.eid)),
              sink,
            )
          }, (error) => closed || sink({ refused: error }))
          return () => {
            closed = true
            stop?.()
          }
        }
        // What the space's Operator store answers of the person; a
        // conversation of theirs there carries where the tab is.
        let talk = talkAsked(line)
        let operator = cardsSpace(line) ?? draftsSpace(line) ??
          settingsSpace(line) ?? matchesAsked(line)?.space ??
          fixesSpace(line) ?? talk?.space
        if (operator != undefined) {
          return operating(
            operator,
            line,
            sink,
            talk && ((say) => sayTab(say, true)),
          )
        }
        // Every line a tab watches is yaks.app's own page code, never a
        // customer's, so one its stores refuse is the platform's bug: filed
        // here, not left to each store to file as its own app's.
        let told = (frame: Kept) => {
          if ('refused' in frame) {
            defect(frame.refused, { ...TAGS, request: `reach watch ${line}` })
          }
          sink(frame)
        }
        let closed = false
        let stop: (() => void) | undefined
        ;(stores ??= reach()).then((members) => {
          if (!closed) stop = watch(env, members, line, told)
        }, (error) => {
          stores = undefined
          if (!closed) sink({ refused: error })
        })
        return () => {
          closed = true
          stop?.()
        }
      },
      tags: TAGS,
    }),
    socket,
  )
  return response
}

/** The object a person's page graph sockets are held in, one per person and
 * deploy (`holderOf`, facets/kernel-worker.ts `PageGraph`): the kernel signs
 * the tab in and hands its upgrade here with who it is for (`reachDoor`), and
 * the object answers the 101 and holds the socket and every socket it opens on
 * for the tab's life. On code older than the kernel's it declines (`OLDER`).
 * Only the kernel reaches it. */
export let pageGraph = (env: Env) => ({
  fetch: (req: Request): Promise<Response> => {
    let said = req.headers.get(WHO)
    let who = said ? JSON.parse(decodeURIComponent(said)) as Who : nobody
    if (!who.person || !upgrading(req)) return Promise.resolve(signIn())
    let mine = versionOf(env.CF_VERSION_METADATA)
    if (newer(callerVersion(req.headers), mine)) {
      return Promise.resolve(new Response(null, { status: OLDER }))
    }
    try {
      return Promise.resolve(
        socketFor(req, env, directoryAt(env, env), who, who.person),
      )
    } catch (e) {
      return Promise.resolve(refused(e))
    }
  },
})
