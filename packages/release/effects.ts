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
import type { AppAccount } from '@yaks/cloudflare/app-scripts'
import type { Env as Compiling } from '@yaks/esbuild/app-compiler'

/** What a host lends @yaks/release's effects. */
export type Lent = {
  /** the account the apps' workers are uploaded to */
  scripts?: AppAccount
  /** what compiles the toolkit and keeps it */
  compiler?: Compiling
}

// Cloudflare or a service of ours not answering for now.
let silent = (error: unknown) => error instanceof Unavailable || unheard(error)

/** Each effect whose loan the host gives. */
export let effects = (
  _host: unknown,
  { scripts, compiler }: Lent = {},
): Handlers => ({
  ...scripts ? { wrap_scripts: wrapping(scripts) } : {},
  ...compiler ? { keep_toolkit: keeping(compiler) } : {},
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
