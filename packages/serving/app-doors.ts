// The doors under an app's `/api/`, asked in order: feedback, its release
// (./release-doors.ts), the services it calls, its commands, the host's own
// features, taking money, and saving its words. Each feature is the host's; who
// may ask it is judged here. Null for a path none of them serves.
import { FILED } from '@yaks/api/headers'
import type { edited as editedWords } from '@yaks/copy'
import type { Door } from '@yaks/durable-object/door'
import { mint } from '@yaks/graph/identity'
import { writes } from '@yaks/member'
import { appCodes, appReads } from '@yaks/member/app-authority'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { sandboxed } from '@yaks/platform/installs'
import { shownRoot } from '@yaks/platform/routes'
import { CallError } from '@yaks/tools/errors'
import { routes as commandRoutes } from '@yaks/tools/routes'
import { MEMBER } from '@yaks/tracker/refused'
import { carried, fitted, unpacked } from '@yaks/visits/arrival'
import type { Clock } from '@yaks/workerd/timing'
import { type Answer, type Asked, rejection } from './api-answers.ts'
import { editsCopy } from './page-corner.ts'
import type { ReleaseDoor } from './release-doors.ts'

type Run = NonNullable<Parameters<typeof commandRoutes>[0]['command']>
type Edit = NonNullable<ReturnType<typeof editedWords>>

/** What a command answers a page. */
export type Said = { text: string; value: Record<string, unknown> }

/** Where a payment is asked from. */
export type PayAt = {
  space: Space
  app: string
  root: string
  paymentDomain: string
  buyer?: string | null
  via?: string | null
  /** the app as its draft shows it, which takes test payments alone */
  draft?: App
}

/** Taking money for an app. */
export type Selling<E> = {
  giftStatus: (
    env: E,
    space: Space,
    app: App,
    params: URLSearchParams,
  ) => Promise<Response>
  giftRates: (env: E) => Promise<Response>
  covered: (env: E, cents: unknown, monthly?: boolean) => Promise<Response>
  giving: (env: E, at: PayAt, body: unknown) => Promise<Response>
  fundraising: (
    env: E,
    at: { space: Space; app: App; root: string; paymentDomain: string },
    body: unknown,
  ) => Promise<Response>
  buying: (
    env: E,
    at: PayAt & { source?: string; merchant?: boolean; arrived?: string },
    body: unknown,
  ) => Promise<Response>
}

/** Who saves an app's words, and over what. */
export type SaveCtx<E> = {
  env: E
  dir: Directory
  person: string
  clock: Clock
}

type Edition = { locale?: unknown; source?: unknown; version?: unknown }
type Words = Record<string, string | string[]>

/** Saving an app's words. */
export type Saving<E> = {
  /** thrown where the app's own words file does not parse */
  MalformedCopy: abstract new (...args: never[]) => { summary: string }
  snippets: (sent: unknown) => Words
  addLanguage: (
    ctx: SaveCtx<E>,
    space: Space,
    app: App,
    who: Who,
    store: Door,
    sent: { locale?: unknown; source?: unknown },
  ) => Promise<unknown>
  suggested: (
    ctx: SaveCtx<E>,
    space: Space,
    app: App,
    who: Who,
    store: Door,
    req: Request,
    sent: Edition & { key?: unknown; note?: unknown },
  ) => Promise<unknown>
  proposedCopy: (
    ctx: SaveCtx<E>,
    space: Space,
    app: App,
    who: Who,
    sent: Words,
    note: unknown,
    edition?: Edition & { role?: unknown },
  ) => Promise<unknown>
  saved: (
    ctx: SaveCtx<E>,
    space: Space,
    app: App,
    who: Who,
    store: Door,
    sent: Words,
    note: unknown,
    edition?: Edition,
  ) => Promise<unknown>
  undone: (
    ctx: SaveCtx<E>,
    space: Space,
    app: App,
    who: Who,
    store: Door,
    version: unknown,
  ) => Promise<unknown>
}

/** What a host lends an app's doors. `A` is what a command it runs may do. */
export type AppDoorHost<E, A> = {
  release: ReleaseDoor<E>
  /** whether the caller is the app itself */
  itsApp: (who: Who | null, app: App) => boolean
  appStore: (env: E, space: Space, app: App) => Door
  feedback: (
    req: Request,
    env: E,
    dir: Directory,
    from: { person: string | null; app: { space: Space; app: App } },
  ) => Promise<Response>
  service: (
    req: Request,
    env: E,
    dir: Directory,
    source: { space: Space; app: App },
    who: Who,
    path: string,
  ) => Promise<Response>
  /** the commands of sources outside the app, as this person may use them */
  sources: (env: E, dir: Directory, by: {
    person: string | null
    app: { space: Space; app: App; level: Who['role'] }
  }) => Promise<{
    list: (at: string) => Promise<unknown>
    run: (
      at: string,
      name: string,
      args: Record<string, unknown>,
    ) => ReturnType<Run>
  }>
  toolsOf: (
    env: E,
    space: Space,
    app: App,
  ) => Promise<Record<string, { floor?: string }>>
  commandsIn: (
    env: E,
    space: Space,
    app: App,
    who: Who & { reads: boolean },
  ) => Promise<unknown>
  /** what a command may do for this caller, refused where a token does not
   * cover the source `at` names */
  acts: (asked: Asked<E>, at?: string) => A
  commandIn: (
    env: E,
    space: Space,
    app: App,
    who: Who & { reads: boolean },
    name: string,
    args: Record<string, unknown>,
    acts: A,
  ) => Promise<Said>
  /** the host's own features, by the first segment of their path */
  feature: Answer<E>
  selling: () => Promise<Selling<E>>
  showGiving: (asked: Asked<E>, shown: URL) => Promise<Response> | Response
  saving: () => Promise<Saving<E>>
  /** a line describing an edit of the app's words */
  copyNote: (env: E, space: Space, edit: Edit) => Promise<string>
  /** a failure filed as the app's */
  noted: (
    broke: { request: string; message: string; mirror: false },
    at: {
      env: E
      space: Space
      app: App
      request: Request
      entrypoint: string
      reportKey: string
      index: number
    },
  ) => Promise<unknown>
}

/** An app's doors, over what `host` lends, by the directory's app and the
 * caller's standing there. */
export let appDoors =
  <E, A>(host: AppDoorHost<E, A>): ReleaseDoor<E> =>
  async (asked, dir, c, mount, worker) => {
    let { env, req, path, space, app, who, refuse, json } = asked
    let mayUse = appReads(app.access, who)
    if (path == '/feedback') {
      if (!mayUse || host.itsApp(who, app)) return refuse('not_a_reader')
      return host.feedback(req, env, dir, {
        person: who.person,
        app: { space, app },
      })
    }
    let released = await host.release(asked, dir, c, mount, worker)
    if (released) return released
    // A private app's customers reach the services it calls through its own
    // worker, which vouches for them (session.ts `customer`).
    if (path == '/service' || path.startsWith('/service/')) {
      if (
        !mayUse && !who.customer &&
        !(path == '/service/verify' && host.itsApp(who, app))
      ) {
        return refuse('not_a_reader')
      }
      return host.service(req, env, dir, { space, app }, who, path)
    }
    // `at` names a source outside the app (an MCP server, a connection, an app
    // service): the pool uses the person's grants and the connections the
    // app's space opened to this caller (@yaks/connector/command-sources `grants`).
    let sourced = () => {
      if (who.service) {
        throw new CallError('access', 'Sign in to use what you connected')
      }
      return host.sources(env, dir, {
        person: who.person,
        app: { space, app, level: who.role },
      })
    }
    // The app's own commands answer whoever the app lets in, and a command
    // declaring `floor: "person"` anyone signed in (app-command.ts `admits`):
    // the app opened that one to its customers. What a source outside the app
    // offers stays its readers'.
    let commander = { ...who, reads: mayUse }
    // Whether this caller may ask the command doors at all: one the app lets
    // in, or a person signed in where the app opened a command to them. Anyone
    // else is answered as an app with no such door would answer them.
    let opened = async () =>
      mayUse || !!who.person &&
        Object.values(await host.toolsOf(env, space, app))
          .some((tool) => tool.floor == 'person')
    if (
      (path == '/commands' || path == '/command') && !await opened()
    ) return refuse('not_a_reader')
    if (path == '/commands') {
      if (req.method != 'GET') return json(405, 'method_not_allowed')
      let at = new URL(req.url).searchParams.get('at')
      if (at == null) {
        return Response.json(await host.commandsIn(env, space, app, commander))
      }
      if (!mayUse) return refuse('not_a_reader')
      try {
        return Response.json(await (await sourced()).list(at))
      } catch (e) {
        return rejection(e, {
          request: 'GET /api/commands',
          space: space.slug,
          app: app.slug,
        })
      }
    }
    if (path == '/command') {
      // A page reads what the command said; whether an Operator hears it as
      // outsiders' words (`heard`) is the Operator's alone.
      let said = ({ text, value }: Said) => ({ text, value })
      let [route] = commandRoutes({
        command: async (name, args, at) => {
          let acts = host.acts(asked, at)
          if (at == null) {
            return said(
              await host.commandIn(
                env,
                space,
                app,
                commander,
                name,
                args,
                acts,
              ),
            )
          }
          if (!mayUse) throw new CallError('access', MEMBER.not_a_reader)
          // What a source does is done with the live app's own account there.
          if (app.shows) {
            throw new CallError(
              'access',
              'A preview runs no commands of the services an app connects.',
            )
          }
          return await (await sourced()).run(at, name, args)
        },
      })
      return route.handle(req)
    }
    let mine = await host.feature(asked)
    if (mine) return mine
    // Taking money (sell.ts, T-34525). A read door as far as this app is
    // concerned — it reads the products the cart names and writes nothing — so it
    // asks `mayUse` and not a writer's level: a public shop sells to a stranger,
    // which is what a shop is, and a private one sells to its members. It is
    // keyed on the app like the doors above, so a visit holds no level here: the
    // store a visit reads is a copy whose prices the visitor may have written.
    // The price comes off the app's own rows, never off the request, so what a
    // who can do here is buy what the seller put on the shelf at the price
    // the seller wrote.
    // Giving (sell.ts `giving`, T-3630) is a checkout too, under the same rule:
    // the fund comes off the app's own row and the amount is the donor's.
    // A buyer comes back where they bought: the app's root on the address they
    // asked, its own domain's where it has one (@yaks/platform/routes
    // `shownRoot`).
    let shown = () => shownRoot(req, mount)
    let drafted = app.shows ? { draft: app } : {}
    if (path == '/pay/give') {
      if (!mayUse) return refuse('not_a_reader')
      let params = new URL(req.url).searchParams
      if (req.method == 'GET' && params.has('payment')) {
        return (await host.selling()).giftStatus(env, space, app, params)
      }
      if (req.method == 'GET' && params.has('rates')) {
        return (await host.selling()).giftRates(env)
      }
      if (req.method == 'GET' && params.has('cents')) {
        return await (await host.selling()).covered(
          env,
          params.get('cents'),
          params.get('monthly') == 'true',
        )
      }
      if (
        req.method == 'GET' || req.method == 'HEAD' ||
        req.method == 'POST' &&
          req.headers.get('content-type')?.split(';')[0] ==
            'application/x-www-form-urlencoded'
      ) {
        return host.showGiving(asked, shown())
      }
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      return (await host.selling()).giving(env, {
        space,
        app: app.slug,
        root: shown().href,
        paymentDomain: shown().hostname,
        buyer: who.service?.person ?? who.person,
        via: who.via,
        ...drafted,
      }, await req.json().catch(() => null))
    }
    if (path == '/pay/fundraiser') {
      if (!mayUse) return refuse('not_a_reader')
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      return (await host.selling()).fundraising(env, {
        space,
        app,
        root: shown().href,
        paymentDomain: shown().hostname,
      }, await req.json().catch(() => null))
    }
    if (path == '/pay/checkout') {
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      if (!mayUse) return refuse('not_a_reader')
      let body = await req.json().catch(() => null)
      // How the buyer's browser first came: as the app's worker was handed it,
      // else as its cookie says, where the page asked itself.
      let came = unpacked(who.arrived) ?? carried(req, app.eid)
      return (await host.selling()).buying(
        env,
        {
          space,
          app: app.slug,
          root: shown().href,
          paymentDomain: shown().hostname,
          buyer: who.service?.person ?? who.person,
          via: who.via,
          source: who.service?.app ?? app.eid,
          // A draft's worker holds its link's standing, never the app's own.
          merchant: who.person == app.eid || !!app.shows && writes(who.role),
          ...drafted,
          ...came ? { arrived: fitted(came) } : {},
        },
        body,
      )
    }
    if (path == '/copy/language') {
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      if (!appCodes(who) || sandboxed(app)) return refuse()
      try {
        let { addLanguage } = await host.saving()
        return Response.json(
          await addLanguage(
            { env, dir, person: who.person!, clock: c },
            space,
            app,
            who,
            host.appStore(env, space, app),
            await req.json().catch(() => ({})) ?? {},
          ),
        )
      } catch (e) {
        return rejection(e, {
          request: 'POST /api/copy/language',
          space: space.slug,
          app: app.slug,
        })
      }
    }
    if (path == '/copy/suggest') {
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      if (!appReads(app.access, who) || sandboxed(app)) {
        return refuse('not_a_reader')
      }
      // A suggestion is released to the live app's copy.
      if (app.shows) {
        return json(403, 'draft', 'Suggest translations on the live app.')
      }
      if (!req.headers.get('content-type')?.startsWith('application/json')) {
        return json(400, 'arguments', 'Send translation feedback as JSON.')
      }
      try {
        let sent = await req.json().catch(() => null)
        let { suggested } = await host.saving()
        return Response.json(
          await suggested(
            { env, dir, person: who.person ?? '', clock: c },
            space,
            app,
            who,
            host.appStore(env, space, app),
            req,
            sent ?? {},
          ),
        )
      } catch (e) {
        return rejection(e, {
          request: 'POST /api/copy/suggest',
          space: space.slug,
          app: app.slug,
        })
      }
    }
    // The note edit mode shows with a person's changes, drafted for them.
    if (path == '/copy/note') {
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      if (!editsCopy(who) || sandboxed(app)) return refuse()
      try {
        let { edited } = await import('@yaks/copy')
        let edit = edited(await req.json().catch(() => null))
        if (!edit) {
          return json(400, 'arguments', 'Send each change’s before and after.')
        }
        return Response.json({ note: await host.copyNote(env, space, edit) })
      } catch (e) {
        return rejection(e, {
          request: 'POST /api/copy/note',
          space: space.slug,
          app: app.slug,
        })
      }
    }
    // Save sets the drafted snippets in copy.json. A content editor submits
    // the resulting files for review. A code editor can release them and undo
    // a release through the same authority as the file door.
    if (path == '/save' || path == '/save/undo') {
      if (req.method != 'POST') return json(405, 'method_not_allowed')
      let direct = appCodes(who)
      if (
        !editsCopy(who) || sandboxed(app) || path == '/save/undo' && !direct
      ) {
        return refuse()
      }
      try {
        let sent = await req.json().catch(() => ({})) as {
          copy?: unknown
          message?: unknown
          version?: unknown
          locale?: unknown
          source?: unknown
          propose?: unknown
          role?: unknown
        }
        let { proposedCopy, saved, snippets, undone } = await host.saving()
        let ctx = { env, dir, person: who.person!, clock: c }
        if (path == '/save' && (!direct || sent?.propose === true)) {
          return Response.json(
            await proposedCopy(
              ctx,
              space,
              app,
              who,
              snippets(sent?.copy),
              sent?.message,
              sent,
            ),
          )
        }
        let store = host.appStore(env, space, app)
        return Response.json(
          path == '/save'
            ? await saved(
              ctx,
              space,
              app,
              who,
              store,
              snippets(sent?.copy),
              sent?.message,
              sent,
            )
            : await undone(ctx, space, app, who, store, sent?.version),
        )
      } catch (e) {
        let request = `POST /api${path}`
        let answer = rejection(e, { request, space: space.slug, app: app.slug })
        if (e instanceof (await host.saving()).MalformedCopy) {
          let reportKey = mint()
          await host.noted({ request, message: e.summary, mirror: false }, {
            env,
            space,
            app,
            request: req,
            entrypoint: 'save',
            reportKey,
            index: 0,
          })
          answer.headers.set('x-yak-repair', reportKey)
          answer.headers.set(FILED, '1')
        }
        return answer
      }
    }
    return null
  }
