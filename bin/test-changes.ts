// Git supplies the changed paths and what each hunk edits; dependency
// selection stays in @yaks/testing.
import { members } from '@yaks/cli/dependencies'
import { tested } from '@yaks/testing/find'

type Run = (args: string[]) => Promise<string>
type Comparison = { run?: Run; at?: string }

/** Git's answer to `args`, or why it refused. */
export let git: Run = async (args) => {
  let result = await new Deno.Command('git', {
    args,
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  if (!result.success) {
    throw new Error(
      `git ${args[0]} refused: ${
        new TextDecoder().decode(result.stderr).trim()
      }`,
    )
  }
  return new TextDecoder().decode(result.stdout)
}

/** Paths changed on this branch, including staged, unstaged and untracked
 * files. On main, the latest commit supplies the committed changes. */
export let changes = (comparison: Comparison = {}): Promise<string[]> =>
  diffed(comparison)

/** The changed paths added or removed, untracked files among them: the ones
 * that change their directory's listing. */
export let listed = (comparison: Comparison = {}): Promise<string[]> =>
  diffed(comparison, ['--diff-filter=AD'])

let diffed = async (
  { run = git, at }: Comparison,
  filter: string[] = [],
): Promise<string[]> => {
  let tracked = await run([
    'diff',
    '--name-only',
    '--no-renames',
    ...filter,
    '-z',
    at ?? await base(run),
  ])
  let added = await run(['ls-files', '--others', '--exclude-standard', '-z'])
  return [...new Set((tracked + added).split('\0').filter(Boolean))]
}

/** The commit this change is measured from. On main it is the latest
 * commit's parent. A source snapshot has no main, so there it is the
 * snapshot's own first commit. */
export let base = async (run: Run = git): Promise<string> => {
  let branch = (await run(['branch', '--show-current'])).trim()
  if (branch == 'main') return (await run(['rev-parse', 'HEAD^'])).trim()
  try {
    return (await run(['merge-base', 'main', 'HEAD'])).trim()
  } catch (error) {
    if ((await run(['for-each-ref', 'refs/heads/main'])).trim()) throw error
    let roots = await run(['rev-list', '--max-parents=0', 'HEAD'])
    return roots.trim().split('\n')[0]
  }
}

/** What this branch changes in each module. Tests run for being changed.
 * The source check handles type-only changes even when there is no runtime
 * declaration to name. */
export let edits = async (
  { run = git, at, paths, read = (p) => Deno.readTextFile(p) }: Comparison & {
    paths?: string[]
    read?: (path: string) => Promise<string>
  } = {},
): Promise<
  Record<string, { names: string[]; bodies: boolean; cases?: string[] }>
> => {
  let from = at ?? await base(run)
  let modules = (paths ?? await changes({ run, at: from })).filter((path) =>
    path == 'workers/yak/wrangler.toml' ||
    /\.[mc]?[jt]sx?$/.test(path)
  )
  if (!modules.length) return {}
  let { changedCases, compared } = await import('./test-edits.ts')
  return Object.fromEntries(
    await Promise.all(modules.map(async (path) => {
      let [before, after] = await Promise.all([
        run(['show', `${from}:${path}`]).catch(() => undefined),
        read(path).catch(() => undefined),
      ])
      return [
        path,
        tested(path)
          ? {
            names: ['*'],
            bodies: false,
            cases: before != undefined && after != undefined
              ? changedCases(path, before, after)
              : undefined,
          }
          : before == undefined || after == undefined
          ? { names: ['*'], bodies: false }
          // Nothing to parse: its importers see what they did.
          : before == after
          ? { names: [], bodies: true }
          : path.endsWith('.toml')
          ? { names: await configEdits(before, after), bodies: false }
          : compared(path, before, after),
      ]
    })),
  )
}

/** `edits` on a thread of its own (./test-edits-worker.ts), started now so
 * its parser loads before it is asked. It answers one change. */
export let editsApart = (): typeof edits => {
  let worker = new Worker(
    new URL('./test-edits-worker.ts', import.meta.url),
    { type: 'module' },
  )
  let answer = Promise.withResolvers<Awaited<ReturnType<typeof edits>>>()
  void answer.promise.catch(() => {})
  worker.onmessage = ({ data }) => {
    worker.terminate()
    if (data.error) answer.reject(new Error(data.error))
    else answer.resolve(data.edits)
  }
  worker.onerror = (e) => {
    e.preventDefault()
    answer.reject(new Error(e.message))
  }
  return ({ at, paths } = {}) => {
    worker.postMessage({ at, paths })
    return answer.promise
  }
}

// Wrangler and the configuration probes consume the parsed bindings. A
// comment about a deploy secret does not change any of those bindings.
let configEdits = async (before: string, after: string) => {
  let { parse } = await import('smol-toml')
  let { isDeepStrictEqual } = await import('node:util')
  try {
    return isDeepStrictEqual(parse(before), parse(after)) ? [] : ['*']
  } catch {
    return ['*']
  }
}

let workspace = new Set(members())
// Selection asks of each module many times.
let owners = new Map<string, string | undefined>()

/// member('packages/sql/render.ts') -> 'packages/sql'
/// member('bin/test.ts') -> undefined
/** The workspace package a path belongs to. */
export let member = (path: string): string | undefined => {
  if (!owners.has(path)) {
    let dirs = path.split('/').slice(0, -1)
    let at = dirs.findIndex((_, i) =>
      workspace.has(dirs.slice(0, i + 1).join('/'))
    )
    owners.set(path, at < 0 ? undefined : dirs.slice(0, at + 1).join('/'))
  }
  return owners.get(path)
}
