export type Runtime = 'browser' | 'workers' | 'node'

export type RuntimeManifest = {
  exports?: string | Record<string, string>
  runs?: Record<string, Runtime[]>
  resources?: string[]
}

/** Published subpaths used as roots by a runtime's program or catalog.
 * Other exports can still be reached and checked through imports. */
export let runtimeExports = (pkg: RuntimeManifest, runtime: Runtime) => {
  let exports = typeof pkg.exports == 'string'
    ? { '.': pkg.exports }
    : pkg.exports ?? {}
  return Object.entries(exports).filter(([key]) =>
    pkg.runs?.[key]?.includes(runtime)
  )
}
