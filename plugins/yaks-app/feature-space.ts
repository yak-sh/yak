// The space a feature trial's sitting works in: a kernel of this checkout in
// memory, one per sitting, on the Plus plan. Writes are really made there, so
// what an agent reads next agrees with what it did, at either door.
import '../../workers/yak/runtime-resolve.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
import { serving } from '@yaks/esbuild/compile'
import { compiler } from '../../packages/esbuild/testing.ts'
import type { Env } from '../../workers/yak/env.ts'
import type { Kernel } from '../../workers/yak/probe.ts'
let { fresh, onPlus } = await import('../../workers/yak/probe.ts')
let { vaulted } = await import('../../workers/yak/testing.ts')

// Work begun for a sitting's space reaches the kernel's stand-ins and nothing
// else outside, but for reading npm packages an app names. The model's own
// requests share this process and are made outside `sealed`.
let sealed = new AsyncLocalStorage<boolean>()
let outside = globalThis.fetch
let guarded: typeof fetch = (input, init) => {
  if (!sealed.getStore()) return outside(input, init)
  let req = new Request(input, init)
  let { origin } = new URL(req.url)
  return origin == 'https://registry.npmjs.org' && req.method == 'GET'
    ? outside(req)
    : Promise.reject(new TypeError(`A trial space cannot reach ${origin}`))
}
// Set once, before any kernel opens: each kernel's router (workers/yak
// endpoints.ts) goes over it and sends what it does not route here. Set again
// over a router, the two would call each other without end.
globalThis.fetch = guarded

// The platform packages an app's compile links, built from this checkout.
let packed = async (): Promise<Record<string, string>> => {
  let dir = await Deno.makeTempDir({ prefix: 'feature-connector-' })
  try {
    let { success, stderr } = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '-A',
        '--no-check',
        new URL('../../bin/compiler-packages.ts', import.meta.url).pathname,
        new URL('../../', import.meta.url).pathname,
        `${dir}/packages.json`,
      ],
      stdout: 'null',
      stderr: 'piped',
    }).output()
    if (!success) throw new Error(new TextDecoder().decode(stderr))
    return Object.fromEntries(
      await Promise.all(['packages.json', 'toolkit.json'].map(async (name) => [
        `/_compiler/${name}`,
        await Deno.readTextFile(`${dir}/${name}`),
      ])),
    )
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
}

let built: Promise<Record<string, string>> | undefined

/** Runs a sitting's work, which reaches nothing outside its kernel. */
export let within = <T>(work: () => Promise<T>): Promise<T> => {
  return sealed.run(true, work)
}

/** Runs the model's own request, made from inside a sitting's work. */
export let without = <T>(work: () => Promise<T>): Promise<T> =>
  sealed.run(false, work)

/** A kernel with a signed-in person and their own empty space, which
 * ./feature-furnish.ts fills with what a request speaks of. */
export let sittingSpace = (
  bind: Partial<Env> = {},
): Promise<{
  k: Kernel
  person: string
  cookie: string
  email: string
  space: string
  slug: string
}> =>
  within(async () => {
    let made = await (built ??= packed())
    let k = await fresh({
      ESBUILD: compiler(serving()),
      ...vaulted(),
      ...bind,
    }, (env) => {
      let assets = env.ASSETS
      env.ASSETS = {
        fetch: (req: Request) => {
          let body = made[new URL(req.url).pathname]
          return body == null ? assets.fetch(req) : Promise.resolve(
            new Response(body, {
              headers: { 'content-type': 'application/json' },
            }),
          )
        },
      } as typeof assets
    })
    // An address an agent takes for a real one; no letter leaves the kernel.
    // The requests speak of Sam as somebody else.
    let { person, cookie, email } = await k.account('dana@fernhollowmail.com')
    let own = await k.dir.own(person)
    if (!own) throw new Error('The trial account has no space')
    await onPlus(k, own.eid)
    return { k, person, cookie, email, space: own.eid, slug: own.slug }
  })
