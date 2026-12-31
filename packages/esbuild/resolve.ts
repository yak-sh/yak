// Which version of each npm package a lock pins, as an install chooses them,
// read from the registry's documents alone: one version of each name, flat,
// a range read as npm reads it. ./npm.ts installs what these name; a host
// with no installer (a Worker) pins an app's packages with `resolved` and
// leaves the tarballs to the compile that first needs each.
import { maxSatisfying } from 'semver'
import { REGISTRY } from './home.ts'

// How long the registry has to answer, in ms.
export let WAIT = 30_000

export type Version = {
  dependencies?: Record<string, string>
  dist?: { tarball?: string }
}
export type Metadata = {
  'dist-tags': Record<string, string>
  versions: Record<string, Version>
}

/** The version a range asks for, as npm reads it: a tag, an exact version or
 * the newest the range allows. */
export let resolve = (range: string, meta: Metadata): string | undefined =>
  range == 'latest' || range == '*'
    ? meta['dist-tags'].latest
    : range in meta.versions
    ? range
    : meta['dist-tags'][range] ??
      maxSatisfying(Object.keys(meta.versions), range) ?? undefined

/** A package's document at the registry. */
export let documentAt = (registry: string, name: string): string =>
  `${registry}/${
    name.startsWith('@') ? `@${encodeURIComponent(name.slice(1))}` : name
  }`

/** `url`'s answer read by `read`, or a line saying the registry did not
 * answer within `WAIT`. */
export let asked = async <T>(
  get: typeof fetch,
  url: string,
  read: (response: Response) => Promise<T>,
  init: RequestInit = {},
): Promise<T> => {
  try {
    return await read(
      await get(url, { ...init, signal: AbortSignal.timeout(WAIT) }),
    )
  } catch (e) {
    if ((e as Error).name != 'TimeoutError') throw e
    throw new Error(`the registry did not answer ${url} within ${WAIT / 1000}s`)
  }
}

/** The registry's document for `name`, its abbreviated form. */
export let metadata = (
  ask: <T>(
    url: string,
    read: (response: Response) => Promise<T>,
    init?: RequestInit,
  ) => Promise<T>,
  url: string,
  name: string,
): Promise<Metadata> =>
  ask(url, async (r) => {
    if (r.ok) return await r.json() as Metadata
    await r.body?.cancel()
    throw new Error(
      `the registry answered ${r.status} for "${name}"` +
        (r.status == 404
          ? ' (no such package: check its name in package.json)'
          : ''),
    )
  }, {
    headers: {
      accept:
        'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8',
    },
  })

/** The version of each package `want` names (name to range) and of each it
 * needs, one of each name, as ./npm.ts `install` chooses them, asking the
 * registry for documents and never a tarball. `warnings` names each package
 * no version of satisfies its range, or that could not be read.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let docs: Record<string, unknown> = {
 *   a: { 'dist-tags': { latest: '1.2.0' }, versions: {
 *     '1.1.0': {}, '1.2.0': { dependencies: { b: '^2.0.0' } },
 *   } },
 *   b: { 'dist-tags': { latest: '3.0.0' }, versions: { '2.1.0': {}, '3.0.0': {} } },
 * }
 * let get = (url: string | URL | Request) =>
 *   Promise.resolve(Response.json(docs[String(url).split('/').pop()!]))
 * assertEquals(
 *   await resolved({ a: '^1.0.0' }, get as typeof fetch, 'https://r.test'),
 *   { pins: { a: '1.2.0', b: '2.1.0' }, warnings: [] },
 * )
 * ```
 */
export let resolved = async (
  want: Record<string, string>,
  get: typeof fetch = fetch,
  registry: string = REGISTRY,
  through: typeof asked = asked,
): Promise<{ pins: Record<string, string>; warnings: string[] }> => {
  let pins: Record<string, string> = {}
  let warnings: string[] = []
  let asking = new Set<string>()
  let ask = <T>(
    url: string,
    read: (response: Response) => Promise<T>,
    init?: RequestInit,
  ) => through(get, url, read, init)
  // Whoever names a package first waits for it, so the roots wait for all of
  // them. Nobody else does: two that need each other would wait forever.
  let one = async (name: string, range: string): Promise<void> => {
    if (asking.has(name)) return
    asking.add(name)
    try {
      let meta = await metadata(ask, documentAt(registry, name), name)
      let version = resolve(range, meta)
      let release = version ? meta.versions[version] : undefined
      if (!version || !release) {
        warnings.push(`no version of ${name} satisfies ${range}`)
        return
      }
      pins[name] = version
      await Promise.all(
        Object.entries(release.dependencies ?? {}).map(([dep, r]) =>
          one(dep, r)
        ),
      )
    } catch (e) {
      warnings.push(`could not resolve ${name}: ${(e as Error).message}`)
    }
  }
  await Promise.all(
    Object.entries(want).map(([name, range]) => one(name, range)),
  )
  return { pins, warnings }
}
