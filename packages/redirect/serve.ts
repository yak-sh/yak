// The redirect host's process, behind Caddy (./Caddyfile), which holds the
// certificates. Run it with `deno run -A packages/redirect/serve.ts`, given
// REDIRECT_LIST, the URL of the list; REDIRECT_KEY, the bearer it is fetched
// with; REDIRECT_COPY, the file or object name; REDIRECT_BUCKET, for a Cloud
// Storage object instead of a file; REDIRECT_CERTIFICATES, for a load balancer
// at Google, whose certificates this then keeps (./certificates.ts), and
// REDIRECT_FRONT, that load balancer's address; HOST (127.0.0.1) and PORT
// (8080), for visitors; and ASK_PORT (9123), for Caddy's questions.
import { pause } from '@yaks/fp'
import { allowed, held, type Ports, sent } from './mod.ts'
import { certificates, type Report, telling } from './certificates.ts'
import { answered, handshakes } from './reach.ts'
import { identified } from './google.ts'
import { objectCopy } from './storage.ts'

let EVERY = 60_000

let fileCopy = (copy: string): Pick<Ports, 'read' | 'keep'> => ({
  read: async () => {
    try {
      return JSON.parse(await Deno.readTextFile(copy))
    } catch (e) {
      if (e instanceof Deno.errors.NotFound) return undefined
      throw e
    }
  },
  // Moved into place, so a copy is never half written.
  keep: async (all) => {
    await Deno.writeTextFile(`${copy}.next`, JSON.stringify(all))
    await Deno.rename(`${copy}.next`, copy)
  },
})

if (import.meta.main) {
  let set = (name: string) => {
    let value = Deno.env.get(name)
    if (!value) throw new Error(`${name} is not set`)
    return value
  }
  let list = set('REDIRECT_LIST')
  let key = set('REDIRECT_KEY')
  let copy = set('REDIRECT_COPY')
  let bucket = Deno.env.get('REDIRECT_BUCKET')
  let drained = Deno.env.get('REDIRECT_DRAIN') == '1'
  let names = held({
    fetch: async () => {
      let r = await fetch(list, {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10_000),
      })
      if (!r.ok) {
        await r.body?.cancel()
        throw new Error(`redirect: the list answered ${r.status}`)
      }
      return await r.json()
    },
    ...(bucket ? objectCopy(bucket, copy) : fileCopy(copy)),
    failed: (error) => console.error(error),
  })
  let report: Report = async (standing) => {
    let r = await fetch(list, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(standing),
      signal: AbortSignal.timeout(10_000),
    })
    await r.body?.cancel()
    if (!r.ok) throw new Error(`redirect: the report answered ${r.status}`)
  }
  let failed = (error: unknown) => console.error(error)
  let map = Deno.env.get('REDIRECT_CERTIFICATES')
  let front = map && set('REDIRECT_FRONT')
  let tell = telling({ report, failed })
  // Caddy gets a name's certificate at its first visit, so there every name is
  // ready as it is.
  let certify = map
    ? certificates({
      map,
      send: identified(),
      points: answered(),
      serves: handshakes(front!),
      report,
      failed,
    })
    : (all: string[]) =>
      tell(new Map(all.map((name) => [name, { ready: true }])))
  await names.load()
  Deno.serve(
    {
      port: Number(Deno.env.get('PORT') ?? 8080),
      hostname: Deno.env.get('HOST') ?? '127.0.0.1',
    },
    (req) => {
      if (new URL(req.url).pathname == '/.well-known/yak-redirect-ready') {
        return new Response(null, { status: drained ? 503 : 204 })
      }
      return drained ? new Response(null, { status: 503 }) : sent(req, names.to)
    },
  )
  Deno.serve(
    { port: Number(Deno.env.get('ASK_PORT') ?? 9123), hostname: '127.0.0.1' },
    (req) => allowed(req, names.to),
  )
  // Certificates are kept beside the list, never holding it up.
  let certifying = false
  for (;;) {
    await names.refresh()
    if (!certifying) {
      certifying = true
      certify(names.all()).catch(failed).finally(() => certifying = false)
    }
    await pause(EVERY)
  }
}
