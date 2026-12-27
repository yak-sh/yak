import { sha256 } from '@yaks/graph/sha256'
import { TIME_LEFT } from '@yaks/workerd/fetch'
import { STALLED, uploadLimits } from '@yaks/store/app-worker'
import { WORKER } from '@yaks/platform/file-rules'
import { GRANT } from '@yaks/platform/routes'

/** Header carrying the app's own request-scoped grant into the wrapper. */
export let SELF: string = 'x-yak-app-grant'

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
// meters the call against the space's budget (@yaks/serving/store-models). The Cloudflare account's
// own Workers AI binding is never on an app's script.
/** The header the kernel starts an app's worker with, ahead of a person
 * opening the app (app-warm.ts): the wrapper answers it before the app's
 * code is asked anything, so the app's isolate is up and nothing it serves
 * has run. */
export let WARMING: string = 'x-yak-warm'
export let DISPATCH_TRACE: string = 'x-yak-dispatch-trace'

// `typed` is each module the script carries whose type its name does not say
// (`typed` below): Cloudflare hands a script's modules back untyped, so the
// wrapper is where the wrap pass (rewrap.ts) reads them again.
export let shim = (
  main = WORKER,
  tunneled: string[] = [],
  ai: string | null = null,
  typed: Record<string, string> = {},
): string =>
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

export let SHIM: string = shim()

// The wrapper's version, as the tag a script wears in the namespace: the
// shim's own text and the limits it is uploaded with, hashed with stand-ins
// for what each app gives it. An app's modules are its own, but the wrapper
// and its limits are the platform's, so a release that changes either owes
// every script already uploaded the new one (rewrap.ts).
export let WRAP: string = 'wrap-' +
  sha256(
    shim('$main', ['$door'], '$ai', { $module: '$type' }) +
      JSON.stringify(uploadLimits),
  ).slice(0, 16)

/** What a wrapper `shim` wrote wraps (the app's entry module, its tunneled
 * doors, its models' name and the modules its names do not type), read back
 * off the lines it spells them on, or null where `text` is not such a
 * wrapper. A wrapper older than a door says nothing of it, and had none; one
 * older than its `TYPED` line recorded no types, so its `typed` is null. */
export let wrapping = (text: string): {
  main: string
  tunneled: string[]
  ai: string | null
  typed: Record<string, string> | null
} | null => {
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
