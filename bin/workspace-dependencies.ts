// The installer runs before node_modules exists. Resolve workspace exports from
// their manifests for this one process; pnpm owns resolution after the install.
// A checkout whose node_modules holds its lockfile is left as it is, in the
// time it takes to read the two: `deno task test` and the type checks ask
// first, since Deno settles where a workspace package resolves as it starts,
// and in a checkout with none of its own that is the checkout around it.
//
// Then the modules the kernel Worker imports are written from their sources
// (workers/yak/gen.ts `--modules`): they are never committed, so every place
// that checks out, builds, type-checks or tests the Worker comes through here
// first, and an edit to their sources reaches them on that next step.
import { fileURLToPath } from 'node:url'
import {
  current,
  differs,
  installedFrom,
  wanted,
} from '../packages/cli/lockfile.ts'
import { exported, internal } from '../packages/testing/resolves.ts'
let root = new URL('../', import.meta.url)
let read = (url: URL) => JSON.parse(Deno.readTextFileSync(url))
let text = (path: string) => {
  try {
    return Deno.readTextFileSync(path)
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined
    throw error
  }
}

// Each workspace member's manifest, with its directory's URL.
let manifests = (root: URL) => {
  let { workspaces = [] } = read(new URL('package.json', root))
  let members: string[] = workspaces.flatMap((pattern: string) => {
    if (!pattern.endsWith('/*')) return [pattern]
    let parent = pattern.slice(0, -2)
    return [...Deno.readDirSync(new URL(`${parent}/`, root))]
      .filter((entry) => entry.isDirectory)
      .map((entry) => `${parent}/${entry.name}`)
  })
  return members.flatMap((member) => {
    let dir = new URL(`${member}/`, root).href
    try {
      return [{ dir, pkg: read(new URL('package.json', dir)) }]
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return []
      throw error
    }
  })
}

export let imports = (root: URL): Record<string, string> =>
  Object.fromEntries(
    manifests(root).flatMap(({ dir, pkg }) => exported(pkg, dir)),
  )

/** What each package's own `#` names are, by its directory: two packages may
 * give one name different modules. */
export let scopes = (root: URL): Record<string, Record<string, string>> => {
  let to = imports(root)
  return Object.fromEntries(
    manifests(root).filter(({ pkg }) => pkg.imports).map(({ dir, pkg }) => [
      dir,
      Object.fromEntries(
        Object.entries(internal(pkg.imports, to))
          .map(([name, target]) => [name, new URL(target, dir).href]),
      ),
    ]),
  )
}

let at = fileURLToPath(root).replace(/\/$/, '')
let installed = import.meta.main ? text(current(at)) : undefined
// A sandbox is lent its node_modules read-only, made for its commit by the host
// (@yaks/harness/isolated `snapshot`): nothing here can install over them.
// Only a write tells: Deno's access check reads the mode bits, not the mount.
let lent = () => {
  let now = new Date()
  try {
    Deno.utimeSync(`${at}/node_modules`, now, now)
    return false
  } catch (error) {
    return (error as { code?: string }).code == 'EROFS'
  }
}
let agreed = !import.meta.main || lent() ||
  !differs(text(wanted(at)), text(installedFrom(at)) ?? installed)
// Agreeing, pnpm's record is made newer than the lockfile, so the `yak` shim
// (bin/install) skips this check until the lockfile next changes.
if (import.meta.main && agreed && installed !== undefined) {
  let now = new Date()
  Deno.utimeSync(current(at), now, now)
}
if (!agreed) {
  let config = await Deno.makeTempFile({ suffix: '.json' })
  try {
    await Deno.writeTextFile(
      config,
      JSON.stringify({ imports: imports(root), scopes: scopes(root) }),
    )
    let { code } = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '-q',
        '-A',
        // With the workspace's config, Deno answers a member's `#` names from
        // its package.json before the import map's scopes, and finds no
        // node_modules to follow them into.
        '--no-config',
        '--import-map',
        config,
        fileURLToPath(new URL('packages/cli/dependencies.ts', root)),
        ...Deno.args.filter((a) => a != '--installed'),
      ],
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
    }).spawn().status
    Deno.exitCode = code
  } finally {
    await Deno.remove(config)
  }
}
/** The generated modules, which `generate` writes. */
export let MODULES: string[] = [
  'plugins/yaks-app/content.ts',
  'plugins/yaks-app/recall.generated.json',
  'plugins/yaks-app/guide-text.ts',
  'packages/operator/testing-load.ts',
  'workers/yak/content.ts',
  'workers/yak/gateway-load.ts',
  'workers/yak/load.ts',
  'workers/yak/operator-load.ts',
  'workers/yak/vocab-load.ts',
  'workers/yak/worker-facets.ts',
]

/** Where ./gen-inputs.ts keeps what the last generation loaded and read. */
export let STAMP: string = fileURLToPath(new URL('.gen-stamp.json', root))

/** What says a file or a directory's listing is as it was. A path not
 * rooted is the checkout's. */
export let signature = (path: string): string => {
  try {
    let s = Deno.statSync(new URL(path, root))
    return s.isDirectory
      ? `${s.mtime?.getTime()}`
      : `${s.mtime?.getTime()} ${s.size} ${s.ino}`
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return 'absent'
    throw error
  }
}

/** Whether every file the `kept` generation took or wrote is as it left it,
 * under the same Deno. */
export let unchanged = (
  kept: string | undefined,
  now: (path: string) => string = signature,
  deno: string = Deno.version.deno,
): boolean => {
  if (!kept) return false
  let stamp: { deno: string; files: Record<string, string> }
  try {
    stamp = JSON.parse(kept)
  } catch (error) {
    // Another process is writing it.
    if (error instanceof SyntaxError) return false
    throw error
  }
  return stamp.deno == deno &&
    Object.entries(stamp.files).every(([path, was]) => now(path) == was)
}

/** Writes them, unless they are as the last generation left them and so is
 * all it took, and answers gen.ts's exit code. */
export let generate = async (): Promise<number> =>
  unchanged(text(STAMP)) ? 0 : (await new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '-q',
      '--allow-read',
      '--allow-write',
      '--allow-env',
      '--config',
      fileURLToPath(new URL('deno.json', root)),
      fileURLToPath(new URL('bin/gen-inputs.ts', root)),
      '--modules',
    ],
    stdin: 'null',
    stdout: 'inherit',
    stderr: 'inherit',
  }).spawn().status).code

// `--installed` stops at the install, for a caller that writes the modules
// itself when what it does reads them (./check-types.ts).
if (
  import.meta.main && !Deno.exitCode && !Deno.args.includes('--installed')
) Deno.exitCode = await generate()
