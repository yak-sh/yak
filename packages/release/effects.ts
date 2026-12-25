// The `@yaks/release/effects` facet: what a directory of apps owes the releases
// it serves. Loaded by every store that lists the package, so the code each
// needs is imported as it first runs.
import {
  effectInvocation,
  type Handlers,
  maintenance,
  patient,
} from '@yaks/effects'
import { unheard } from '@yaks/graph/errors'
import { Unavailable } from '@yaks/cloudflare/api'
import { evicted } from '@yaks/durable-object/resets'
import { Unsent } from '@yaks/host/senders'
import type { AppAccount } from '@yaks/cloudflare/app-scripts'
import type { Env as Compiling } from '@yaks/esbuild/app-compiler'

/** A release to make again (`release_remake`): an app, the release it serves,
 * and the fence the last run took. */
export type Remake = { app: string; source: string; fence?: string | null }

/** How a remake ended: with nothing, or with what stopped it, as data, since
 * an error crossing an RPC loses its name. */
export type Ended = {
  error?: { name: string; message: string; stack?: string }
}

/** What a host lends @yaks/release's effects. */
export type Lent = {
  /** the account the apps' workers are uploaded to */
  scripts?: AppAccount
  /** what compiles the toolkit and keeps it */
  compiler?: Compiling
  /** what makes a release again, holding the keys a release needs */
  remakes?: { remake(job: Remake): Promise<Ended> }
}

// Cloudflare or a service of ours not answering for now.
let silent = (error: unknown) => error instanceof Unavailable || unheard(error)

/** Each effect whose loan the host gives. */
export let effects = (
  _host: unknown,
  { scripts, compiler, remakes }: Lent = {},
): Handlers => ({
  ...scripts ? { wrap_scripts: wrapping(scripts) } : {},
  ...compiler ? { keep_toolkit: keeping(compiler) } : {},
  ...remakes ? { remake_release: remaking(remakes) } : {},
})

// A package already kept is not compiled again, so a repeated run costs reads.
let keeping = (env: Compiling) =>
  maintenance(patient(async () => {
    let [{ compiling }, { keptToolkit }, { appStarter }] = await Promise.all([
      import('./compiler.ts'),
      import('@yaks/esbuild/hashed'),
      import('./app-starter.ts'),
    ])
    await keptToolkit(compiling(env), appStarter('')['package.json'])
  }, silent))

// A run cut off left its fence on the row, and the next lifts it. A deploy that
// replaces what makes the release cuts the call off: asked again, not reported.
let remaking = (remakes: NonNullable<Lent['remakes']>) =>
  maintenance(patient(async ({ entity }, tx, write) => {
    let [row] = await tx.get([entity.eid], ['release_remake'])
    let job = row?.release_remake as Remake | undefined
    if (!job) return
    let { app, source, fence } = job
    let { error } = await remakes.remake({ app, source, fence })
      .catch((e) => {
        if (!evicted(e)) throw e
        throw new Unsent(`the remake was cut off: ${e}`)
      })
    if (error) throw Object.assign(new Error(error.message), error)
    await write([{ entity, $delete: true }])
  }, silent))

// Each script is a run of its own, so one that fails is tried again alone. One
// run twice finds the wrapper there and writes nothing.
let wrapping = (env: AppAccount) =>
  maintenance(patient(async ({ entity, invocation }, _tx, write) => {
    let { rewrap, stale } = await import('./rewrap.ts')
    let script = invocation?.args?.script
    if (typeof script == 'string') {
      if (await rewrap(env, script)) {
        console.log(`yak-wrap: ${script} rewrapped`)
      }
      return
    }
    let names = await stale(env)
    if (!names.length) return
    console.log(`yak-wrap: ${names.length} to rewrap`)
    await write(
      names.map((script) =>
        effectInvocation('wrap_scripts', entity.eid, undefined, { script })
      ),
    )
  }, silent))
