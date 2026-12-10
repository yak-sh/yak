import { ledgerOf } from './visit.ts'
import { APP_ROLES } from '@yaks/platform/app-authority'
// An app's own server code (D-32318 §Code, T-32778): a `worker.js` among its
// files becomes a script in the `yak-apps` dispatch namespace at deploy, and
// the kernel forwards the app's non-`/api/` requests to it, falling back to
// the static files when it answers 404 or when the app has no worker at all.
// Everything Cloudflare-shaped about that lives here; apps.ts has one call
// site (`ran`) and tools.ts one (`upload`).
//
// The hard part is identity. The app's script is code its owner's agent
// wrote, so nothing it says can be believed — and it still has to reach its
// own store and its own files as the person looking at the page. So the
// kernel seals a GRANT (lib/token.ts `seal`) naming the store, the visitor
// and their role, good for a minute, and sends it in with the request; the
// script's uploaded entry module (`SHIM`) takes that header off before the
// app's own code ever sees it and holds it in a closure, handing the app
// `env.STORE` and `env.FILES` — fetchers onto the app's own doors that add
// the grant on the way out. So `env.STORE.fetch('/query?.doc')` works, and
// an app that tries to reach another app's store has no grant that names it.
// Nothing durable is handed to app code:
// the grant dies in a minute and belongs to one request.
//
// The second door is `env.APP`, and it is the same machinery pointed at a
// different actor (T-34303). The kernel seals a second grant naming the app
// entity with `editor`, sends it in its own header, and the shim holds that
// one too — so `env.APP.fetch('/apply', …)` writes the app's own store
// whatever the app's `access` says. The batch is signed by the app, with the
// visitor's instrument when it is answering a visit. It is
// what makes a per-row rule buildable at all: an app that is `private` to the
// world, with a worker that checks an invitation code and then writes the one
// row that code names. Both grants are the kernel's own word, minted per
// request from the directory's row and never from anything a client sent, and
// both name one store, so neither opens anywhere else.
//
// The platform's session cookie never crosses into app code either — it is
// stripped on the way in (session.ts: what serves an app gets the vouched
// headers and never the cookie), because it is a credential for every space
// this person belongs to and the app is owed only this visit.
//
// And what the app's code sends out comes back through us. The namespace's
// outbound Worker hands it to this one (wrangler.toml, outbound.ts), and every
// `get` below names the app, its visitor and their role for it, so a fetch
// carrying a connection's sentinel goes out with the key in its place, for
// that app and that visitor alone (@yaks/egress).
//
// Local development has no dispatch namespace: it is remote-only
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/local-development/),
// so under `wrangler dev` there is no worker to reach and every app serves its
// files the way it always did. How that absence arrives depends on the
// wrangler: older ones left the binding undefined, current ones bind a stub
// that throws `needs to be run remotely`, which `nowhere` reads as the same
// fact. `remote = true` in wrangler.toml would point local dev at the deployed
// namespace; we do not set it, because a test must not need the account.
import type { Caller } from '@yaks/egress'
import { sleep, system } from '@yaks/fp'
import { before, resending, retrying, TIME_LEFT } from '@yaks/workerd/fetch'
import { looped, LOOPED_WAIT, opaque } from '@yaks/durable-object/resets'
import {
  AppWorkerTimeout,
  type DispatchTiming,
  PlatformCallStall,
  STALLED,
  stalledBy,
  uploadLimits,
  workerLimits,
  workerWaits,
} from '@yaks/platform/app-worker'
import { mint } from '@yaks/graph'
import { spaceHost } from '@yaks/platform/host'
import { COOKIE, opened, seal } from '@yaks/platform/token'
import { instrumentEid } from '@yaks/platform/instrument'
import { atApp } from '@yaks/platform/visits'
import { sha256 } from '@yaks/graph/sha256'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import { scriptOf, storeName, url } from './directory.ts'
import type { Env } from './env.ts'
import { answered } from '@yaks/cloudflare/api'
import { appAccount } from '@yaks/cloudflare/app-account'
import { oops } from './pages.ts'
import {
  ADDRESS,
  aim,
  bearing,
  GRANT,
  MOUNT,
  pageRequest,
} from '@yaks/platform/routes'
import { ARRIVED_HEADER, heard, packed } from '@yaks/platform/arrival'
import type { Who } from './session.ts'
import { browsersOf } from '@yaks/platform/attribution'
import type { Dispatch } from '@yaks/platform/door'
import { running } from '@yaks/platform/running'
import { failed, noted, refusal } from './unseen.ts'
import { ours } from './asking.ts'
import { FILED } from '@yaks/api/refuse'
import {
  type Bound,
  type Config,
  metadata,
  WRAPPER,
} from '@yaks/platform/app-worker-config'
import { WORKER } from '@yaks/platform/files'
import { shownVersion } from '@yaks/platform/app-recovery'
import { refuse, rejected } from '@yaks/tools/arguments'
import { Busy } from '@yaks/tools/errors'
import {
  background,
  caught,
  defect,
  refused,
  reported,
} from '@yaks/workerd/defects'
import { modules } from '@yaks/esbuild'
import { elapsed } from '@yaks/workerd/hops'
import {
  archived,
  type Retirement,
  retirementExports,
  retirements,
} from '@yaks/platform/app-migrations'

// The namespace the account holds (`wrangler dispatch-namespace create
// yak-apps`), named here as well as in wrangler.toml because the upload
// addresses it by name over the API.
export let NAMESPACE = 'yak-apps'

export let namespace = (env: Env) => env.DISPATCH_NAMESPACE ?? NAMESPACE

// The grant rides its own header, in and out. A client's own is always
// stripped before an app's worker is called, so the only one an app ever
// sees is the kernel's.
export { GRANT }

// The app's own grant, on the way in only. The shim takes it off and spends
// it under `GRANT` like any other, so the kernel has one header to open and
// the inner hop cannot tell the two apart — which is the point: `granted`
// answers who a grant names, and this one names the app.
export let SELF = 'x-yak-app-grant'

// The app the request is for, so the shim can spell its own doors, and who
// is looking, so the app's code can greet them, and how their browser first
// came to the app (@yaks/platform/arrival), so what they do can keep it. A
// client cannot send these either.
let VOUCH = [
  'x-yak-app',
  'x-yak-app-eid',
  'x-yak-person',
  'x-yak-browsers',
  'x-yak-role',
  APP_ROLES,
  'x-yak-via',
  'x-via',
  'x-yak-mount',
  ARRIVED_HEADER,
]
export let COMMAND_CALL = 'x-yak-command-call'
export let COMMAND_AT = 'x-yak-command-at'
export let COMMAND_SOURCE = 'x-yak-command-source'
VOUCH.push(COMMAND_CALL, COMMAND_AT, COMMAND_SOURCE)

// Long enough for an app's worker to answer, short enough that a grant that
// leaks is worth nothing by the time anyone has it.
let LIFE = 60

type Grant = {
  service?: Who['service']
  policy?: number
  store: string
  person: string | null
  role: Role | null
  roles?: string[]
  via?: string
  // On the app's own grant, the visitor its worker answers (`owning`).
  visitor?: Visitor
  exp: number
}

/** The visitor a worker's grant was minted while answering: their browser
 * (`via`), the person signed in on it, and how that browser first came to
 * the app (@yaks/platform/arrival `packed`). */
export type Visitor = { via: string; person: string | null; arrived?: string }

// The script's name in the namespace: the app's handle (directory.ts
// `storeName` — written at birth, which no rename moves), with every character
// a script name may not carry made an underscore. Cloudflare documents a
// script name as alphanumerics and dashes; the separators the handle is built
// out of — the slash between space and app, the dot before the key — are
// neither, so both fold. A slug holds neither of them and neither an
// underscore (@yaks/platform/routes slug) and the key is hex, so the fold is still one
// script per app: `yourname/recipes.1f7c9a` is `yourname_recipes_1f7c9a`,
// and the bare `yourname/recipes` an older app is named by is
// `yourname_recipes` as it always was.
export let scriptName = (store: string) =>
  store.replaceAll(/[^a-zA-Z0-9-]/g, '_')

// What the platform runs, with the app's own module inside it. Uploaded as
// the script's `main_module` beside the configured app source it imports — a
// multipart upload may carry several ES modules, and the entry is whichever
// one `main_module` names
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/platform-examples/).
//
// It is deliberately tiny and deliberately first: it is the only thing
// between the app's code and the grant.
//
// `tunneled` are the names the app's config gives the machine its space's
// tunnel reaches (`vpc_services`, tunnel.ts). Each is a door like the others,
// and never a binding: `env.BOX.fetch('http://localhost/mail/inbound')` is the
// app itself asking the kernel for `/api/tunneled/mail/inbound`, and the
// kernel decides whether it goes on to the machine. A Cloudflare binding on the
// app's script would hand its code the machine whole, since a module reaches
// every binding its script holds whatever the shim passes it.
//
// `ai` is the name the app's config gives the models its space may spend on
// (app-worker-config.ts `ai`), and it is a door for the same reason:
// `env.AI.run(model, input)` is the app itself posting `./api/ai/run`, which
// meters the call against the space's budget (models.ts). The Cloudflare account's
// own Workers AI binding is never on an app's script.
/** The header the kernel starts an app's worker with, ahead of a person
 * opening the app (app-warm.ts): the wrapper answers it before the app's
 * code is asked anything, so the app's isolate is up and nothing it serves
 * has run. */
export let WARMING = 'x-yak-warm'
let DISPATCH_TRACE = 'x-yak-dispatch-trace'

// `typed` is each module the script carries whose type its name does not say
// (`typed` below): Cloudflare hands a script's modules back untyped, so the
// wrapper is where the wrap pass (rewrap.ts) reads them again.
export let shim = (
  main = WORKER,
  tunneled: string[] = [],
  ai: string | null = null,
  typed: Record<string, string> = {},
) =>
  `import app from ${JSON.stringify('./' + main)}
export * from ${JSON.stringify('./' + main)}

let GRANT = '${GRANT}'
let SELF = '${SELF}'
let WARMING = '${WARMING}'
let DISPATCH_TRACE = '${DISPATCH_TRACE}'
let TIME_LEFT = '${TIME_LEFT}'
let STALLED = '${STALLED}'
let TUNNELED = ${JSON.stringify(tunneled)}
let AI = ${JSON.stringify(ai)}
let TYPED = ${JSON.stringify(typed)}
let first = true

// The app's calls still unanswered, across this isolate, oldest first: the
// doors' and a plain \`fetch\`'s alike, since every one of them goes out
// through the platform (yak-out, then the kernel's Outbound).
let calls = new Set()
let watching = false
// When the latest request this isolate was handed stops being waited for,
// for a plain fetch that says nothing of its own wait, and the addresses
// this isolate has been asked at, which are the platform's.
let due = null
let origins = new Set()

// A read into the platform still unanswered after half the time its page has
// left is sent once more on a fresh hop, the lost one aborted: the runtime
// has held such a hop 13 s before the kernel saw it (bug f8a63358), and a
// lost hop is what @yaks/workerd/fetch \`resending\` already answers for the
// kernel's own. A write keeps its one send.
let again = (send, input, init) => {
  // Only a read is copied: a Request handed on with a body gives that body
  // to its copy, so a write goes on as it came.
  let method = (init?.method ?? (input instanceof Request ? input.method : 'GET'))
    .toUpperCase()
  if (method != 'GET' && method != 'HEAD') return send(input, init)
  let asked = new Request(input, init)
  let said = asked.headers.get(TIME_LEFT)
  let left = said != null ? Number(said) : due == null ? NaN : due - Date.now()
  if (
    asked.headers.has('upgrade') || !Number.isFinite(left) ||
    !origins.has(new URL(asked.url).origin)
  ) return send(asked)
  let late = false
  let stop = new AbortController()
  let timer
  let lost = new Promise((ok) => {
    timer = setTimeout(() => {
      late = true
      stop.abort()
      ok(null)
    }, Math.min(5000, Math.max(0, left / 2)))
  })
  let signal = AbortSignal.any([asked.signal, stop.signal])
  let first = Promise.resolve(send(new Request(asked, { signal }))).then(
    (answer) => {
      if (!late) return answer
      answer.body?.cancel().catch(() => {})
      return null
    },
    (error) => {
      if (late) return null
      throw error
    },
  )
  return Promise.race([first, lost])
    .finally(() => clearTimeout(timer))
    .then((answer) => {
      if (answer) return answer
      asked.signal.throwIfAborted()
      return send(new Request(asked))
    })
}

let watched = (send) => (input, init) => {
  let call = {
    at: Date.now(),
    method: init?.method ?? (input instanceof Request ? input.method : 'GET'),
    url: String(input instanceof Request ? input.url : input),
  }
  calls.add(call)
  let done = () => void calls.delete(call)
  try {
    let answer = Promise.resolve(again(send, input, init))
    answer.then(done, done)
    return answer
  } catch (e) {
    done()
    throw e
  }
}

// A moment before the kernel stops waiting, a call this request made to its
// own address that is still unanswered is why it has not answered: the
// wrapper answers 504 naming that call, and the kernel files the stall as
// the platform's (app-worker.ts \`stalledBy\`) rather than as the app's
// timeout (bug f8a63358, a 13 s hop before the kernel's Outbound ran). The
// call must have waited at least half the page's time: the set is the
// isolate's, so a short call of a request beside this one names nothing, and
// one held that long is the platform's stall whichever request made it. An
// app that is slow on its own is left to its own timeout.
let stalling = (origin, begun, end) => {
  let margin = Math.min(500, Math.round((end - begun) / 8))
  let timer
  let said = new Promise((resolve) => {
    timer = setTimeout(() => {
      let now = Date.now()
      let call = [...calls].find((c) =>
        c.at >= begun && now - c.at >= (end - begun) / 2 &&
        c.url.startsWith(origin + '/')
      )
      if (!call) return
      resolve(new Response('A call the app made into the platform did not answer in time.', {
        status: 504,
        headers: {
          [STALLED]: JSON.stringify({
            call: call.method + ' ' + new URL(call.url).pathname,
            waited: now - call.at,
          }),
        },
      }))
    }, Math.max(0, end - margin - Date.now()))
  })
  return { said, stop: () => clearTimeout(timer) }
}

export default {
  fetch(req, env, ctx, send) {
    let begun = Date.now()
    let firstFetch = first
    first = false
    if (req.headers.has(WARMING)) return new Response(null, { status: 204 })
    let grant = req.headers.get(GRANT) || ''
    let self = req.headers.get(SELF) || ''
    let headers = new Headers(req.headers)
    let trace = headers.get(DISPATCH_TRACE)
    headers.delete(DISPATCH_TRACE)
    // How long the kernel still waits for this answer. Each call the app
    // makes back into the kernel says what is left of it, so the kernel ends
    // that call first and files what it waited on, rather than the app
    // wearing a timeout that was the platform's.
    let left = Number(headers.get(TIME_LEFT) ?? NaN)
    let end = Number.isFinite(left) ? Date.now() + left : null
    headers.delete(TIME_LEFT)
    if (end != null) due = end
    if (end != null && !send && !watching) {
      watching = true
      globalThis.fetch = watched(globalThis.fetch)
    }
    send = !send ? globalThis.fetch : end != null ? watched(send) : send
    let sent = (out) => {
      if (end != null) {
        out.headers.set(TIME_LEFT, String(Math.max(0, end - Date.now())))
      }
      return send(out)
    }
    if (trace) {
      let [id, attempt] = trace.split(':')
      ctx?.tracing?.getActiveSpan?.()?.setAttributes?.({
        'yak.dispatch.id': id,
        'yak.dispatch.attempt': Number(attempt),
        'yak.dispatch.first_fetch': firstFetch,
      })
    }
    headers.delete(GRANT)
    headers.delete(SELF)
    let origin = new URL(req.url).origin
    origins.add(origin)
    let slug = req.headers.get('x-yak-app') || ''
    // What a door is handed, as a Fetcher takes it: a path, a URL or a
    // Request. Sent where \`to\` aims what it names, with the Request's own
    // method, headers and body, and \`init\` over them.
    let toward = (input, init, to) => {
      let asked = input instanceof Request ? input : null
      let out = new Request(to(asked ? asked.url : String(input)), asked ?? init)
      return asked && init ? new Request(out, init) : out
    }
    // Where a door's argument lands under it. A path is the app's own: a
    // leading slash is the app's root and not the hostname's. A URL names a
    // place on the host (the request the worker was handed, say), so the
    // door's own prefix comes off it, which a home app's bare address never
    // had.
    let within = (under) => (at) => {
      if (!/^[a-z][a-z0-9+.-]*:/i.test(at)) return at.replace(/^\\/+/, '')
      let url = new URL(at)
      let path = url.pathname.startsWith(under)
        ? url.pathname.slice(under.length)
        : url.pathname.replace(/^\\/+/, '')
      return path + url.search
    }
    // The grant it spends is the whole difference between the doors.
    let door = (under, held) => ({
      fetch: (input, init) => {
        let out = toward(input, init, (at) => origin + under + within(under)(at))
        out.headers.set(GRANT, held)
        return sent(out)
      },
    })
    let mount = req.headers.get('x-yak-mount') || '/' + slug + '/'
    let api = mount + 'api/'
    // The machine: only the path and query of what it is handed go on.
    let machine = {
      fetch: (input, init) => {
        let out = toward(input, init, (at) => {
          let url = new URL(at, 'http://machine')
          return origin + api + 'tunneled' + url.pathname + url.search
        })
        out.headers.set(GRANT, self)
        return sent(out)
      },
    }
    // The models, as Workers AI's binding is called: what the model said,
    // or the door's refusal thrown with its sentence.
    let models = {
      run: async (model, input, options) => {
        let res = await door(api, self).fetch('ai/run', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(options?.extraHeaders?.['x-session-affinity']
              ? { 'x-session-affinity': options.extraHeaders['x-session-affinity'] }
              : {}),
          },
          body: JSON.stringify({ model, input }),
        })
        if (res.ok) {
          return res.headers.get('content-type')?.includes('application/json')
            ? await res.json()
            : res.body
        }
        let said = await res.json()
        let e = new Error(said?.error?.message ?? res.statusText)
        e.code = said?.error?.code
        throw e
      },
    }
    let { KERNEL, ...bindings } = env
    let answer = app.fetch(new Request(req, { headers }), {
      STORE: door(api, grant),
      FILES: door(mount, grant),
      APP: door(api, self),
      // An explicitly requested binding keeps its name, even when it names
      // one of the convenience doors supplied to apps without that binding.
      ...bindings,
      ...Object.fromEntries(TUNNELED.map((name) => [name, machine])),
      ...(AI ? { [AI]: models } : {}),
    }, ctx)
    if (end == null) return answer
    let stall = stalling(origin, begun, end)
    return Promise.race([answer, stall.said]).finally(stall.stop)
  },
}
`

export let SHIM = shim()

// The wrapper's version, as the tag a script wears in the namespace: the
// shim's own text and the limits it is uploaded with, hashed with stand-ins
// for what each app gives it. An app's modules are its own, but the wrapper
// and its limits are the platform's, so a release that changes either owes
// every script already uploaded the new one (rewrap.ts).
export let WRAP = 'wrap-' +
  sha256(
    shim('$main', ['$door'], '$ai', { $module: '$type' }) +
      JSON.stringify(uploadLimits),
  ).slice(0, 16)

/** What a wrapper `shim` wrote wraps (the app's entry module, its tunneled
 * doors, its models' name and the modules its names do not type), read back
 * off the lines it spells them on, or null where `text` is not such a
 * wrapper. A wrapper older than a door says nothing of it, and had none; one
 * older than its `TYPED` line recorded no types, so its `typed` is null. */
export let wrapping = (text: string) => {
  let line = (name: string) =>
    new RegExp(`^let ${name} = (.*)$`, 'm').exec(text)?.[1]
  let main = /^import app from ("[^"\n]*")$/m.exec(text)?.[1]
  if (!main) return null
  let tunneled = line('TUNNELED')
  let ai = line('AI')
  let typed = line('TYPED')
  return {
    main: (JSON.parse(main) as string).replace(/^\.\//, ''),
    tunneled: tunneled ? JSON.parse(tunneled) as string[] : [],
    ai: ai ? JSON.parse(ai) as string | null : null,
    typed: typed ? JSON.parse(typed) as Record<string, string> : null,
  }
}

// The visitor an app's worker acts as, for one minute, on one store.
export let granting = (
  secret: string,
  store: string,
  who: Who,
  policy?: number,
  visitor?: Visitor,
) =>
  seal(
    'visit',
    {
      store,
      ...(policy == null ? {} : { policy }),
      ...(who.service ? { service: who.service } : {}),
      person: who.person,
      role: who.role,
      ...(who.roles ? { roles: who.roles } : {}),
      ...(who.via ? { via: who.via } : {}),
      ...(visitor ? { visitor } : {}),
      exp: Math.floor(Date.now() / 1000) + LIFE,
    } satisfies Grant,
    secret,
  )

// The app acting as itself, for the same minute, on the same one store: the
// app entity as the actor, at `editor`, which is what puts it past its own
// `access` mode and no further — the two rules @yaks/member keeps for an
// editor still hold, so `env.APP` writes the app's data and never its roster
// (@yaks/member `guarding`, `governs`). The eid comes from the directory's own
// row for the app, never from the request. It names the visitor the worker
// answers too, whose store a write on a stranger's sample goes to.
export let owning = (
  secret: string,
  store: string,
  app: App,
  visitor?: Pick<Who, 'person' | 'via' | 'arrived'>,
) =>
  granting(
    secret,
    store,
    { person: app.eid, role: 'editor', via: app.eid },
    app.policy,
    visitor?.via
      ? {
        via: visitor.via,
        person: visitor.person,
        ...visitor.arrived ? { arrived: visitor.arrived } : {},
      }
      : undefined,
  )

/** Whether this caller is the app acting as itself rather than as its visitor
 * — the app entity is not a person, so nothing asks the directory to name it
 * and nothing writes a person row for it (graph.ts `#vouching`). Only the
 * kernel's own `owning` grant can say this: a person's eid is never an app's. */
export let itsApp = (who: Who | null, app: App) =>
  !!who && who.person == app.eid

// Whether this request is an app's worker coming back through the service
// binding at all — any app's, whoever the grant names and whether or not it
// still opens. It is the loop guard on the home app's router (apps.ts
// `served`, D-34197): the router's own onward request carries the grant it was
// handed, so this is what keeps a path it just intercepted from arriving back
// at it. `granted` below is the other question — who this grant says the
// caller is — and only its own app can ask that one.
export { bearing }

// The grant an app's worker came back holding, while it lasts: null for none,
// a forged one or an expired one.
let held = async (req: Request, secret: string | undefined) => {
  let sealed = req.headers.get(GRANT)
  if (!sealed || !secret) return null
  let g = await opened<Grant>('visit', sealed, secret)
  return g && g.exp * 1000 > Date.now() ? g : null
}

/** The store a worker's grant was minted for and the visitor it answered,
 * whoever the grant names: the door asks it before `granted`, since a
 * stranger's visit is served from a store that is not the app's own
 * (@yaks/platform/visits `revisited`), and their first write there gives them
 * one (visit.ts `born`). */
export let grantedStore = async (
  req: Request,
  secret: string | undefined,
): Promise<{ store: string; visitor: Visitor | null } | null> => {
  let g = await held(req, secret)
  if (!g) return null
  let visitor = g.visitor ??
    (g.via ? { via: g.via, person: g.person ?? null } : null)
  return { store: g.store, visitor }
}

// Who this request is, when it is an app's own worker coming back through
// its scoped doors — and null for anything else: no header, a forged or
// expired one, or one minted for a store that is not this app's. The app door
// refuses a presented grant that failed, so it never falls back to a visitor.
//
// A grant names the directory revision its role was read at. The revision is
// the whole directory's, and any write anywhere moves it — a file upload's
// usage, another space's member — so a grant read at another revision is not
// refused for that alone: `seat` reads the person's role now, and the grant
// stands at that role, so a seat removed since is still revoked. Without
// `seat`, a grant from another revision is refused.
export let granted = async (
  req: Request,
  secret: string | undefined,
  store: string,
  policy?: number,
  seat?: (person: string) => Promise<Role | null>,
): Promise<Who | null> => {
  let g = await held(req, secret)
  if (!g || g.store != store) return null
  let sealed = req.headers.get(GRANT)!
  let role = g.role ?? null
  let via = g.visitor?.via ?? g.via
  // An anonymous instrument carries no standing to revoke. Its current app
  // mode still decides access; every person/app grant must match authority.
  if (
    policy != null && (g.person != null || g.role != null) &&
    g.policy !== policy
  ) {
    if (!seat || !g.person) return null
    role = await seat(g.person)
  }
  return {
    ...(g.service ? { service: g.service } : {}),
    person: g.person ?? null,
    role,
    ...(g.roles ? { roles: g.roles } : {}),
    via: instrumentEid(
      typeof via == 'string' && via ? via : `visit:${sha256(sealed)}`,
    ),
    ...g.visitor?.arrived ? { arrived: g.visitor.arrived } : {},
  }
}

// The visitor's credentials taken out: the session cookie, leaving every
// other cookie alone, and an `Authorization` that could be ours (asking.ts
// `ours`), which the kernel reads only at an `/api/` door and could be a grant
// to anything the person holds. The app is owed this visit, not the person's
// platform-wide credential; a sender's own `Basic` or bearer reaches it as sent.
let uncredited = (headers: Headers) => {
  if (ours(headers.get('authorization'))) headers.delete('authorization')
  let sent = headers.get('cookie')
  if (!sent) return
  let kept = sent.split(';').map((c) => c.trim())
    .filter((c) => c.split('=')[0] != COOKIE)
  if (kept.length) headers.set('cookie', kept.join('; '))
  else headers.delete('cookie')
}

// The request an app's worker is handed: the visitor's own, minus what only
// the kernel may say and minus the visitor's credentials, plus who is looking
// (session.ts `vouched`, said the same way everything else the kernel serves
// says it) and the two grants — the visitor the worker answers, and the app
// itself.
let handed = async (
  req: Request,
  app: App,
  store: string,
  who: Who,
  secret: string,
  call?: string,
  at?: string,
  source?: string,
) => {
  let headers = new Headers(req.headers)
  let mount = app.mount ?? headers.get(MOUNT)
  let url = new URL(req.url)
  let address = headers.get(ADDRESS)
  if (address) {
    let publicUrl = new URL(address)
    // Routing inserted the app's first segment on an app domain. Keep any
    // subsequent file or sandbox rewrite when putting its public mount back.
    publicUrl.pathname = headers.has(MOUNT)
      ? headers.get(MOUNT)! + url.pathname.split('/').slice(2).join('/')
      : url.pathname
    publicUrl.search = url.search
    url = publicUrl
  }
  // A space's home app is mounted at the root, including requests that
  // arrived through its prefixed alias.
  if (!mount && app.home) {
    mount = '/'
    let prefix = '/' + app.slug
    if (url.pathname.startsWith(prefix + '/')) {
      url.pathname = url.pathname.slice(prefix.length)
    }
  }
  for (let h of [...VOUCH, GRANT, SELF, ADDRESS, WARMING, DISPATCH_TRACE]) {
    headers.delete(h)
  }
  uncredited(headers)
  headers.set('x-yak-app', app.slug)
  headers.set('x-yak-app-eid', app.eid)
  if (mount) headers.set(MOUNT, mount)
  if (who.person) {
    headers.set('x-yak-person', who.person)
    headers.set('x-yak-browsers', (who.browsers ?? []).join(','))
  }
  if (who.role) headers.set('x-yak-role', who.role)
  if (who.roles) headers.set(APP_ROLES, who.roles.join(','))
  if (who.via) headers.set('x-yak-via', who.via)
  let came = heard(headers.get('cookie'), app.eid)
  let arrived = came ? packed(came) : undefined
  if (arrived) headers.set(ARRIVED_HEADER, arrived)
  if (call) headers.set(COMMAND_CALL, call)
  if (at) headers.set(COMMAND_AT, at)
  if (source) headers.set(COMMAND_SOURCE, source)
  headers.set(GRANT, await granting(secret, store, who, app.policy))
  headers.set(SELF, await owning(secret, store, app, { ...who, arrived }))
  let forwarded: RequestInit = new Request(req, { headers })
  return new Request(url, forwarded)
}

// A script that is not there, which is every app that has never deployed a
// worker. The runtime says so in the message's first words and gives nothing
// else to know it by
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/dynamic-dispatch/).
let missing = (e: unknown) =>
  e instanceof Error && e.message.startsWith('Worker not found')

// A namespace bound where it cannot be reached. Dispatch namespaces are
// remote-only, so `wrangler dev` and the workerd probes bind a stub that
// throws `Binding DISPATCH needs to be run remotely` rather than leaving the
// binding off — which is the same fact as no binding at all, this runtime has
// no app workers, and never the app's break (T-34179).
let unreachable = (e: unknown) =>
  e instanceof Error && e.message.includes('needs to be run remotely')

// Neither of those is a worker to serve from: the app's files answer instead.
export let nowhere = (e: unknown) => missing(e) || unreachable(e)

// One break of the app's own making, where its agent reads it — the app's
// store, its serving version, and the members told. Both ways the app's code
// can fall over come through here, because they are one event: a worker that
// answers 500 and a worker that throws are the same app not working. A break
// in a command's run names the command. The runtime failing the dispatch in
// its own words (`opaque`) is no break of the app's: it is the platform's,
// filed there alone.
export let workerBreak = async (
  env: Env,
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
  let dispatch = error instanceof AppWorkerTimeout ? error.dispatch : undefined
  await noted({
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
    script: scriptName(scriptOf(space, app)),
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

// A cookie an app's code may set: one for its own hostname and no wider. A
// `Domain` attribute is always wider — `Domain=ada.yaks.app` reaches every
// name under it, and `Domain=yaks.app` the apex and every space — so a cookie
// that names one is dropped, and so is one named for the platform's session,
// which on the app's own host would stand in front of the visitor's (T-37876).
// Unchecked, an app could sign every visitor of the zone in as the attacker.
let wide = (set: string) => {
  let [pair, ...attrs] = set.split(';')
  return pair.split('=')[0].trim() == COOKIE ||
    attrs.some((a) => /^domain\s*(=|$)/i.test(a.trim()))
}

// The app's answer with those cookies taken off, and untouched otherwise. A
// socket's answer keeps its socket (workerd's `webSocket`, which the rebuilt
// response has to be handed again).
let hostOnly = (res: Response): Response => {
  let sets = res.headers.getSetCookie()
  if (!sets.some(wide)) return res
  let headers = new Headers(res.headers)
  headers.delete('set-cookie')
  for (let s of sets.filter((s) => !wide(s))) headers.append('set-cookie', s)
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
    webSocket: (res as { webSocket?: unknown }).webSocket,
  } as ResponseInit)
}

/** Who an app's worker calls out as (@yaks/egress `Caller`): the app from the
 * directory's row, and the visitor and their role on it from the kernel's own
 * vouch, which a stranger's visit holds none of (@yaks/platform/visits
 * `atApp`). An app serving a declared service command calls out as itself, at
 * `editor` as `owning` acts, so its own connections answer whoever called;
 * the customer still rides along as the person, so a connection of their own
 * stays theirs alone. A service authority on `who` is the kernel's, verified
 * before the worker runs (service-call.ts `callService`, apps.ts). */
let outboundCaller = (
  app: Pick<App, 'eid'>,
  who: Pick<Who, 'person' | 'role' | 'visit' | 'service'>,
): Caller => ({
  app: app.eid,
  level: who.service ? 'editor' : atApp(who).role,
  person: who.person,
})

/** A script in the apps' namespace, run for `app` and its visitor `who`: the
 * namespace's outbound Worker (outbound.ts) is handed `outboundCaller` as the
 * caller of every fetch the script makes, and the call is held to `cpuMs`,
 * an ordinary request's by default. Throws for a script that is not there
 * (`nowhere`). */
export let script = (
  dispatch: Dispatch,
  name: string,
  app: Pick<App, 'eid'>,
  who: Pick<Who, 'person' | 'role' | 'visit' | 'service'>,
  cpuMs = workerLimits.request,
  until?: number,
) => {
  let ran = running()
  return dispatch.get(name, {}, {
    outbound: {
      CALLER: {
        ...outboundCaller(app, who),
        ...until == null ? {} : { until },
        ...ran ? { ran } : {},
      },
    },
    limits: { cpuMs, subRequests: workerLimits.subRequests },
  })
}

/** Start the script serving `app`'s release: the wrapper answers, so none of
 * the app's code is asked anything ({@link WARMING}). */
export let start = (
  env: Pick<Env, 'APEX'>,
  dispatch: Dispatch,
  space: Space,
  app: App,
  signal?: AbortSignal,
): Promise<Response> =>
  script(dispatch, scriptName(scriptOf(space, app)), app, {
    person: null,
    role: null,
  }).fetch(
    new Request(`https://${spaceHost(env, space.slug)}/${app.slug}/`, {
      method: 'HEAD',
      headers: { [WARMING]: '1' },
      signal,
    }),
  )

/** How long a release waits for the script it uploaded to answer. */
export let ANSWERS = 10_000

/** Wait for a script just uploaded to answer a start, before its release goes
 * live. Cloudflare confirms an upload seconds before its namespace runs the
 * script, and refuses each dispatch between in its own words (`opaque`): two
 * releases met visitors so, and a write gets only one send (bug e1871a99).
 * A script that has not answered within {@link ANSWERS} goes live anyway, with
 * a warning, since what keeps it may pass. */
export let answering = async (
  env: Pick<Env, 'APEX' | 'DISPATCH' | 'CLOCK'>,
  space: Space,
  app: App,
): Promise<void> => {
  let { DISPATCH, CLOCK: time = system } = env
  if (!DISPATCH) return
  let until = time.now() + ANSWERS
  let warned = (e: unknown) =>
    defect(e, {
      request: 'release start',
      space: space.slug,
      app: app.slug,
    }, { level: 'warning' })
  try {
    let res = await before(
      new Request(`https://${spaceHost(env, space.slug)}/${app.slug}/`),
      ANSWERS,
      new Error('A release’s worker did not answer its start in time'),
      (req) =>
        retrying(
          () => start(env, DISPATCH, space, app, req.signal),
          req,
          time,
          until,
          warned,
        ),
      time,
    )
    await res.body?.cancel()
  } catch (e) {
    if (!nowhere(e)) warned(e)
  }
}

// The seam (T-33234). `worker.fetch` below is the one line in the whole
// kernel where the code running is the app's and not ours, so it is the one
// place a throw may be filed as the app's break. Everything on either side of
// it — routing, the directory, a store object, the bucket, the dispatch
// binding itself — is the platform's own code, and what falls over there is
// the platform's however loudly the URL names an app.
//
// It used to be left to throw, and index.ts's catch-all filed it by route:
// whatever app the URL named wore every failure that escaped, so evicting a
// Store object on a platform deploy wrote "your app broke" into a customer's
// store, on their version, against their metered writes, to every member of
// their space. The catch-all cannot tell whose code it was; here we know.
//
// Null is "there is no script": no dispatch namespace (local dev), or an app
// that never deployed a worker. A throw is the app's code falling over, and
// what that means is the callers' — it ends the request for the app that owns
// the path (`ran`) and is skipped for the home app's router (`ahead`).
/** What a worker's grant names: its app's store, or for a draft's preview
 * (preview.ts), the branch of it the preview is on, so draft code holds no
 * grant the live app's doors take. */
export let grantee = (space: Space, app: App) =>
  app.branch == null
    ? storeName(space, app)
    : `${storeName(space, app)}@${app.branch}`

let called = <T>(
  env:
    & Pick<Env, 'DISPATCH' | 'SESSION_SECRET' | 'CLOCK'>
    & Partial<Pick<Env, 'STORE'>>,
  space: Space,
  app: App,
  req: Request,
  who: Who,
  wait: keyof typeof workerWaits,
  read: (res: Response) => Promise<T>,
  opts: {
    call?: string
    at?: string
    source?: string
    cpuMs?: number
    browsers?: string[]
    shared?: boolean
    preview?: boolean
    // When the caller must answer by (epoch ms). The worker's wait ends by
    // then, so a caller with its own deadline still hears the worker's
    // timeout, filed on the app, instead of missing its own.
    deadline?: number
    // Awaited last before the send, for a caller whose send must leave in an
    // event of its own (@yaks/durable-object `Durable.turn`).
    turn?: () => Promise<void>
  } = {},
): Promise<T | null> => {
  let { DISPATCH: dispatch, SESSION_SECRET: secret } = env
  if (!dispatch || !secret) return Promise.resolve(null)
  // A release that built no worker has none to ask for. Asking anyway was a
  // lookup of a script nobody uploaded: about 110 ms the first time a name is
  // asked in a place, which is a release's first view (T-124006).
  if (app.worker === '') return Promise.resolve(null)
  let time = env.CLOCK ?? system
  let started = time.now()
  let ms = Math.max(
    0,
    Math.min(workerWaits[wait], (opts.deadline ?? Infinity) - started),
  )
  let age = () => time.now() - started
  let timeout = new AppWorkerTimeout(ms)
  let id = mint()
  let caller: DispatchTiming['caller'] = wait != 'page'
    ? wait
    : opts.preview
    ? 'preview'
    : opts.shared
    ? 'site'
    : 'gateway'
  let stage: DispatchTiming['stage'] = 'identity'
  let attempts: DispatchTiming['attempts'] = []
  // A refused read may be sent again until 15 s past the page's own wait, and
  // `hold` keeps the wait open to match. A read the runtime never refuses keeps
  // its cap, and the caller's deadline still ends everything.
  let reach = Math.min(started + ms + 15_000, opts.deadline ?? Infinity)
  return before(req, ms, timeout, async (req, hold) => {
    if (env.STORE && who.person && who.person !== app.eid) {
      who = opts.browsers
        ? { ...who, browsers: opts.browsers }
        : await browsersOf(ledgerOf({ STORE: env.STORE }), who)
    }
    stage = 'grants'
    let { signal } = req
    let out = await handed(
      req,
      app,
      grantee(space, app),
      who,
      secret,
      opts.call,
      opts.at,
      opts.source,
    )
    signal.throwIfAborted()
    let res
    try {
      let name = scriptName(scriptOf(space, app))
      stage = 'dispatch'
      let send = async (out: Request) => {
        await opts.turn?.()
        out.signal.throwIfAborted()
        let attempt: DispatchTiming['attempts'][number] = { sent: age() }
        attempts.push(attempt)
        out.headers.set(DISPATCH_TRACE, `${id}:${attempts.length}`)
        // The app's own calls back into the kernel end before this wait does
        // (the shim's `sent`), so a stall behind them is filed where it is.
        out.headers.set(TIME_LEFT, String(Math.max(0, ms - age())))
        // A plain `fetch` of the app's own address skips the shim's doors,
        // so the caller carries the same deadline (outbound.ts `fromApp`).
        let response = await script(
          dispatch,
          name,
          app,
          who,
          opts.cpuMs,
          started + ms,
        ).fetch(out, { signal: out.signal })
        attempt.headers = age()
        return response
      }
      // The runtime can refuse a dispatch inside itself, naming only a
      // reference (`opaque`): an app icon failed so after five seconds, and
      // the same read answered in 100 ms when the browser asked again (bug
      // 4d11ab2c). A resend at once can meet the same refusal (bug e1871a99),
      // so a read is sent again until one answers (`retrying`). The caller's
      // deadline ends the resends, and the last refusal answers: a timeout
      // would blame the app. That one is filed as the platform's failure
      // (`workerBreak`). One a resend followed is filed the same, at error
      // level: the platform failed whether or not a resend answered (M-37965).
      // A write keeps its one send.
      let worker = {
        fetch: (out: Request) =>
          retrying(send, out, time, reach, (e) =>
            defect(e, {
              request: `worker ${req.method} ${new URL(req.url).pathname}`,
              space: space.slug,
              app: app.slug,
            }), hold),
      }
      // A shared cache fill can lose a dispatch while the gateway serves the
      // same page. Resend an unanswered read within the page's original
      // deadline.
      res = await elapsed(
        'dispatch_wait',
        () =>
          opts.shared ? resending(worker, out, env.CLOCK) : worker.fetch(out),
      )
    } catch (e) {
      if (nowhere(e)) return null
      throw e
    }
    // The app's wrapper said a call it made into the platform is why it
    // had not answered: the platform's stall, never the app's break.
    let stall = stalledBy(res)
    if (stall) {
      void res.body?.cancel().catch(() => {})
      throw stall
    }
    if (signal.aborted) {
      void res.body?.cancel().catch(() => {})
      signal.throwIfAborted()
    }
    stage = 'response'
    return read(hostOnly(res))
  }, time).catch((error) => {
    if (error === timeout) {
      timeout.dispatch = {
        id,
        caller,
        stage,
        started,
        elapsed: age(),
        attempts: attempts.map((attempt) => ({ ...attempt })),
      }
    }
    throw error
  })
}

// The deadline has already stopped the app request. Tracker intake and
// notifications run after the response, with later catches deduped now.
let timeoutReport = (error: AppWorkerTimeout, report: () => Promise<void>) => {
  reported(error)
  background(
    report().catch((why) =>
      caught(why, { request: 'report an app worker timeout' })
    ),
  )
}

let buffered = async (res: Response) =>
  res.body ? new Response(await res.arrayBuffer(), res) : res

/** Run one declared command in the app's own worker, with the same scoped
 * grants an ordinary visit receives. The caller chooses the actor; a wake
 * runs as the app, while an MCP call runs as its person. A caller asked at
 * the app's own domain names that `root`, and the command runs at it as a
 * visit there would (@yaks/platform/routes `aim`), so what the worker links
 * (a checkout's return, a receipt) is on the address its person uses. */
export let commandWorker = async (
  env: Pick<Env, 'DISPATCH' | 'SESSION_SECRET' | 'APEX' | 'CLOCK'>,
  space: Space,
  app: App,
  who: Who,
  path: string,
  args: Record<string, unknown>,
  opts: {
    call?: string
    at?: string
    source?: string
    root?: string
    turn?: () => Promise<void>
    report?: (req: Request, error: Error) => Promise<void>
  } = {},
): Promise<Response> => {
  let root = new URL(opts.root ?? url(space, app, env))
  let asked = new URL(path.slice(1), root)
  // A root at the hostname's top is the app's own; below it, its path
  // already names the app.
  let req = aim(
    new Request(asked, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(args),
    }),
    asked.host,
    { space, app: root.pathname == '/' ? app : null },
    env,
  )
  let res
  try {
    res = await called(
      env,
      space,
      app,
      req,
      who,
      who.service ? 'service' : 'command',
      buffered,
      { ...opts, cpuMs: workerLimits.command },
    )
  } catch (e) {
    let error = e instanceof Error ? e : new Error(String(e))
    // The runtime refused the call as too deep: it took the depth of a
    // request in flight beside it (`looped`), and nothing reached the app.
    // A run of the store's own puts it down and is run again later, at the
    // store's own depth.
    if (looped(error)) throw new Busy(error.message, LOOPED_WAIT)
    if (error instanceof AppWorkerTimeout) {
      if (opts.report) timeoutReport(error, () => opts.report!(req, error))
    } else await opts.report?.(req, error)
    throw error
  }
  let at = `${space.slug}/${app.slug}`
  // A release that built no worker is the app's to fix, not ours: the
  // command is declared to run in code nobody wrote yet.
  if (!res && app.worker === '') {
    throw refuse(
      'missing',
      `${at} has no worker, so its command at POST ${path} has nothing to ` +
        `run in. Add worker.js beside index.html, answering POST ${path}, ` +
        `and deploy again.`,
    )
  }
  if (!res) {
    let error = new Error('app worker is unavailable')
    await opts.report?.(req, error)
    throw error
  }
  if (!res.ok) {
    // Pass a JSON refusal through as the worker's own words. An unadorned
    // 404 still points the command author to the missing route.
    let told = failed(res.status) ? '' : await toldBy(res)
    let body = told ? '' : await res.text()
    let error = rejected(
      res.status,
      told ||
        (res.status == 404
          ? `${at}'s worker has no route at POST ${path}: it answered 404` +
            `${body ? ` ${body}` : ''}. Answer POST ${path} in the worker, ` +
            `or point the command's worker at a path it serves, and deploy again.`
          : `app worker answered ${res.status}: ${body}`),
    )
    if (failed(res.status)) await opts.report?.(req, error)
    throw error
  }
  return res
}

// The app's code fell over, written where its agent reads it. A no it relayed
// by throwing what a door answered it is not a break, the same rule the
// answered status reads (unseen.ts `refusal`).
let threw = async (
  env: Env,
  space: Space,
  app: App,
  req: Request,
  e: unknown,
) => {
  let error = e instanceof Error ? e : new Error(String(e))
  await workerBreak(env, space, app, req, error)
}

let workerError = async (res: Response) => {
  if (!/json/.test(res.headers.get('content-type') ?? '')) return undefined
  let said = await res.clone().json().catch(() => null) as
    | { error?: string | { message?: unknown } }
    | null
  return said?.error
}

let toldBy = async (res: Response) => {
  let error = await workerError(res)
  // A bare "Not found" still needs the missing-route instructions.
  if (typeof error == 'string') {
    return res.status == 404 && error == 'Not found' ? '' : error
  }
  return typeof error?.message == 'string' ? error.message : ''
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
let failure = (env: Env, req: Request, key: string, response?: Response) => {
  let page = response && !pageRequest(req) ? response : oops(env)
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
// nothing (unseen.ts `refusal`), and a 5xx is not a throw and would otherwise
// go unseen, so it is written here.
let verdict = async (
  env: Env,
  space: Space,
  app: App,
  req: Request,
  answer: Awaited<ReturnType<typeof checked>> | null,
) => {
  if (!answer) return null
  let { res, message } = answer
  if (!message) return res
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
export let ran = async (
  env: Env,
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
    res = await called(env, space, app, req, who, 'page', checked, opts)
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
export let ahead = async (
  env: Env,
  space: Space,
  home: App,
  req: Request,
  who: Who,
): Promise<Response | null> => {
  let res
  try {
    res = await called(env, space, home, req, who, 'router', checked)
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

// ── The upload side: what app_deploy does with a worker.js ─────────────────

// The account's Workers API, and what the platform is allowed to say to it.
// The token is the owner's (T-32781): Workers Scripts Edit for this account,
// set with `wrangler secret put CF_WORKERS_TOKEN`. Until it is set, an app
// with a worker deploys its files and is told what is missing — never a 400
// and never a half-deploy.
export let NEEDS_TOKEN =
  'this app has a worker.js, and the platform has no token to ' +
  'upload it with (CF_WORKERS_TOKEN) — the files are deployed and serving; ' +
  'the worker is not'

export let appAccountCall = (
  env: Env,
  path: string,
  init: RequestInit,
  wait?: (ms: number) => Promise<void>,
): Promise<Response> =>
  appAccount(env, env.CF_WORKERS_TOKEN, env.APP_DISPATCH, path, init, wait)

// The account API's envelope, read (@yaks/cloudflare/api `answered`); kept
// importable from here for the doors that already do.
export { answered }

export let sent = (
  env: Env,
  path: string,
  init: RequestInit,
  wait: (ms: number) => Promise<void> = sleep,
) =>
  appAccountCall(
    env,
    `/workers/dispatch/namespaces/${namespace(env)}/scripts${path}`,
    init,
    wait,
  )

// ── The modules a script is made of (T-34263) ──────────────────────────────
//
// An app's worker is not always one file: a worker compiled from another
// language is a `.wasm` beside the `.js` that imports it, and an app may
// simply split its server code in two. The upload carries every one of them.

/** One module of the app's script: the name it is imported by — which is the
 * app's own path for the file — and its bytes, typed by its name unless it
 * says (`type`), as a compiled `.ts` is JavaScript. */
export type Module = {
  name: string
  bytes: Uint8Array<ArrayBuffer>
  type?: string
}

// What Cloudflare calls each kind of module, by the extension the app gave
// it (wrangler's own `moduleTypeMimeType`). The type is what decides how
// the runtime treats the part: an ES module is linked, a `.wasm` arrives as a
// `WebAssembly.Module` the worker instantiates
// (https://developers.cloudflare.com/workers/runtime-apis/webassembly/javascript/),
// a `.txt` as a string, and anything else as an ArrayBuffer. A wasm part sent
// as JavaScript is a syntax error at upload, which is what a mislabelled
// module looks like from the agent's side. A script the app wrote in
// TypeScript or JSX goes up compiled under its own name (@yaks/esbuild/link
// `serverUpload`), so it is an ES module too.

/** What Cloudflare calls an ES module. */
export let ESM = 'application/javascript+module'

let TYPES: Record<string, string> = {
  js: ESM,
  mjs: ESM,
  ts: ESM,
  mts: ESM,
  cts: ESM,
  tsx: ESM,
  jsx: ESM,
  wasm: 'application/wasm',
  txt: 'text/plain',
}

export let moduleType = (name: string) =>
  TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream'

/** Each of `modules` whose type its name does not say, such as a JSON file
 * imported as a value, which goes up as an ES module: what the wrapper
 * records (`shim`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let bytes = new Uint8Array()
 * assertEquals(
 *   typed([
 *     { name: 'worker.ts', bytes, type: ESM },
 *     { name: 'data.json', bytes, type: ESM },
 *     { name: 'lib.wasm', bytes },
 *   ]),
 *   { 'data.json': ESM },
 * )
 * ```
 */
export let typed = (modules: Module[]) =>
  Object.fromEntries(
    modules.flatMap((m) =>
      m.type && m.type != moduleType(m.name) ? [[m.name, m.type]] : []
    ),
  )

/**
 * The modules the script carries: the app source (default `worker.js`), its
 * imports, and everything those import, read out of the app's own files by
 * `read` the way the runtime links them (@yaks/esbuild `modules`).
 *
 * A specifier naming a file the app never wrote is left out, and Cloudflare
 * refuses the upload naming the module it cannot find — a better sentence
 * than any this could invent, and the deploy is refused either way. A
 * specifier naming one of the upload's own parts is refused as the walk
 * reaches it, whether or not the app wrote that file.
 */
export let carried = async (
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>,
  main = WORKER,
): Promise<Module[]> => {
  let unreserved = (name: string) => {
    if (name == WRAPPER || name == 'metadata') {
      throw refuse(
        'arguments',
        `refused module ${name}: reserved for the platform upload`,
      )
    }
    return read(name)
  }
  let { files } = await modules(unreserved, main)
  return [...files].map(([name, bytes]) => ({ name, bytes }))
}

// The app's worker into the namespace, wearing the shim. Multipart: one
// `metadata` part naming the entry module and the bindings, and one part per
// module named by its own filename
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/platform-examples/,
// https://developers.cloudflare.com/workers/configuration/multipart-upload-metadata/).
//
// The app's scoped doors return through the namespace's outbound worker;
// its script holds no kernel binding. Configured resources come from
// directory records and are resent on every
// deploy. Only secret_text bindings are kept: retaining resources would keep
// a removed binding attached, while secrets cannot be read back to resend
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/bindings/).
// The limits are the platform's, per script and not per plan: an app's worker
// answers a page, so 50ms of CPU and 50 subrequests is roomy for a store read
// and an outside call and small enough that a loop is stopped rather than
// billed
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/custom-limits/).
//
// What it answers is Cloudflare's own name for this release of the script,
// which a deploy keeps beside its file manifest (versions.ts). The account
// API has returned that in several forms — a version id on the versioned upload
// door, a deployment id and an etag on this one — so whichever it hands back
// is read, and none of them is what a rollback restores FROM: putting an app
// back selects the script kept with its version; legacy preparation uses
// Cloudflare having kept anything.
export let upload = async (
  env: Env,
  store: string,
  modules: Module[],
  config: Config = {},
  bound: Bound[] = [],
  durableOwner?: string,
  secrets: Record<string, string> = {},
) => {
  let names = new Set(['metadata', WRAPPER])
  for (let { name } of modules) {
    if (names.has(name)) {
      throw refuse(
        'arguments',
        `refused module ${name}: the upload needs distinct module names`,
      )
    }
    names.add(name)
  }
  let tag: string | undefined
  let archives: string[] = []
  if (!durableOwner) {
    let r = await sent(env, `/${scriptName(store)}`, { method: 'GET' })
    if (r.status == 404) await r.body?.cancel()
    else {
      let details = await answered(r) as {
        script?: { migration_tag?: string; named_handlers?: { name: string }[] }
      }
      tag = details?.script?.migration_tag
      archives = archived(details?.script ?? {})
    }
  }
  let owner = durableOwner
    ? { script_name: durableOwner, dispatch_namespace: namespace(env) }
    : undefined
  let settings = metadata(config, bound, tag, owner, secrets)
  let planned = new Set(retirements(config.migrations).map((r) => r.to))
  let retired: Retirement[] =
    settings.migrations?.steps.flatMap((step) =>
      (step.renamed_classes as Retirement[] ?? []).filter((r) =>
        planned.has(r.to)
      )
    ) ?? []
  let body = new FormData()
  body.append(
    'metadata',
    new Blob([
      JSON.stringify({
        ...settings,
        // Born wearing this release's wrapper, so rewrap.ts passes it by.
        tags: [WRAP],
      }),
    ], { type: 'application/json' }),
  )
  // Each part is named by the module name that imports it, and typed by what
  // it is — a `.wasm` as `application/wasm`, so the runtime compiles it
  // instead of trying to parse it as JavaScript.
  let part = (
    name: string,
    bytes: string | Uint8Array<ArrayBuffer>,
    type: string,
  ) => body.append(name, new Blob([bytes], { type }), name)
  let tunneled = (config.vpc_services ?? []).map((v) => v.binding)
  part(
    WRAPPER,
    shim(config.main, tunneled, config.ai?.binding, typed(modules)) +
      retirementExports([
        ...new Set([...archives, ...retired.map((r) => r.to)]),
      ]),
    ESM,
  )
  for (let m of modules) part(m.name, m.bytes, m.type ?? moduleType(m.name))
  let worker = named(
    await answered(
      await sent(env, `/${scriptName(store)}`, {
        method: 'PUT',
        body,
      }),
    ).catch((e) => {
      throw unloaded(modules, e)
    }),
  )
  return {
    worker,
    retired,
    archives: [...new Set([...archives, ...retired.map((r) => r.to)])],
    tag: settings.migrations?.new_tag ?? tag,
  }
}

// Cloudflare refuses a script that fails as it loads (a syntax error, an
// import of a file the app never wrote, a throw at startup), naming each
// module the failure passed through, by line and column, or by line alone
// where the source ended. When every one is the app's own, the app's code is
// the agent's to fix, so the deploy is refused as the app's error, `app`,
// never as the caller's arguments or our outage; a failure in the wrapper, or
// one naming no module, is ours.
let PLACE = /([\w./@-]+):\d+(?::\d+)?|imported from "([^"]+)"/g

// A module lacking an export another asked for is the one at fault, not the
// place that asked: an app's main module with no default export fails at the
// wrapper's `import app`, and is the app's to fix.
let LACKS =
  /requested module '([^']+)' does not provide an export named '[^']*'(?:\s+at ([\w./@-]+):\d+:\d+)?/

let places = (said: string) => {
  let lacks = said.match(LACKS)
  return lacks
    ? [new URL(lacks[1], `file:///${lacks[2] ?? ''}`).pathname.slice(1)]
    : [...said.matchAll(PLACE)].map((m) => m[1] ?? m[2])
}

let unloaded = (modules: Module[], e: unknown) => {
  let said = e instanceof Error ? e.message.replace(/^cloudflare: /, '') : ''
  let at = places(said)
  let theirs = (name: string) => modules.some((m) => m.name == name)
  return at.length && at.every(theirs)
    ? refuse(
      'app',
      `the app's own code failed to load: ${
        said.replace(/\s+/g, ' ').trim()
      }. Fix that file before retrying the upload.`,
    )
    : e
}

// The release id out of whatever the API answered, and '' when it named none.
let named = (result: unknown) => {
  let r = (result ?? {}) as Record<string, unknown>
  for (let k of ['version_id', 'deployment_id', 'etag']) {
    if (typeof r[k] == 'string' && r[k]) return r[k]
  }
  return ''
}

// The app's worker gone, when its worker.js is (or when the app is). A
// script that was never there is not a failure to delete.
export let drop = async (env: Env, store: string, forever = false) => {
  // Cloudflare otherwise refuses scripts owning Durable Objects. Only app
  // erasure may remove that storage; removing worker.js must not destroy it.
  let r = await sent(
    env,
    `/${scriptName(store)}${forever ? '?force=true' : ''}`,
    {
      method: 'DELETE',
    },
  )
  if (r.status == 404) {
    await r.body?.cancel()
    return
  }
  await answered(r)
}

// ── What the app's code reads as env.NAME (T-33446) ────────────────────────
//
// Each connection an app uses is a binding on its script, by the name its
// `uses` link gives (connections.ts `rebind`): the connection's sentinel, or
// the key itself for a direct link. They are `secret_text` bindings so that a
// direct key can never be read back, and so that a deploy carries them across:
// a later upload replaces the binding list whole, and `keep_bindings:
// ['secret_text']` in `upload` above is what keeps them
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/bindings/).
// A release's upload is born with them (deploy_worker.ts), and nothing but
// `rebind` writes one after. Cloudflare's own list answers names and
// types without values
// (https://developers.cloudflare.com/api/resources/workers_for_platforms/subresources/dispatch/subresources/namespaces/subresources/scripts/subresources/secrets/methods/list/).

export let setSecret = (
  env: Env,
  store: string,
  name: string,
  value: string,
) =>
  sent(env, `/${scriptName(store)}/secrets`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, text: value, type: 'secret_text' }),
  }).then(answered)

// The names, and only the names: whatever the API hands back, this reads the
// name off each row and drops the rest, so no value can leave here even if a
// later API decides to echo one. Null is no script: an app with no worker has
// nowhere to bind anything.
export let secrets = async (
  env: Env,
  store: string,
): Promise<string[] | null> => {
  let r = await sent(env, `/${scriptName(store)}/secrets`, {})
  if (r.status == 404) {
    await r.body?.cancel()
    return null
  }
  let got = await answered(r) as { name?: unknown }[] | null
  return (got ?? []).map((s) => String(s.name ?? '')).filter(Boolean)
}

export let dropSecret = (env: Env, store: string, name: string) =>
  sent(env, `/${scriptName(store)}/secrets/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  }).then(answered)
