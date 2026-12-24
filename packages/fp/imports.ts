// The module-loading boundary. Observers see specifiers before loading, including
// cached modules; with no observer a load only delegates to the runtime.
let listeners = new Set<(specifier: string) => void>()

export let watchImports = (
  listener: (specifier: string) => void,
): () => void => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Notify observers without loading, for a loader's own cache hits. */
export let imported = (dependencies: string[]): void => {
  if (!listeners.size) return
  for (let dependency of dependencies) {
    for (let listener of listeners) listener(dependency)
  }
}

type Lent = Record<string, () => unknown>
let lent: Lent = {}

/** Answer imports of these modules, by address, with the ones a program
 * already holds: a bundle lends its own, so nothing it imports by a computed
 * address is loaded a second time from source. */
export let lend = (modules: Lent): void => {
  lent = modules
}

let load = (specifier: string, options?: ImportCallOptions) =>
  Object.hasOwn(lent, specifier)
    ? Promise.resolve(lent[specifier]())
    : import(specifier, options)

export let importing = (
  specifier: string,
  dependencies: string[] = [specifier],
  options?: ImportCallOptions,
  // deno-lint-ignore no-explicit-any -- a computed module has no static export shape
): Promise<any> => {
  imported(dependencies)
  return load(specifier, options)
}

/** Import several modules as one module graph, but for those a program lent.
 * Deno otherwise builds a graph per concurrent import, finding what they share
 * again for each. */
export let together = async (specifiers: string[]): Promise<unknown[]> => {
  imported(specifiers)
  let rest = specifiers.filter((s) => !Object.hasOwn(lent, s))
  let source = rest.map((s, i) =>
    `export * as m${i} from ${JSON.stringify(s)};`
  ).join('\n')
  let made = rest.length
    ? await import(`data:application/javascript,${encodeURIComponent(source)}`)
    : {}
  return Promise.all(specifiers.map((s) => {
    let at = rest.indexOf(s)
    return at < 0 ? load(s) : made[`m${at}`]
  }))
}
