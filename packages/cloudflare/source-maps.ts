// A Worker version's source maps, kept where a reader of its stacks finds
// them. Cloudflare takes a version's maps with its upload but answers only the
// newest upload's, and a build renames nearly every module, so a frame of an
// older version names a module no map Cloudflare gives back covers. A deploy
// keeps its bundle's maps under its Worker and commit; a reader finds a
// version's commit in its message (./deployed `commitIn`) and reads them back.
//
// The maps are kept without the sources they carry: Git holds each source at
// the commit, and the maps alone are a third of the bytes.

import * as io from '@yaks/file/io'
import { join, relative, resolve } from 'node:path'
import { type Account, accountUrl, answered, resent } from './api.ts'
import { bucket } from './r2.ts'
import { commitIn, messageOf } from './deployed.ts'

/** One module's source map, its sources named from the repository's root. */
export type SourceMap = {
  version: number
  sources: string[]
  names: string[]
  mappings: string
  file?: string
}

/** A bundle's maps by the file name its modules' stack frames carry. */
export type Maps = Record<string, SourceMap>

/// mapsKey('yak-store', 'abc') -> '.source-maps/yak-store/abc.json.gz'
/** Where a Worker's maps at a commit are kept. */
export let mapsKey = (script: string, sha: string) =>
  `.source-maps/${script}/${sha}.json.gz`

let squeezed = (
  bytes: Uint8Array<ArrayBuffer>,
  stream: CompressionStream | DecompressionStream,
) => new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()

/** Maps packed to keep: JSON, gzipped. */
export let packed = async (maps: Maps): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(
    await squeezed(
      new TextEncoder().encode(JSON.stringify(maps)),
      new CompressionStream('gzip'),
    ),
  )

/** Maps read back from what {@link packed} made. */
export let unpacked = async (
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Maps> =>
  JSON.parse(
    new TextDecoder().decode(
      await squeezed(bytes, new DecompressionStream('gzip')),
    ),
  )

/** The maps a bundler wrote beside the modules in `dir`, by module file name,
 * each source named from `root` and the sources' text left out. */
export let bundleMaps = (dir: string, root: string): Maps => {
  let maps: Maps = {}
  for (let { name, isFile } of io.readDirSync(dir)) {
    if (!isFile || !name.endsWith('.js.map')) continue
    let raw = JSON.parse(io.readTextFileSync(join(dir, name)))
    let base = resolve(dir, raw.sourceRoot ?? '')
    maps[name.slice(0, -'.map'.length)] = {
      version: raw.version,
      sources: (raw.sources as string[]).map((source) =>
        relative(root, resolve(base, source))
      ),
      names: raw.names ?? [],
      mappings: raw.mappings,
    }
  }
  return maps
}

type Blobs = ReturnType<typeof bucket>

// Maps kept as what differs from another Worker's at the same commit: a
// second environment's bundle is nearly the first's.
type Differing = { like: string; own: Maps }
let differing = (kept: Maps | Differing): kept is Differing =>
  typeof (kept as Differing).like == 'string'

/** Keep the maps of the bundle in `dir` for `script` deployed at `sha`.
 * Where the Worker `like` kept its own at that commit, only the modules whose
 * maps differ from its are kept. Answers how many modules the bundle has. */
export let keepMaps = async (
  blobs: Pick<Blobs, 'put'> & Partial<Pick<Blobs, 'get'>>,
  script: string,
  sha: string,
  dir: string,
  root: string,
  like?: string,
): Promise<number> => {
  let maps = bundleMaps(dir, root)
  let count = Object.keys(maps).length
  if (count) {
    let held = like && like != script
      ? await blobs.get?.(mapsKey(like, sha))
      : undefined
    let first = held && await unpacked(held)
    let kept = first && !differing(first)
      ? {
        like: like!,
        own: Object.fromEntries(
          Object.entries(maps).filter(([name, map]) =>
            JSON.stringify(first[name]) != JSON.stringify(map)
          ),
        ),
      }
      : maps
    await blobs.put(
      mapsKey(script, sha),
      new Blob([await packed(kept as Maps)]),
    )
  }
  return count
}

/** What a reader of kept maps answers for a Worker's version: its maps, or
 * why there are none. */
export type Kept = { maps: Maps; sha: string } | { missing: string }

/** Where a reader keeps the maps it has read, by key: a bucket's own shape. */
export type Shelf = Pick<Blobs, 'get' | 'put'>

/** A {@link Shelf} in the directory `dir`, holding the `most` maps last
 * written. Each is written whole through a rename, so processes can share it. */
export let shelf = (dir: string, most = 20): Shelf => ({
  get: async (key) => {
    try {
      return new Uint8Array(await io.readFile(join(dir, key)))
    } catch (e) {
      if (!io.isNotFound(e)) throw e
    }
  },
  put: async (key, body) => {
    io.mkdirSync(dir, { recursive: true })
    let draft = join(dir, `${key}.${crypto.randomUUID()}`)
    io.writeFileSync(
      draft,
      new Uint8Array(await new Response(body).arrayBuffer()),
    )
    io.renameSync(draft, join(dir, key))
    let all = [...io.readDirSync(dir)].flatMap(({ name }) => {
      try {
        return [{ name, at: io.statSync(join(dir, name)).mtime.getTime() }]
      } catch (e) {
        // Another process dropped it first.
        if (io.isNotFound(e)) return []
        throw e
      }
    })
    for (let { name } of all.sort((a, b) => b.at - a.at).slice(most)) {
      await io.remove(join(dir, name)).catch((e) => {
        if (!io.isNotFound(e)) throw e
      })
    }
  },
})

// One flat name, whatever a reported script or version holds.
let shelved = (script: string, version: string) =>
  `${encodeURIComponent(script)}@${encodeURIComponent(version)}.json.gz`

/** A caller of Cloudflare with one sign-in, asked for when first needed and
 * again once Cloudflare refuses it (401): an OAuth token lasts about an hour,
 * and a reader may live for weeks. Calls refused together share the new one,
 * and a sign-in that failed is not kept. */
let signedIn = (headers: () => Promise<HeadersInit>) => {
  let held: Promise<HeadersInit> | undefined
  let sign = () => {
    let asked = held = headers()
    asked.catch(() => held == asked && (held = undefined))
    return asked
  }
  return async <T>(call: (headers: HeadersInit) => Promise<T>): Promise<T> => {
    let used = held ?? sign()
    try {
      return await call(await used)
    } catch (e) {
      if ((e as { status?: number })?.status != 401) throw e
      return await call(await (held && held != used ? held : sign()))
    }
  }
}

/** A reader of the maps deploys kept in `name`, by Worker and version id,
 * through the account's API with `headers`, which is asked again when
 * Cloudflare refuses what it gave. The last few versions' maps stay read,
 * since one bug's occurrences mostly share a version. A version's maps never
 * change, so with a `shelf` each is asked of Cloudflare once. */
export let keptMaps = (
  env: Account,
  name: string,
  headers: () => Promise<HeadersInit>,
  { keep = 4, shelf }: { keep?: number; shelf?: Shelf } = {},
): (script: string, version: string) => Promise<Kept> => {
  let read = new Map<string, Promise<Kept>>()
  let signed = signedIn(headers)
  let shaOf = async (script: string, version: string) => {
    let url = accountUrl(
      env,
      `/workers/scripts/${encodeURIComponent(script)}/versions/${
        encodeURIComponent(version)
      }`,
    )
    let said = await signed(async (headers) =>
      answered(await resent(url, { headers }))
    )
    return commitIn(messageOf(said as Parameters<typeof messageOf>[0]))
  }
  let object = (key: string) =>
    signed((headers) => bucket(env, name, headers).get(key))
  let ask = async (script: string, version: string): Promise<Kept> => {
    // A yaks app's release reports as `space/app`, which no Worker is named.
    if (script.includes('/')) {
      return { missing: `${script} is an app's release, not a Worker` }
    }
    let sha = await shaOf(script, version)
    if (!sha) {
      return { missing: `${script} ${version}'s message names no commit` }
    }
    let bytes = await object(mapsKey(script, sha))
    if (!bytes) return { missing: `no maps kept for ${script} at ${sha}` }
    let kept: Maps | Differing = await unpacked(bytes)
    if (!differing(kept)) return { maps: kept, sha }
    let first = await object(mapsKey(kept.like, sha))
    return {
      maps: { ...first ? await unpacked(first) : {}, ...kept.own },
      sha,
    }
  }
  let load = async (script: string, version: string): Promise<Kept> => {
    let key = shelved(script, version)
    let bytes = await shelf?.get(key)
    if (bytes) return await unpacked(bytes) as unknown as Kept
    let kept = await ask(script, version)
    if ('maps' in kept) {
      await shelf?.put(key, new Blob([await packed(kept as unknown as Maps)]))
    }
    return kept
  }
  return (script: string, version: string): Promise<Kept> => {
    let key = `${script}@${version}`
    let got = read.get(key)
    if (!got) {
      got = load(script, version)
      got.catch(() => read.delete(key))
    }
    read.delete(key)
    read.set(key, got)
    for (let old of read.keys()) {
      if (read.size <= keep) break
      read.delete(old)
    }
    return got
  }
}
