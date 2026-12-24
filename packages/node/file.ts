// The disk on Node: the modules @yaks/file's `./io` is written on. It takes
// this through `#platform` and is the only package that should.

export * as fs from 'node:fs'
export type { Dirent, Stats } from 'node:fs'
export * as fsp from 'node:fs/promises'
export { default as path } from 'node:path'
export { homedir, tmpdir } from 'node:os'
export { default as process } from 'node:process'
export { fileURLToPath, pathToFileURL } from 'node:url'
