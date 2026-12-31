// The redirect host's process, behind Caddy (./Caddyfile), which holds the
// certificates. Run it with `deno run -A packages/redirect/serve.ts`, given
// REDIRECT_LIST, the URL of the list; REDIRECT_KEY, the bearer it is fetched
// with; REDIRECT_COPY, the file or object name; REDIRECT_BUCKET, for a Cloud
// Storage object instead of a file; HOST (127.0.0.1) and PORT
// (8080), for visitors; and ASK_PORT (9123), for Caddy's questions.
import { pause } from '@yaks/fp'
import { allowed, held, type Ports, sent } from './mod.ts'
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
  for (;;) {
    await names.refresh()
    await pause(EVERY)
  }
}
