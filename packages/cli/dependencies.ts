// The workspace's members and install, shared by the CLI, its hooks, runtime
// copies, builds and probes. pnpm shares both package contents and resolved
// package trees across checkouts (pnpm-workspace.yaml).
import { AttemptFailure, call, original } from '@yaks/outside'
import * as io from '@yaks/file/io'
import * as platform from '@yaks/process/system'
import {
  command as spawnCommand,
  type CommandOutput,
} from '@yaks/process/command'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { current, differs, installedFrom, wanted } from './lockfile.ts'

let dir = (): string => fileURLToPath(new URL('../../', import.meta.url))

let read = (path: string) => {
  try {
    return io.readTextFileSync(path)
  } catch (error) {
    if (error instanceof io.errors.NotFound) return undefined
    throw error
  }
}

/** The workspace's member directories under root: package.json's
 * `workspaces`, each a directory or `dir/*` for every package beneath it. */
export let members = (root: string = dir()): string[] => {
  let { workspaces = [] } = JSON.parse(
    io.readTextFileSync(`${root}/package.json`),
  ) as { workspaces?: string[] }
  return workspaces.flatMap((pattern) => {
    let path = pattern.replace(/^\.\//, '')
    if (!path.endsWith('/*')) return [path]
    let parent = path.slice(0, -2)
    return [...io.readDirSync(`${root}/${parent}`)]
      .filter((e) =>
        e.isDirectory &&
        read(`${root}/${parent}/${e.name}/package.json`) != null
      )
      .map((e) => `${parent}/${e.name}`)
      .sort()
  })
}

/** Whether root's node_modules was installed from another lockfile. */
export let stale = (root: string = dir()): boolean =>
  differs(read(wanted(root)), read(installedFrom(root)) ?? read(current(root)))

let linked = (root: string) => `${root}/.workspace-links`

let remove = (root: string, trees: string[]) => {
  for (let tree of trees) {
    let path = `${root}/${tree}`
    if (existsSync(path)) io.removeSync(path, { recursive: true })
  }
}

/** Copy pnpm's relative layout into a private runtime snapshot. Package files
 * use hard links like pnpm's store does. Workspace links resolve inside the
 * snapshot. Only a checkout with the same install inputs can supply it. */
let linkWorkspace = async (source: string, root: string): Promise<boolean> => {
  if (
    platform.os != 'linux' ||
    !existsSync(`${source}/node_modules/.modules.yaml`) ||
    // Global-store links are relative to the source checkout's depth.
    !/["']?virtualStoreDir["']?:\s*["']?\.pnpm["']?\s*,?\s*$/m.test(
      read(`${source}/node_modules/.modules.yaml`) ?? '',
    ) ||
    (await io.stat(source)).dev != (await io.stat(root)).dev
  ) return false
  using lock = await io.open(wanted(source))
  await lock.lock(false)
  let paths = ['.', ...members(root)]
  let inputs = [
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    '.npmrc',
    '.pnpmfile.cjs',
    ...paths.map((path) => `${path}/package.json`),
  ]
  if (
    stale(source) ||
    inputs.some((path) => read(`${source}/${path}`) !== read(`${root}/${path}`))
  ) return false
  let trees = [
    'node_modules',
    ...paths.slice(1).map((path) => `${path}/node_modules`),
  ]
    .filter((tree) => existsSync(`${source}/${tree}`))
  let result = await spawnCommand('cp', {
    args: ['-al', '--parents', '--', ...trees, root],
    cwd: source,
    stdout: 'null',
    stderr: 'piped',
  }).output()
  if (!result.success) {
    remove(root, trees)
    console.warn(
      'Could not link the runtime workspace:',
      new TextDecoder().decode(result.stderr).trim(),
    )
    return false
  }
  await io.writeTextFile(linked(root), JSON.stringify(trees))
  return true
}

type Run = (
  program: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
) => Promise<CommandOutput>

let run: Run = (program, args, cwd, signal) =>
  spawnCommand(program, { args, cwd, stdin: 'null', signal }).output()

/** Run pnpm in root. A computer without it, such as an Operator's sandbox, has
 * npm run the version root's package.json pins. */
export let runPnpm = async (
  args: string[],
  root: string,
  signal?: AbortSignal,
  start: Run = run,
): Promise<CommandOutput> => {
  try {
    return await start('pnpm', args, root, signal)
  } catch (error) {
    if ((error as { code?: unknown }).code != 'ENOENT') throw error
    let { pnpmVersion } = JSON.parse(read(`${root}/package.json`) ?? '{}')
    if (!pnpmVersion) throw error
    let named = `--package=pnpm@${pnpmVersion}`
    try {
      return await start(
        'npm',
        ['exec', '--yes', named, '--', 'pnpm', ...args],
        root,
        signal,
      )
    } catch (failure) {
      if ((failure as { code?: unknown }).code != 'ENOENT') throw failure
      throw new Error(
        `Installing ${root} needs pnpm ${pnpmVersion}, or npm to fetch it, ` +
          'and neither is on PATH',
        { cause: error },
      )
    }
  }
}

// A package manager may have changed the workspace or run a lifecycle script
// before failing. Do not launch it again, and retain its exit status/output.
// One that never ran, or ran out of time, has neither: its error is thrown.
let pnpm = async (name: string, args: string[], cwd: string) => {
  try {
    return await call({
      service: 'pnpm-registry',
      name,
      replay: { kind: 'never' },
      totalTimeout: 10 * 60_000,
    }, async (signal) => {
      let out = await runPnpm(args, cwd, signal)
      if (!out.success) throw new AttemptFailure({ response: out })
      return out
    })
  } catch (error) {
    let raw = original(error)
    if (raw instanceof Error) throw raw
    return raw as CommandOutput
  }
}

/** Bring root's lockfile up to its manifests, without touching node_modules:
 * a frozen install refuses one that lags them. About 0.1 s when they agree. */
export let relock = async (root: string = dir()): Promise<void> => {
  let { code, stdout, stderr } = await pnpm('resolve-lockfile', [
    'install',
    '--lockfile-only',
    '--prefer-offline',
    '--ignore-scripts',
  ], root)
  if (code) {
    await platform.stderr.write(stdout)
    await platform.stderr.write(stderr)
    throw new Error(`pnpm install --lockfile-only in ${root} exited ${code}`)
  }
}

/** Install a stale checkout. Installers take turns by locking the lockfile,
 * which a frozen install only reads. */
export let installed = async (
  root: string = dir(),
  source?: string,
): Promise<boolean> => {
  if (!stale(root)) return false
  using lock = await io.open(wanted(root))
  await lock.lock(true)
  if (!stale(root)) return false
  let lockfile = read(wanted(root))!
  let prior = read(linked(root))
  if (prior) {
    remove(root, JSON.parse(prior))
    await io.remove(linked(root))
  }
  // pnpm installs around a tree another installer made, leaving its packages
  // resolvable: start that one over.
  if (!existsSync(`${root}/node_modules/.modules.yaml`)) {
    remove(root, ['.', ...members(root)].map((path) => `${path}/node_modules`))
    if (source && await linkWorkspace(source, root)) return true
  }
  // An install says nothing to whoever ran the command that needed it: a `yak`
  // call's output is an agent's tool result and a session's report, and a
  // landing that moved a dependency makes the next call install. Only a failed
  // install shows what pnpm said.
  let { code, stdout, stderr } = await pnpm('install-workspace', [
    'install',
    '--frozen-lockfile',
    '--prefer-offline',
  ], root)
  if (code) {
    await platform.stderr.write(stdout)
    await platform.stderr.write(stderr)
    throw new Error(`pnpm install in ${root} exited ${code}`)
  }
  await io.writeTextFile(installedFrom(root), lockfile)
  return true
}

if (import.meta.main) await installed(platform.args[0])
