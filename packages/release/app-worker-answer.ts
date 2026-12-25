// What an app's worker's answer means to the page that asked: its 404 is a
// pass, its other 4xx its own deliberate no, and a 5xx or a throw a break, kept
// where the app's agent reads it and answered with a page that names it. The
// host lends the runner, the record of breaks and the page.
import { opaque } from '@yaks/durable-object/resets'
import { mint } from '@yaks/graph'
import { FILED } from '@yaks/api/refuse'
import { REFUSED } from '@yaks/api/headers'
import { shownVersion } from '@yaks/tracker/app-recovery'
import { failed, refusal } from '@yaks/tracker/unseen'
import type { Breaks, Watched } from '@yaks/tracker/app-breaks'
import { AppWorkerTimeout, PlatformCallStall } from '@yaks/store/app-worker'
import type { Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { pageRequest } from '@yaks/platform/routes'
import { caught, refused, reported } from '@yaks/workerd/defects'
import {
  type AppWorkers,
  called,
  timeoutReport,
  workerError,
} from './app-worker-run.ts'

/** What a host lends, over its environment `E`. */
export type Answering<E extends Watched> = {
  workers: (env: E) => AppWorkers
  /** keep a break where the app's agent reads it */
  noted: Breaks<E, Space, App, Who>['noted']
  /** the page a failure answers a navigation with */
  oops: (env: E) => Response
}

/** An app's worker as the pages and commands of a host ask it. */
export type Answers<E> = {
  /** Record a break of the app's own making. */
  workerBreak: (
    env: E,
    space: Space,
    app: App,
    req: Request,
    error: Error,
    details?: { command?: string; workerStatus?: number },
    reportKey?: string,
  ) => Promise<void>
  /** The app's own worker's answer, or null where it has none. */
  ran: (
    env: E,
    space: Space,
    app: App,
    req: Request,
    who: Who,
    opts?: {
      browsers?: string[]
      shared?: boolean
      preview?: boolean
      deadline?: number
    },
  ) => Promise<Response | null>
  /** The home app's worker, asked ahead of the app a path names. */
  ahead: (
    env: E,
    space: Space,
    home: App,
    req: Request,
    who: Who,
  ) => Promise<Response | null>
}

export let answers = <E extends Watched>(host: Answering<E>): Answers<E> => {
  // One break of the app's own making, where its agent reads it — the app's
  // store, its serving version, and the members told. Both ways the app's code
  // can fall over come through here, because they are one event: a worker that
  // answers 500 and a worker that throws are the same app not working. A break
  // in a command's run names the command. The runtime failing the dispatch in
  // its own words (`opaque`) is no break of the app's: it is the platform's,
  // filed there alone.
  let workerBreak = async (
    env: E,
    space: Space,
    app: App,
    req: Request,
    error: Error,
    details: { command?: string; workerStatus?: number } = {},
    reportKey?: string,
  ) => {
    if (refused(error) || refusal(error.message)) return
    let request = `worker ${req.method} ${new URL(req.url).pathname}`
    if (opaque(error as unknown) || error instanceof PlatformCallStall) {
      return caught(error, {
        request,
        space: space.slug,
        app: app.slug,
        command: details.command,
        ...error instanceof PlatformCallStall
          ? { call: error.call, waited_ms: String(error.waited) }
          : {},
      })
    }
    // A preview link's worker ran the draft or release it shows, never the
    // live version (`noted` records which).
    let version = app.shows ? shownVersion(app.shows) : app.version
    let dispatch = error instanceof AppWorkerTimeout
      ? error.dispatch
      : undefined
    await host.noted({
      request,
      ...details,
      version,
      message: error.message,
      stack: error.stack ?? '',
      dispatch,
      ...error instanceof AppWorkerTimeout ? { mirror: false } : {},
    }, {
      env,
      space,
      app,
      request: req,
      script: host.workers(env).name(space, app),
      entrypoint: 'fetch',
      reportKey,
      index: 0,
    })
      .then(() => reported(error))
      .catch((why) =>
        caught(why, {
          request: `file ${request}`,
          space: space.slug,
          app: app.slug,
          command: details.command,
        })
      )
  }

  // The app's code fell over, written where its agent reads it. A no it relayed
  // by throwing what a door answered it is not a break, the same rule the
  // answered status reads (unseen.ts `refusal`).
  let threw = async (
    env: E,
    space: Space,
    app: App,
    req: Request,
    e: unknown,
  ) => {
    let error = e instanceof Error ? e : new Error(String(e))
    await workerBreak(env, space, app, req, error)
  }

  // Keep the existing diagnostic excerpt for a worker serving a page or fetch.
  let saying = async (res: Response) => {
    let error = await workerError(res)
    let m = typeof error == 'string' ? undefined : error?.message
    return typeof m == 'string' && m ? `: ${m.slice(0, 500)}` : ''
  }

  let checked = async (res: Response) => ({
    res,
    message: failed(res.status)
      ? `the app's worker answered ${res.status}${await saying(res)}`
      : '',
  })

  // Only a navigation replaces a worker's failure body with a page. An app's
  // fetch still receives its original answer. Both name the same repair.
  let failure = (env: E, req: Request, key: string, response?: Response) => {
    let page = response && !pageRequest(req) ? response : host.oops(env)
    if (page != response) void response?.body?.cancel()
    let headers = new Headers(page.headers)
    headers.set(FILED, '1')
    headers.set('x-yak-repair', key)
    return new Response(page.body, {
      status: response?.status ?? 500,
      statusText: page.statusText,
      headers,
    })
  }

  // What the worker's answer means, whichever caller asked for it: a 4xx —
  // its 404 too, which is its pass — is the app's own deliberate no and files
  // nothing (unseen.ts `refusal`), marked so for the page's reporter. A 5xx is
  // not a throw and would otherwise go unseen, so it is written here.
  let verdict = async (
    env: E,
    space: Space,
    app: App,
    req: Request,
    answer: Awaited<ReturnType<typeof checked>> | null,
  ) => {
    if (!answer) return null
    let { res, message } = answer
    if (!message) {
      if (res.status < 400) return res
      let no = new Response(res.body, res)
      no.headers.set(REFUSED, '1')
      return no
    }
    let key = mint()
    await workerBreak(env, space, app, req, new Error(message), {
      workerStatus: res.status,
    }, key)
    return failure(env, req, key, res)
  }

  // The app's own worker, or null where it has none. Its 404 is its pass — an
  // app answers its routes and leaves its pages to the platform — and comes
  // back whole, because it is also the app's answer for an address its files
  // do not hold either (apps.ts `passed`). A throw ends the request: this app
  // is the one that owes an answer, so the visitor gets the soft page, which is
  // what the catch-all gave them before and all it ever gave them.
  let ran = async (
    env: E,
    space: Space,
    app: App,
    req: Request,
    who: Who,
    opts: {
      // Available when the same authoritative route read supplied the claims.
      browsers?: string[]
      shared?: boolean
      preview?: boolean
      deadline?: number
    } = {},
  ): Promise<Response | null> => {
    let res
    try {
      res = await called(
        host.workers(env),
        space,
        app,
        req,
        who,
        'page',
        checked,
        opts,
      )
    } catch (e) {
      if (req.signal.aborted) throw e
      let key = mint()
      let error = e instanceof Error ? e : new Error(String(e))
      let report = () => workerBreak(env, space, app, req, error, {}, key)
      if (e instanceof AppWorkerTimeout) {
        timeoutReport(e, report)
        return failure(env, req, key, e.response())
      }
      await report()
      return failure(
        env,
        req,
        key,
        e instanceof PlatformCallStall ? e.response() : undefined,
      )
    }
    return verdict(env, space, app, req, res)
  }

  /**
   * The HOME app's worker, run ahead of the app whose slug owns the path
   * (`home.first`, router.ts, D-34197). The same call `ran` makes, so the
   * router acts as the caller — `handed` seals the visitor's own grant on the
   * home app's store, and there is no other store it may name — and its 404 is
   * the same pass verdict every app worker already speaks.
   *
   * What differs is the other rule: fail open. A throw or a hang is written on
   * the home app and answered null, so the owning app answers as if the router
   * were not there. A broken router costs a space its customizations, never its
   * pages.
   */
  let ahead = async (
    env: E,
    space: Space,
    home: App,
    req: Request,
    who: Who,
  ): Promise<Response | null> => {
    let res
    try {
      res = await called(
        host.workers(env),
        space,
        home,
        req,
        who,
        'router',
        checked,
      )
    } catch (e) {
      if (req.signal.aborted) throw e
      if (e instanceof AppWorkerTimeout) {
        timeoutReport(e, () => workerBreak(env, space, home, req, e))
      } else await threw(env, space, home, req, e)
      return null
    }
    let said = await verdict(env, space, home, req, res)
    if (said?.status != 404) return said
    await said.body?.cancel()
    return null
  }

  return { workerBreak, ran, ahead }
}
