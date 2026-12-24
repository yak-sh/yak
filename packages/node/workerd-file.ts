// The disk on workerd, which has none: `nodejs_compat` gives paths, URLs and
// the process, and every use of a file is refused. It sits here rather than in
// @yaks/workerd because that package depends on @yaks/file.

import type * as node from './file.ts'
import { absent, absentLater } from './absent.ts'
export type { Dirent, Stats } from './file.ts'

let os = absent<Pick<typeof node, 'homedir' | 'tmpdir'>>('node:os')

export let fs: typeof node.fs = absent('node:fs')
export let fsp: typeof node.fsp = absentLater('node:fs/promises')
export let homedir: typeof node.homedir = os.homedir
export let tmpdir: typeof node.tmpdir = os.tmpdir
export { default as path } from 'node:path'
export { default as process } from 'node:process'
export { fileURLToPath, pathToFileURL } from 'node:url'
