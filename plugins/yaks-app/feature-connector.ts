// The yaks.app connector of this checkout for the feature trial, served by a
// kernel in memory. Each sitting gets a space of its own, where its writes are
// really made, so what it reads next agrees with what it did.
import '../../workers/yak/runtime-resolve.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
import { connect } from '@yaks/mcp-client'
import { serving } from '@yaks/esbuild/compile'
import { compiler } from '../../packages/esbuild/testing.ts'
import { type ConnectedDoor, doorOf } from '../../packages/trial/feature-run.ts'
let { bearerFor, fresh, onPlus } = await import('../../workers/yak/probe.ts')

// Work begun for a sitting's space reaches the kernel's stand-ins and nothing
// else outside, but for reading npm packages an app names. The model's own
// requests share this process and are made outside `sealed`.
let sealed = new AsyncLocalStorage<true>()
let outside = globalThis.fetch
let guarded: typeof fetch = (input, init) => {
  if (!sealed.getStore()) return outside(input, init)
  let req = new Request(input, init)
  let { origin } = new URL(req.url)
  return origin == 'https://registry.npmjs.org' && req.method == 'GET'
    ? outside(req)
    : Promise.reject(new TypeError(`A trial space cannot reach ${origin}`))
}

// The platform packages an app's compile links, built from this checkout.
let packages = async (): Promise<Record<string, string>> => {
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

// No browser runs here: every page opens, blank and without errors.
let BROWSER = {
  fetch: () =>
    Promise.resolve(Response.json({
      image: '',
      shots: [],
      text: '',
      status: 200,
      duration: 200,
      loading: 'complete',
      console: [],
      errors: [],
      dialogs: [],
      accessibility: { problems: [], review: [] },
    })),
}

let space = (built: Record<string, string>): Promise<ConnectedDoor> =>
  sealed.run(true, async () => {
    let compile = serving()
    let k = await fresh(
      { ESBUILD: compiler(compile), BROWSER },
      (env) => {
        let assets = env.ASSETS
        env.ASSETS = {
          fetch: (req: Request) => {
            let body = built[new URL(req.url).pathname]
            return body == null ? assets.fetch(req) : Promise.resolve(
              new Response(body, {
                headers: { 'content-type': 'application/json' },
              }),
            )
          },
        } as typeof assets
      },
    )
    let them = await k.account('sam@example.com')
    let bearer = await bearerFor(k, them.cookie)
    let server = connect({ name: 'door', url: `https://${k.host}/mcp` }, {
      token: () => bearer,
      fetch: async (input, init) => {
        let req = new Request(input, init)
        let { host, pathname, search } = new URL(req.url)
        return await k.at(host, pathname + search, {
          method: req.method,
          headers: Object.fromEntries(req.headers),
          ...req.body ? { body: await req.text() } : {},
        })
      },
    })
    let door = await doorOf(server)
    let said = await server.call('app_list', {})
    let [own] = JSON.stringify(said).match(
      /(?<="spaces":\[\{"eid":")[0-9a-f-]{36}/,
    ) ?? []
    if (!own) throw new Error('The trial account has no space')
    await onPlus(k, own)
    return {
      ...door,
      call: (name: string, args: Record<string, unknown>) =>
        sealed.run(true, () => door.call(name, args)),
      close: () =>
        sealed.run(true, async () => {
          await door.close()
          await k.stop()
        }),
    }
  })

/** This checkout's connector, with a fresh Plus space for each sitting. */
export let connector = async (): Promise<ConnectedDoor> => {
  if (globalThis.fetch != guarded) {
    outside = globalThis.fetch
    globalThis.fetch = guarded
  }
  let built = await packages()
  return { ...await space(built), open: () => space(built) }
}
