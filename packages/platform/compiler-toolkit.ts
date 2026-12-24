// Which toolkit a release's compile was made of, and whether the platform
// serving it still has that toolkit (T-139858).
//
// A compile reaches the toolkit packages its package.json names and theirs,
// and its pages import them as shared modules named by their bytes, so a
// release keeps the toolkit it was compiled with for as long as it serves.
// A fix in a shared package reached an app only when it next deployed. Now a
// compile records the source digest of each toolkit package it reached
// (`RECORD`, app-compiler.ts), and the platform's own digests ride beside its
// catalog (`_compiler/toolkit.json`, bin/compiler-packages.ts). A page served
// from a release whose record differs from them, or that was compiled before
// compiles kept one, has that release made again as itself, compiled by the
// toolkit serving it now. The compiler's own source is among the digests
// (@yaks/esbuild `COMPILER`), so a change in what pages compile to reaches
// every app the same way (app-rerelease.ts `recompileRelease`, apps.ts `refresh`):
// the next page is the fixed one, and nobody recompiles anything by hand.
//
// A copy of a published app is left as it is: it takes the packages its
// publication was compiled with (@yaks/platform/hashed `Hashed.pinned`), so a
// toolkit that has changed an interface since cannot break an install. It
// moves when it takes another publication or its owner deploys it.
import {
  COMPILER,
  toolkitOf,
  type Toolkits,
  toolkits,
} from '@yaks/esbuild/plan'
import type { Fetcher } from './door.ts'
import { type Host, url } from './host.ts'
import { atRelease } from './release-objects.ts'
import { IMPORTS } from './fingerprint.ts'
import { pinnedToolkit, repairable } from './hashed.ts'
import {
  r2RawObjects,
  type ReleaseEnv,
  releaseIndex,
  servedObjects,
} from './bucket.ts'
import { BUILT } from './versions.ts'
import { sharing } from '@yaks/workerd/shared'
import { invocationKey } from '@yaks/workerd/defects'
import { digest } from '@yaks/graph/sha256'

/** What reading the toolkit takes from a host. */
export type ToolkitEnv = Host & { ASSETS: Fetcher }

/** Where a release keeps the digests of the toolkit it was compiled with. */
export let RECORD: string = `${BUILT}.toolkit.json`
let COMPILED = `${BUILT}.compile.json`

// Read once per invocation, never kept past it. A kernel's assets are its own
// version's, but a Store or Builder host reaches them through a binding to the
// kernel (@yaks/platform/object-hosts `ObjectAssets`) that answers for whichever
// kernel serves now, and its isolate outlives a kernel's deploy. Kept per
// binding there, a Store went on compiling with the toolkit of the kernel
// before: its remake made a release the new toolkit compiled again with the
// old one, whose modules lacked what the app imported. A kernel whose assets
// hold no toolkit.json (a probe's) reads the digests out of its catalog.
let kits = new WeakMap<object, WeakMap<Fetcher, Toolkits>>()
let asset = async (env: ToolkitEnv, path: string) => {
  let r = await env.ASSETS.fetch(new Request(url(env, path)))
  if (r.ok) return await r.json()
  await r.body?.cancel()
  return null
}

/** The toolkit the kernel serving now compiles with. */
export let current = (
  env: ToolkitEnv,
): Promise<Toolkits> => {
  let scope = invocationKey() ?? {}
  let kept = kits.get(scope) ?? new WeakMap()
  kits.set(scope, kept)
  return sharing(kept, env.ASSETS, async () => {
    let made = await asset(env, '/_compiler/toolkit.json')
    if (made) return made as Toolkits
    let catalog = await asset(env, '/_compiler/packages.json')
    if (catalog) return toolkits(catalog as Parameters<typeof toolkits>[0])
    throw new Error('no compiler toolkit among the assets')
  })
}

/** Forget the toolkit this invocation read, so the next {@link current}
 * asks the kernel serving now: the one read may be the kernel a deploy is
 * replacing (app-compiler.ts `serving`). */
export let reread = (env: Pick<ToolkitEnv, 'ASSETS'>): void => {
  let scope = invocationKey()
  if (scope) kits.get(scope)?.delete(env.ASSETS)
}

/** What every compile on this platform is made by, as one digest: each
 * toolkit package's source and the compiler's own. Nothing else of a kernel
 * changes what a compile answers, so a deploy that changes neither keeps each
 * app's compiled worker and pages (app-compiler.ts). It is the whole toolkit's and
 * not an app's own `used`: a package an app does not reach can still decide
 * how it compiles, as @yaks/preact's renderer does for any app importing
 * preact. */
export let maker = async (
  env: ToolkitEnv,
): Promise<string> => await digest(JSON.stringify(await current(env)))

/** What a compile of an app with this package.json is made of. */
export let used = async (
  env: ToolkitEnv,
  pkg: string | null,
): Promise<Record<string, string>> => toolkitOf(pkg, await current(env))

/// behind(null, {}) -> true
/// behind({ '@yaks/a': 'sha256:a' }, { '@yaks/a': { version: 'sha256:a', uses: [] } }) -> false
/// behind({ '@yaks/a': 'sha256:a' }, { '@yaks/a': { version: 'sha256:b', uses: [] } }) -> true
/// behind({ '@yaks/a': 'sha256:a' }, {}) -> true
/// behind({}, { '@yaks/esbuild': { version: 'sha256:e', uses: [] } }) -> true
/** Whether a compile that recorded `record` (null: it kept none) was made of
 * a toolkit other than `kit`: a package it reached has other source now, or
 * is gone, or another compiler made it, a record from before compiles kept
 * the compiler's included. */
export let behind = (
  record: Record<string, string> | null,
  kit: Toolkits,
): boolean =>
  record == null ||
  !!kit[COMPILER] && record[COMPILER] != kit[COMPILER].version ||
  Object.entries(record).some(([name, version]) =>
    kit[name]?.version != version
  )

/** Whether the release at `source` compiled anything with a toolkit this
 * platform has moved on from, holds two versions of React that making it
 * again would bring to one (./hashed.ts `repairable`), or starts a module
 * worker at its bare address, where a cache can hold another release's. A release that compiled
 * nothing serves its files as written, and has no toolkit to fall behind. */
export let stale = async (
  env: ToolkitEnv & ReleaseEnv,
  source: string,
): Promise<boolean> => {
  let files = env.RELEASE_VIEWS?.get(source)?.index ??
    await atRelease(r2RawObjects(env.BLOBS), source, {
      read: releaseIndex(env),
    })
  // Hashed modules carry their package digests in the import map itself.
  // They never write the bundle compiler's record.
  let { basis, pinned, linking } = files?.[IMPORTS]?.asset ?? {}
  // A copy keeps the packages its publication was compiled with until it
  // takes another publication or its owner deploys it.
  if (pinned) return false
  if (linking && !linking.starters && Object.keys(linking.workers).length) {
    return true
  }
  if (basis) {
    if (repairable(basis)) return true
    let packages = Object.entries(pinnedToolkit(basis))
    if (!packages.length) return false
    let kit = await current(env)
    return packages.some(([name, version]) => kit[name]?.version != version)
  }
  if (!files?.[COMPILED]) return false
  let bytes = files[RECORD]
    ? await servedObjects(env).read(`${source}/${RECORD}`)
    : null
  let record = bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null
  return behind(record, await current(env))
}
