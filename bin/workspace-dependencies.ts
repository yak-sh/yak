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

export let imports = (root: URL): Record<string, string> => {
  let { workspaces = [] } = read(new URL('package.json', root))
  let members = workspaces.flatMap((pattern: string) => {
    if (!pattern.endsWith('/*')) return [pattern]
    let parent = pattern.slice(0, -2)
    return [...Deno.readDirSync(new URL(`${parent}/`, root))]
      .filter((entry) => entry.isDirectory)
      .map((entry) => `${parent}/${entry.name}`)
  })
  return Object.fromEntries(members.flatMap((member: string) => {
    let url = new URL(`${member}/package.json`, root)
    let pkg
    try {
      pkg = read(url)
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return []
      throw error
    }
    let exports = typeof pkg.exports == 'string'
      ? { '.': pkg.exports }
      : pkg.exports ?? {}
    return Object.entries(exports)
      .filter(([, target]) => typeof target == 'string')
      .map(([name, target]) => [
        pkg.name + name.slice(1),
        new URL(target as string, url).href,
      ])
  }))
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
    await Deno.writeTextFile(config, JSON.stringify({ imports: imports(root) }))
    let { code } = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '-q',
        '-A',
        '--config',
        fileURLToPath(new URL('deno.json', root)),
        '--import-map',
        config,
        fileURLToPath(new URL('packages/cli/dependencies.ts', root)),
        ...Deno.args,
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
if (import.meta.main && !Deno.exitCode) {
  let { code } = await new Deno.Command(Deno.execPath(), {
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
  }).spawn().status
  Deno.exitCode = code
}
