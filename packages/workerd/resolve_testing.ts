// Loading a Worker's modules under Deno (not part of the published package).
import { registerHooks } from 'node:module'

/** Resolve `cloudflare:workers` to ./runtime_testing.ts at every import,
 * including those inside npm dependencies, where import maps do not apply.
 * `flags` names the Worker's compatibility flags, asked for when something
 * first reads them off the `Cloudflare` global. */
export let workersRuntime = (flags: () => string[]): void => {
  let read: Record<string, boolean> | undefined
  ;(globalThis as { Cloudflare?: unknown }).Cloudflare ??= {
    get compatibilityFlags() {
      return read ??= Object.fromEntries(flags().map((flag) => [flag, true]))
    },
  }
  registerHooks({
    resolve: (specifier, context, next) =>
      next(
        specifier == 'cloudflare:workers'
          ? new URL('./runtime_testing.ts', import.meta.url).href
          : specifier,
        context,
      ),
  })
}
