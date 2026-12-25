// The disk on Node: the modules @yaks/file's `./io` is written on. It takes
// this through `#platform` and is the only package that should.

import { constants } from 'node:os'
import util from 'node:util'

// A write past a disk quota fails with EDQUOT, which the runtime's table of
// system errors leaves out, so it would read `UNKNOWN: unknown error`. The
// table is the one its `fs` names failures from; a runtime without it (Bun)
// keeps its own names.
let quota = (constants.errno as Record<string, number> | undefined)?.EDQUOT
let named = util.getSystemErrorMap?.()
if (quota && named && !named.has(-quota)) {
  named.set(-quota, ['EDQUOT', 'disk quota exceeded'])
}

export * as fs from 'node:fs'
export type { Dirent, Stats } from 'node:fs'
export * as fsp from 'node:fs/promises'
export { default as path } from 'node:path'
export { homedir, tmpdir } from 'node:os'
export { default as process } from 'node:process'
export { fileURLToPath, pathToFileURL } from 'node:url'
