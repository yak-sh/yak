// The packs of a built state's pages, made beside its files.
import { caught } from '@yaks/workerd/defects'
import type { Assets } from '@yaks/platform/fingerprint'
import { IMPORTS } from '@yaks/platform/fingerprint'
import { pageRoots } from './asset-url.ts'
import { baseOf, hasBase } from './woven.ts'
import { platformPath } from './home-router.ts'
import type { Env, packedPages, Timer } from '@yaks/esbuild/app-compiler'
import { rootOf, type Serving } from '@yaks/platform/file-rules'

/** The packs of a built state's pages, made now in one compile unless kept:
 * a draft's preview build makes them beside its files, so the state's first
 * page loads its pack, not every module it reaches one request at a time (a
 * fresh browser took 5–8 s over ~100 of them). `paths` are the state's files,
 * `read` their bytes. A pack that fails leaves its page on its modules.
 * `time` hears each stage of packing (@yaks/esbuild/hashed `packsFor`), and
 * `pack` is the host's packer (@yaks/release/compiler `packedPages`). */
export let pagesPacked = async (
  env: Env,
  source: string,
  config: Serving,
  paths: string[],
  read: (path: string) => Promise<Uint8Array | null>,
  assets: Assets,
  pack: ReturnType<typeof packedPages>,
  time?: Timer,
): Promise<void> => {
  if (!env.ESBUILD || !assets[IMPORTS]?.graph) return
  let root = rootOf('', config).replace(/^\//, '')
  let under = root ? `${root}/` : ''
  let sets = new Map<string, string[]>()
  await Promise.all(
    paths.filter((p) => p.startsWith(under) && /\.html?$/.test(p)).map(
      async (path) => {
        let html = new TextDecoder().decode(await read(path) ?? undefined)
        if (hasBase(html)) return
        let base = baseOf('/', path.slice(under.length), false)
        let roots = pageRoots(html, '/', '/', platformPath, base, assets)
        if (roots.length) sets.set(roots.join('\n'), roots)
      },
    ),
  )
  await pack(env, [...sets.values()], assets, time).catch((e) =>
    caught(e, { request: 'esbuild pack', source })
  )
}
