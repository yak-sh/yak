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
  'plugins/yaks-app/guide-text.ts',
  'workers/yak/content.ts',
  'workers/yak/gateway-load.ts',
  'workers/yak/load.ts',
  'workers/yak/operator-load.ts',
  'workers/yak/worker-facets.ts',
]

/** Writes them, and answers gen.ts's exit code. */
export let generate = async (): Promise<number> =>
  (await new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '-q',
      '--allow-read',
      '--allow-write',
      '--allow-env',
      '--config',
      fileURLToPath(new URL('deno.json', root)),
      fileURLToPath(new URL('workers/yak/gen.ts', root)),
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
