// Calls an app makes to outside services, which leave through yaks.app so a
// connection's key is put in them on the way out (@yaks/egress) and never
// held by the app. Two ways in, one way out.
//
// The namespace's outbound Worker (T-33447): every fetch an app's own worker
// makes arrives here instead of leaving, by way of yak-out (outbound/), which
// hands it to the kernel's `Outbound` entrypoint with the caller dispatch.ts
// said for that request — from the directory's row and the kernel's own vouch.
// Nothing else reaches that entrypoint. Calls to the platform run through its
// router here, with the app's eid as their source. App code cannot choose it.
//
// The fetch door (T-33450): a page's own fetch never passes through us, so an
// app with no worker asks `./api/env` for its sentinels and sends the call to
// `./api/fetch?url=…` instead. It is not a proxy for anything else: a call
// carrying no sentinel is refused, since the page can make that one itself.
//
// Either way, a call carrying a sentinel goes out with the key in its place
// when the app uses that connection, the caller may call out through it, and
// the host is one its integration names; anything else carrying one is
// refused with a 403 the app reads like any other answer. Three ways it can
// end, kept apart: the egress's refusal is an answer; the outside service not
// answering is the app's fetch failing, as it would have without us; and
// anything else is ours, and the tracker hears it.
//
// Each call that goes out is counted on its `uses` link once it is answered,
// a write to the directory nobody waits on (@yaks/egress `defer`), and a link
// at its monthly cap is refused, saying whose limit it is and where the person
// calling connects a key of their own.
import { appReads } from '@yaks/member/app-authority'
import { namesOf, USES } from '@yaks/connections'
import {
  type Caller,
  Capped,
  forward,
  granted,
  type Host,
  type Machine,
  Refused,
  sentinelsIn,
  usable,
} from '@yaks/egress'
import { REFUSED } from '@yaks/api/headers'
import { bodyOf, holding } from '@yaks/blob'
import type { Comp } from '@yaks/graph'
import { storesOf } from '@yaks/store/attached'
import { background, caught, defect, reported } from '@yaks/workerd/defects'
import type {
  ConnectionEnv,
  ConnectionReads,
} from '@yaks/connections/connection-reads'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Meta } from '@yaks/store/meta'
import type { Who } from '@yaks/platform/caller'
import { manageAt } from '@yaks/platform/routes'
import { apex } from '@yaks/platform/host'
import { appRequest, callerLeft, lagging } from './app-outbound.ts'
import { running } from '@yaks/workerd/worker-version'
import type { Calling } from '@yaks/store/door'

// The outside service's own failure, carried past the catch below unchanged.
class Wire extends Error {
  was: unknown
  constructor(was: unknown) {
    super('the outside service did not answer')
    this.was = was
  }
}

/** A request at one of an app's own doors, as its host resolved it. */
export type Asked<E> = {
  env: E
  req: Request
  path: string
  space: Space
  app: App
  who: Who
  refuse: (what?: string) => Promise<Response>
  json: (status: number, code: string, says?: string) => Response
}

/** What a host lends the calls: its connections and its directory. */
export type Lent<E extends ConnectionEnv> =
  & Pick<ConnectionReads<E>, 'ctxOf'>
  & {
    meta: (env: E) => Meta
    directory: (env: E) => Directory
    /** what a hostname opens here, or null for a stranger's */
    serves: (env: E, hostname: string) => ReturnType<Directory['serves']>
  }

/** Apps' calls out, over one host. */
export type Outbound<E extends ConnectionEnv> = {
  egressOf: (env: E, app: string) => Host
  outbound: (req: Request, env: E, caller: Caller) => Promise<Response>
  scriptOutbound: (req: Request, env: E, caller?: Caller) => Promise<Response>
  fromMachine: (req: Request, env: E, link: string) => Promise<Response>
  /** a linked machine's sandbox calling out: only its Authorization is
   * signed, and its body streams as it was sent */
  fromBox: (req: Request, env: E, link: string) => Promise<Response>
  fromApp: (
    req: Request,
    env: E,
    caller: Calling,
    serve: (req: Request) => Promise<Response>,
  ) => Promise<Response>
  envDoor: (asked: Asked<E>) => Promise<Response | null>
  fetchDoor: (asked: Asked<E>) => Promise<Response | null>
}

// What a page's request says about the page and the platform, none of which
// the outside service is owed.
export let OURS: RegExp =
  /^(cookie|host|origin|referer|content-length|connection|x-real-ip|true-client-ip|(x-yak|cf|x-forwarded|sec)-)/i

let callerOf = ({ app, who }: Pick<Asked<unknown>, 'app' | 'who'>): Caller => ({
  app: app.eid,
  level: who.role,
  person: who.person,
})

/** An app's calls out (above), over the directory `host` lends. */
export let outbounds = <E extends ConnectionEnv>(
  host: Lent<E>,
): Outbound<E> => {
  /** The egress's host for an app's calls: the directory and the vault, as the
   * kernel, with each call's count written after its answer, kept alive past it,
   * and reported wherever it fails. A count that does not land is our failure,
   * never the caller's, so it is reported even when the directory refused it. */
  let egressOf = (
    env: E,
    app: string,
  ): Host => ({
    ...host.ctxOf(env),
    defer: (work) =>
      background(
        work().then(
          () => {},
          (e) => defect(e, { request: 'outbound count', app }),
        ),
      ),
  })

  // Whose limit a capped call met and, where it is somebody else's, where the
  // person calling connects a key of their own instead: the connections page of
  // the space the app is in. A connection a person keeps for themselves names
  // no space.
  let whose = async (
    env: E,
    e: Capped,
    app: string,
  ) => {
    let dir = host.directory(env)
    let [owner, at] = await Promise.all([dir.at(e.owner), dir.appAt(app)])
    if (owner && owner.eid == at?.space.eid) {
      return 'The limit is this space’s own.'
    }
    let limit = owner
      ? `The limit is set by ${
        owner.title || owner.slug
      }, whose connection it is.`
      : 'The limit is set by whoever keeps that connection.'
    return at
      ? `${limit} Connect your own ${e.title} key at ${
        manageAt(at.space.slug, 'connections', env)
      } to call it without their limit.`
      : limit
  }

  // One call out, for a caller, with every ending but the service's own made an
  // answer.
  let sent = async (
    env: E,
    caller: Caller | Machine | undefined,
    req: Request,
    wire: typeof fetch = host.ctxOf(env).fetch ?? ((r, init) => fetch(r, init)),
  ) => {
    let from = caller && ('machine' in caller ? caller.machine : caller.app)
    let send: typeof fetch = (r, init) =>
      wire(r, init).catch((e) => {
        throw new Wire(e)
      })
    try {
      return await (caller && from
        ? forward({ ...egressOf(env, from), fetch: send }, caller, req)
        : granted([], req, send))
    } catch (e) {
      if (e instanceof Capped && from) {
        let said = await whose(env, e, from).catch((err) => {
          caught(err, { request: 'outbound cap', app: from })
          return ''
        })
        return new Response(
          `yaks.app refused this call: ${e.message}. ${said}`.trim(),
          { status: 403 },
        )
      }
      if (e instanceof Refused) {
        return new Response(`yaks.app refused this call: ${e.message}`, {
          status: 403,
        })
      }
      if (e instanceof Wire) {
        // The app's fetch fails as it would have without us. The egress counted
        // it where the service is one we ship; any other host is the app's to
        // hear about, so no door it leaves by files it as our bug.
        reported(e.was)
        throw e.was
      }
      caught(e, {
        request: `outbound ${new URL(req.url).host}`,
        app: from,
      })
      return new Response('yaks.app could not send this call', { status: 502 })
    }
  }

  /** An app's worker calling out: the request as its code made it, for the
   * caller dispatch.ts said. */
  let outbound = (
    req: Request,
    env: E,
    caller: Caller,
  ): Promise<Response> => sent(env, caller, req)

  /** A machine linked to a space calling out, by its link, which the door
   * (./machine-link.ts) has checked still stands. */
  let fromMachine = (req: Request, env: E, link: string): Promise<Response> =>
    sent(env, { machine: link }, req)

  // A sandbox chooses its address and body, and a Git server publishes what a
  // body says: a branch named for a sentinel would publish the credential. So
  // the egress signs a request holding the Authorization alone, and the
  // sandbox's own request goes out wearing the answer.
  let fromBox = (req: Request, env: E, link: string): Promise<Response> => {
    let authorization = req.headers.get('authorization') ?? ''
    let asked = new Request(req.url, {
      method: req.method,
      headers: { authorization },
    })
    if (sentinelsIn(asked.url, []).length) {
      return Promise.resolve(
        new Response(
          'yaks.app refused this call: a credential goes in ' +
            'Authorization, never in the address',
          { status: 403 },
        ),
      )
    }
    return sent(env, { machine: link }, asked, (input, init) => {
      let signed = new Request(input, init)
      // Renewing a sign-in is a call of the egress's own.
      if (signed.url != asked.url) return fetch(signed)
      let headers = new Headers(
        [...req.headers].filter(([k]) =>
          !OURS.test(k) && k != 'accept-encoding'
        ),
      )
      headers.set('authorization', signed.headers.get('authorization')!)
      return fetch(new Request(req, { headers, redirect: 'manual' }))
    })
  }

  /** Outbound HTTP for a script. Bound the body before egress scans it for
   * sentinels. With no app, egress admits public requests and lends no keys. */
  let scriptOutbound = async (
    req: Request,
    env: E,
    caller?: Caller,
  ): Promise<Response> => {
    if (req.body) {
      let body = await holding(bodyOf(req), 4 * 1024 * 1024)
      if (!(body instanceof Uint8Array)) {
        await body.stream.cancel()
        return new Response('Script fetch bodies are limited to 4 MiB.', {
          status: 413,
        })
      }
      req = new Request(req, { body })
    }
    return await sent(env, caller, req)
  }

  /** The dispatch namespace's trusted caller: platform requests enter the
   * same router as a public request, keyed by the app that made them. */
  let fromApp = async (
    req: Request,
    env: E,
    caller: Calling,
    serve: (req: Request) => Promise<Response>,
  ): Promise<Response> => {
    let name = new URL(req.url).hostname
    let ours = name == apex(env) || name.endsWith(`.${apex(env)}`) ||
      await host.serves(env, name)
    if (!ours) return sent(env, caller, req)
    // The runtime's caller, rather than anything the app put in its request,
    // names the source at every platform door, including custom domains. It
    // is answered before the request that ran the worker stops waiting, so a
    // stall in it is filed as ours (defects-runtime.ts `observed`), never as
    // the app's timeout (bug f8a63358). While a deploy rolls out, the call can
    // reach an older kernel than the one that ran the app: its refusal says so,
    // and yak-out sends a read again (bug 7e4c0e69).
    let now = env.CLOCK?.now() ?? Date.now()
    let asked = callerLeft(appRequest(req, caller.app), caller.until, now)
    return lagging(await serve(asked), caller.ran, running())
  }

  // `./api/env`: the sentinel for each connected connection the app uses, by the
  // name its code reads it by (one for each field of several, `S3_REGION`),
  // where this visitor may call out through it: a shared one as its link
  // allows, and their own where the app asks each person. Beside them, the
  // address of each store the app is attached to (@yaks/store/attached).
  // A direct link's key is for a worker's code and never a page's. Both doors
  // are the app's to those who may read it, as its store doors are: a private
  // app's link opened to anyone is open to anyone it lets in.
  let envDoor = async (asked: Asked<E>) => {
    let { env, path, space, app, who, refuse } = asked
    if (path != '/env') return null
    if (!appReads(app.access, who)) return refuse('not_a_reader')
    let out: Record<string, string> = await storesOf(
      host.meta(env),
      app,
      () => host.directory(env).apps(space),
    )
    for (let r of await usable(host.ctxOf(env), callerOf(asked))) {
      let u = (r.link[USES] ?? {}) as Comp
      if (u.direct || typeof u.binding != 'string') continue
      let names = namesOf(u.binding, Object.keys(r.sentinels))
      for (let [f, name] of Object.entries(names)) out[name] = r.sentinels[f]
    }
    return Response.json(out)
  }

  // `./api/fetch?url=…`: the page's call, sent on to that address as it was
  // made, minus what it says about us.
  let fetchDoor = async (asked: Asked<E>) => {
    let { env, req, path, app, who, json, refuse } = asked
    if (path != '/fetch') return null
    if (!appReads(app.access, who)) return refuse('not_a_reader')
    // The connection is the live app's own account with that service.
    if (app.shows && !['GET', 'HEAD'].includes(req.method)) {
      return json(
        403,
        'draft',
        'A preview reads through a connection and sends nothing through it.',
      )
    }
    let to = new URL(req.url).searchParams.get('url') ?? ''
    if (!URL.canParse(to)) {
      return json(400, 'bad_url', 'url= is the whole address to call')
    }
    let headers = [...req.headers].filter(([k]) => !OURS.test(k))
    let body = ['GET', 'HEAD'].includes(req.method)
      ? null
      : new Uint8Array(await req.arrayBuffer())
    if (
      !sentinelsIn(to, headers, body ?? '').length
    ) {
      return json(
        400,
        'no_connection',
        "./api/fetch sends a call carrying a connection's sentinel (./api/env); " +
          'the page makes any other call itself',
      )
    }
    let res = await sent(
      env,
      callerOf(asked),
      new Request(to, { method: req.method, headers, body }),
    ).catch(() => json(502, 'unanswered', `${new URL(to).host} did not answer`))
    // A cookie from somebody else's service would be set on this app's origin.
    let back = new Headers(res.headers)
    back.delete('set-cookie')
    // Another service's no, or the egress's, in words of its own.
    if (res.status >= 400 && res.status < 500) back.set(REFUSED, '1')
    return new Response(res.body, { status: res.status, headers: back })
  }

  return {
    egressOf,
    outbound,
    scriptOutbound,
    fromMachine,
    fromBox,
    fromApp,
    envDoor,
    fetchDoor,
  }
}
