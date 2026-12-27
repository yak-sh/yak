// @yaks/directory's own effects, in every store that lists it, and beside them
// in the directory what this Worker still does for it (./directory-work.ts).
// App stores list the package too, so that work is loaded by the first of its
// effects to run, not as a store wakes.
import type { Handlers } from '@yaks/effects'
import { effects as packaged, type Lent } from '@yaks/directory/effects'
import { working as names } from '@yaks/directory/work-names'
import type { Options } from './store.ts'

/** The effects ./directory-work.ts handles in this environment. */
export let working = (env: Options['store']['env']): string[] =>
  names({
    artwork: !!(env.RASTER && env.BLOBS),
    stores: !!env.STORE,
    carries: !!(env.BUILDER && env.WIRE),
  })

// Its handlers are made once for a store: some share what they are doing
// between runs, as an app's icon is drawn one at a time.
let work = (at: Options['store']): Handlers => {
  let made: Handlers | undefined
  let handlers = async () => {
    let { owned } = await import('./directory-work.ts')
    return made ??= owned(at)
  }
  return Object.fromEntries(
    working(at.env).map((name) => [
      name,
      async (...args: Parameters<Handlers[string]>) =>
        await (await handlers())[name](...args),
    ]),
  )
}

export let effects = (host: unknown, options: Options & Lent): Handlers => ({
  ...packaged(host, options),
  ...options.store?.meta ? work(options.store) : {},
})
