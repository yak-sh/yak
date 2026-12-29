/**
 * The page graph's door (D-475). A signed-in tab keeps one @yaks/client
 * (@yaks/client `shared`), and this is its server: @yaks/api's `/query`,
 * `/apply` and `/ws` under REACH, answered across every store the person
 * reaches (@yaks/store/store-reach), as the browser's own session. A read is the reach's one
 * answer, a write is the agent door's (@yaks/store/store-composition `reachWrite`, `$app` and all),
 * and a watch is the reach's live watch, each subscription on the tab's one
 * socket. That socket is held by its person's object for this deploy
 * (`pageGraph`), since Cloudflare sheds a kernel invocation held for long; the
 * kernel holds it only while the runtime cannot reach that object, or runs it
 * on an older deploy's code (`socketHeld`).
 *
 * The person's side (@yaks/dashboard/side-rows) and their Updates badges are
 * reads of the person the directory answers, live on its `/person/ws`; their
 * Updates cards and drafts in a space (@yaks/dashboard/offer-rows,
 * operator-drafts) are the space's Operator store's, live on its
 * `/api/waiting/ws`, and a write of drafts goes to that store. Their
 * conversation with that Operator (@yaks/operator/operator-talk) is its
 * store's too, and the tab's whereabouts are said on to it. A space's
 * visits (@yaks/dashboard/visit-counts) are in no store: they are read from
 * Cloudflare's analytics here, again each time the space's apps move.
 *
 * Domain search offers and suggestions, and the lists a person's servers
 * offer their Operator page, are read as the page asks, and
 * a watch of either is answered once. The person's agents are read
 * from their grants, and again each time the directory says those moved
 * (@yaks/dashboard/agents `GRANTS`).
 *
 * A space's Settings, Domains and Trash pages (@yaks/dashboard/space-pages)
 * are reads of its owner the directory answers too.
 *
 * A space's plan card, where it stands with selling and whom it is billed to
 * (@yaks/selling/payment-rows) no store holds: each is read of the space and
 * its payment provider (@yaks/selling/payment-reads), and read again whenever the
 * directory says the space's row moved. Its owner's acts on them are done
 * here as them.
 *
 * What an app beside the chat is made of (@yaks/operator/app-canvas) is no
 * store's: it is read here (./canvas-read.ts), and read again as the rows it is
 * read from move.
 *
 * Some writes are not rows: an Updates card's action (@yaks/dashboard/updates-across `acting`),
 * the person's own account, messages and friend asks (@yaks/friends/account-writes),
 * who is in a space they own (@yaks/member/people-writes), and what they change of a
 * space they own (@yaks/directory/space-page-rows), are done here and answered with what they
 * came to, the way the page graph shows each at once and the server confirms
 * it.
 *
 * @module
 */
import { ownedSpace } from '@yaks/billing/plan-reads'
import { needDo, needWrite } from '@yaks/connections/blockers'
import { pageOf } from '@yaks/connections/connection-reads'
import {
  actedRow,
  actOf,
  askOf,
  formOf,
  pageAsked,
} from '@yaks/connections/connections-page'
import { ACTIVITY_LINK } from '@yaks/connector/connected-activity'
import { activityCall } from '@yaks/connector/person-wire'
import { AGENTS, disconnecting } from '@yaks/dashboard/agents'
import { dismissing, fixesSpace } from '@yaks/dashboard/dashboard'
import { REACH, TAB_PERSON } from '@yaks/dashboard/page-graph'
import { repairsSpace } from '@yaks/dashboard/space-apps'
import { spaceLine, spaceWrite } from '@yaks/dashboard/space-pages'
import { cardsSpace } from '@yaks/dashboard/update-rows'
import { UPDATE_WAITING } from '@yaks/dashboard/update-waiting'
import {
  acting,
  updatesApply,
  waitingRows,
} from '@yaks/dashboard/updates-across'
import { personLine } from '@yaks/directory/person-lines'
import { IDEMPOTENCY } from '@yaks/durable-object/door'
import { jittered, opaque, unserved } from '@yaks/durable-object/resets'
import { within } from '@yaks/fp'
import { accountWrites } from '@yaks/friends/account-writes'
import type { Bundle } from '@yaks/graph'
import { peopleWrites } from '@yaks/member/people-rows'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import { appUrl } from '@yaks/platform/host'
import { chatPath, DRAFT_PREVIEW, upgrading } from '@yaks/platform/routes'
import { whole } from '@yaks/query'
import { paymentPart, paymentWrite } from '@yaks/selling/payment-rows'
import { fetchOf } from '@yaks/store/door'
import { CallError } from '@yaks/tools/errors'
import { filed } from '@yaks/workerd/defects'
import type { Clock } from '@yaks/workerd/timing'
import { makingApp } from './app-canvas.ts'
import { appPartAsked } from './operator-part.ts'
import { operatorWrite } from './operator-drafts.ts'
import { carried } from './operator-kernel-marks.ts'
import { matchesAsked, pickOf } from './operator-matches.ts'
import { SPACE } from './operator-seat.ts'
import {
  reachedWrites,
  settingsSpace,
  settingsWrite,
} from './operator-settings.ts'
import {
  type PageEnv,
  type PageHost,
  pageReads,
  refused,
  signIn,
  TAGS,
} from './page-graph-reads.ts'
import { OLDER, pageSocket, WHO } from './page-graph-socket.ts'

// How long a tab's socket waits for its person's object. The page gives up a
// handshake after 10 s (@yaks/sync `quiet`), so the kernel must answer sooner.
let HELD_WAIT = 5_000

// The object holding a person's sockets for the deploy `env` runs. A busy
// object keeps its code for up to 30 minutes after a deploy (wrangler.toml
// `code_update_strategy`), and one holding sockets is always busy, so each
// deploy's tabs meet an object of their own: a line a new page watches never
// reaches code that does not know it (T-6182). Tabs already open stay where
// they are until they next connect.
let holderOf = (env: PageEnv, person: string): string => {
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

/** The page graph's door and the object holding its sockets, over what a host
 * lends. */
export let pageDoors = <E extends PageEnv>(host: PageHost<E>): {
  reachDoor: (
    req: Request,
    env: E,
    dir: Directory,
    who: Who,
    c: Clock,
    reopen?: () => Directory,
  ) => Promise<Response>
  pageGraph: (env: E) => { fetch: (req: Request) => Promise<Response> }
} => {
  let reading = pageReads(host)
  let pageGraph = pageSocket(host)

  // The tab's socket, held by its person's object. The runtime can refuse calls
  // into one object for a minute or leave them waiting (bug e1871a99), while the
  // stores behind the page answer. The object keeps nothing but its sockets, so
  // the kernel then holds this one itself; when Cloudflare sheds it, the page
  // connects again, by then to the object. It holds the socket too when a new
  // object started on the code before this deploy (`OLDER`), which Cloudflare
  // moves on within seconds: nothing failed, so nothing is reported.
  let socketHeld = async (
    env: E,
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
  let reachDoor = async (
    req: Request,
    env: E,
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
        let [{ previewDraft }, member] = await Promise.all([
          import('@yaks/release/draft-actions'),
          host.draftActing({ ...caller, reopen }, req),
        ])
        return await previewDraft(
          member,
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
            let { space, app } = await host.inAppRows(caller, {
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
        // An app's rows a reply's part shows (./operator-part.ts), read from
        // that app's store with the standing the person has there; one they
        // may not read is refused as any read of it is.
        let rows = appPartAsked(line)
        if (rows) {
          let at = await host.inAppRows(caller, {
            space: rows.space,
            app: rows.app,
          })
          return Response.json(
            await host.read(
              env,
              [{ space: at.space, app: at.app, who: at.who }],
              whole(rows.query),
            ),
          )
        }
        let repairs = repairsSpace(line)
        if (repairs != undefined) return Response.json(await repairsOf(repairs))
        let theirs = fixesSpace(line) ?? cardsSpace(line) ??
          matchesAsked(line)?.space
        if (theirs != undefined) {
          let seat = await seatIn(theirs)
          return Response.json(
            seat
              ? await host.storeQuery(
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
          return Response.json(await host.agentsIn(env, dir, person))
        }
        let paid = paymentPart(line)
        if (paid && paid.part != 'allowances') {
          let space = await ownedSpace(dir, person, paid.space)
          return Response.json(
            space
              ? await host.paymentRead(env, dir, space, paid.part, person)
              : [],
          )
        }
        let app = makingApp(line)
        if (app != undefined) {
          return Response.json(await host.making(env, dir, who, app))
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
          return Response.json(await host.spaceRows(env, dir, person, line))
        }
        if (line != UPDATE_WAITING && personLine(line)) {
          return Response.json(await host.personRows(dir, person, line, env))
        }
        if (line == UPDATE_WAITING) {
          return Response.json(
            await waitingRows(host.updatesDesk(env, dir), { ...who, person }),
          )
        }
        return Response.json(
          await host.read(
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
          let [{ actOnDraft }, member] = await Promise.all([
            import('@yaks/release/draft-actions'),
            host.draftActing({ ...caller, reopen, clock: c }, req),
          ])
          return Response.json(
            await actOnDraft(
              member,
              bundles[0],
            ),
          )
        }
        let agent = disconnecting(bundles)
        if (agent != undefined) {
          return Response.json(
            await host.disconnected(env, dir, person, bundles[0], agent),
          )
        }
        let drafted = operatorWrite(bundles)
        if (drafted) {
          let seat = await seatIn(drafted.space)
          if (!seat) {
            return Response.json(
              {
                error: 'Forbidden',
                message: 'You do not write in that space.',
              },
              { status: 403 },
            )
          }
          return await host.builderOf(env, drafted.space)(() =>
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
            await host.paymentApply(paying.act, env, req, dir, space, person),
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
                host.shareDonationAccount(env, dir, space, person, {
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
              {
                error: 'Forbidden',
                message: 'You do not write in that space.',
              },
              { status: 403 },
            )
          }
          let [{ checked }, voices] = await Promise.all([
            import('./operator-persona.ts'),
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
              {
                error: 'Forbidden',
                message: 'You do not write in that space.',
              },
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
              {
                error: 'Forbidden',
                message: 'You do not write in that space.',
              },
              { status: 403 },
            )
          }
          return Response.json(
            await host.storeApply(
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
            await host.spaceApply(bundles, env, dir, who, person, space),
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
          let said = await host.connecting(
            new Request(at, { method: 'POST' }),
            env,
            seat.space,
            { ...who, role: seat.role },
            formOf(act.form),
            c,
          )
          if (said instanceof Response) {
            return Response.json([
              actedRow(act.eid, {
                go: said.headers.get('location') ?? at.href,
              }),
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
            await host.reachedApply(bundles, env, dir, who, person),
          )
        }
        if (peopleWrites(bundles)) {
          return Response.json(
            await host.peopleApply(bundles, env, dir, { ...who, person }),
          )
        }
        if (acting(bundles)) {
          return await updatesApply(
            host.updatesDesk(env, dir),
            bundles,
            person,
            who.until,
            c,
          )
        }
        if (accountWrites(bundles)) {
          return Response.json(
            await host.accountApply(bundles, env, dir, person),
          )
        }
        let key = req.headers.get(IDEMPOTENCY)
        return Response.json(
          await host.reachWrite(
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

  return { reachDoor, pageGraph }
}
