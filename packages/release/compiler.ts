// yaks.app's side of compiling a release: what @yaks/esbuild's compile is lent
// here. A release's compiled files are kept in the app's own prefix in the
// bucket and read through its release's index, and modules are served from the
// platform's origin.
import * as compiler from '@yaks/esbuild/app-compiler'
import { r2Objects } from '@yaks/platform/bucket'
import type { Space } from '@yaks/platform/directory-types'
import { prefixOf } from '@yaks/blob/file-root'
import { pages, published } from '@yaks/platform/fingerprint'
import { url } from '@yaks/platform/host'
import { assetsIn } from '@yaks/platform/release-objects'

export let host: compiler.CompileHost = {
  origin: (env: compiler.Env): string => url(env),
  objects: r2Objects,
  prefix: prefixOf,
  assets: assetsIn,
  pages,
  published,
}

/** Counts a compile's seconds on the space that pays for them. */
export type Count = compiler.Count<Space>
/** Why a space has no compile seconds left, or null while it has some. */
export type Refused = compiler.Refused<Space>

export let compiled = (
  count: Count,
  refused: Refused,
): ReturnType<typeof compiler.compiled<Space>> =>
  compiler.compiled(host, count, refused)

export let compileEntry = (
  count: Count,
  refused: Refused,
): ReturnType<typeof compiler.compileEntry<Space>> =>
  compiler.compileEntry(host, count, refused)

export let compiling: ReturnType<typeof compiler.compiling> = compiler
  .compiling(host)
export let leftover: ReturnType<typeof compiler.leftover> = compiler.leftover(
  host,
)
export let hashedRelease: ReturnType<typeof compiler.hashedRelease> = compiler
  .hashedRelease(host)
export let pagePack: ReturnType<typeof compiler.pagePack> = compiler.pagePack(
  host,
)
export let packed: ReturnType<typeof compiler.packed> = compiler.packed(host)
export let packedPages: ReturnType<typeof compiler.packedPages> = compiler
  .packedPages(host)
export let toolkitCompiled: ReturnType<typeof compiler.toolkitCompiled> =
  compiler.toolkitCompiled(host)
