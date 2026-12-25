// The Worker's generator, run with what it loads and reads recorded, so
// ./workspace-dependencies.ts `generate` runs it again only when one of those
// files has changed.
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { watchReads } from '@yaks/file/io'
import { MODULES, signature, STAMP } from './workspace-dependencies.ts'

let at = fileURLToPath(new URL('../', import.meta.url))
let files = new Map<string, string>()
// Said as each is first taken, so one edited while it is being read differs
// from what is kept.
let note = (path: string | URL) => {
  let full = path instanceof URL ? fileURLToPath(path) : path
  // The checkout's own are kept by their paths in it, so a copy of a checkout
  // is not answered by the files of the one it came from.
  let name = full.startsWith(at) ? full.slice(at.length) : full
  if (!files.has(name)) files.set(name, signature(name))
}
for (
  let path of [
    'deno.json',
    'pnpm-lock.yaml',
    'bin/gen-inputs.ts',
    'bin/workspace-dependencies.ts',
  ]
) note(path)
watchReads(note)
registerHooks({
  load(url, context, next) {
    if (url.startsWith('file:')) note(new URL(url))
    return next(url, context)
  },
})

await import('../workers/yak/gen.ts')

// What it wrote is kept as it left it.
for (let path of MODULES) files.set(path, signature(path))
Deno.writeTextFileSync(
  STAMP,
  JSON.stringify({ deno: Deno.version.deno, files: Object.fromEntries(files) }),
)
