// Writes what the image downloads, apart from the checkout that names it.
//
// A new workspace package or a new import between two of them rewrites both
// lockfiles, while the third-party packages they hold stay the same. The image
// fetches from these files instead, so Docker reuses that layer until a
// third-party package, a patch or pnpm itself changes.
//
//   deno run -A dependencies.ts CHECKOUT OUT
import { parseAll } from 'npm:@jsr/std__yaml@1.2.0'

type Importer = Record<string, Record<string, { version: string }> | undefined>
type Lock = {
  importers: Record<string, Importer>
  snapshots: Record<string, unknown>
}

let [root, out] = Deno.args
let read = (path: string) => Deno.readTextFileSync(`${root}/${path}`)
let write = (path: string, value: unknown) =>
  Deno.writeTextFileSync(`${out}/${path}`, JSON.stringify(value, null, 2))

Deno.mkdirSync(out, { recursive: true })

// The lockfile's first document pins pnpm itself; the last is the workspace's.
let lock = (parseAll(read('pnpm-lock.yaml')) as Lock[]).at(-1)!
let direct = Object.values(lock.importers).flatMap((importer) =>
  ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((kind) =>
    Object.entries(importer[kind] ?? {})
      .filter(([, { version }]) => !version.startsWith('link:'))
      // An alias's version is already the whole key of the package it names.
      .map(([name, { version }]) =>
        version in lock.snapshots ? version : `${name}@${version}`
      )
  )
)
// One importer that depends on them all, each under a name of its own: two
// members may hold two versions of one package.
let dependencies = Object.fromEntries(
  [...new Set(direct)].sort().map((key, i) => [`d${i}`, {
    specifier: `npm:${key.replace(/\(.*/, '')}`,
    version: key,
  }]),
)
write('pnpm-lock.yaml', { ...lock, importers: { '.': { dependencies } } })
write('package.json', {
  private: true,
  packageManager: JSON.parse(read('package.json')).packageManager,
})

let { workspace: _, ...deno } = JSON.parse(read('deno.lock'))
write('deno.lock', deno)
write('deno.json', {
  imports: Object.fromEntries(
    Object.keys(deno.specifiers).sort().map((name) => [name, name]),
  ),
})
