// Filesystem agreement and linked-export boundaries for the skills mirror.

import * as fs from '@yaks/file/io'
import { Refused } from '@yaks/graph/errors'
import type { Run } from '@yaks/git/land'
import type { Agreed } from '@yaks/mirror'

// A missing memo is a first sync; malformed data is an expected refusal.
// Unreadable storage is a fault, never silently reset into a new agreement.
export let agreement = (path: string) => {
  let load = async (): Promise<Map<string, Agreed>> => {
    let text: string
    try {
      text = await fs.readTextFile(path)
    } catch (e) {
      if (fs.isNotFound(e)) return new Map()
      throw e
    }
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e
      throw new Refused(`skills: malformed agreement ${path}`)
    }
    if (!value || typeof value != 'object' || Array.isArray(value)) {
      throw new Refused(`skills: malformed agreement ${path}`)
    }
    for (let a of Object.values(value)) {
      if (
        !a || typeof a != 'object' || typeof a.blob != 'string' ||
        (a.hash != undefined && typeof a.hash != 'string')
      ) {
        throw new Refused(`skills: malformed agreement ${path}`)
      }
    }
    return new Map(Object.entries(value))
  }
  return {
    agreed: load,
    remember: async (changed: Map<string, Agreed | null>) => {
      let all = await load()
      for (let [p, a] of changed) a ? all.set(p, a) : all.delete(p)
      await fs.mkdir(path.slice(0, path.lastIndexOf('/')) || '.', {
        recursive: true,
      })
      let tmp = `${path}.${crypto.randomUUID()}.tmp`
      await fs.writeTextFile(
        tmp,
        JSON.stringify(Object.fromEntries(all), null, 1) + '\n',
      )
      await fs.rename(tmp, path)
    },
  }
}

type Git = (cwd: string, args: string[]) => Promise<string>

// The export's checkout holds nothing it needs from one pass to the next, so
// whatever a pass left there (a file a moved ignore rule uncovered, a commit
// that could not land, a rebase that stopped) is kept on a branch and the
// checkout starts again at `head`. The kept branch is named by the tree it
// holds, so retrying the same proposal keeps it once.
let restart = async (
  tree: string,
  head: string,
  branch: string | undefined,
  git: Git,
  run: Run,
): Promise<void> => {
  let quiet = ['-c', 'core.hooksPath=/dev/null']
  if (await dirty(tree, git)) {
    await git(tree, ['add', '--all'])
    await git(tree, [
      ...quiet,
      'commit',
      '--quiet',
      '--allow-empty',
      '-m',
      `Shelved: what was left uncommitted in ${tree}`,
    ])
  }
  let kept = `skills-kept-${
    (await git(tree, ['rev-parse', 'HEAD^{tree}'])).trim()
  }`
  let held = await run(
    ['show-ref', '--verify', '--quiet', `refs/heads/${kept}`],
    tree,
  )
  if (!held.ok) await git(tree, ['branch', kept, 'HEAD'])
  // Only a stopped rebase has something to quit, and it holds HEAD detached.
  if (!branch) await run(['rebase', '--quit'], tree)
  await git(tree, [
    ...quiet,
    'switch',
    '--quiet',
    '-C',
    branch ?? `skills-${crypto.randomUUID()}`,
    head,
  ])
  console.warn(`@yaks/persona skills — ${tree} started again; kept ${kept}`)
}

let dirty = async (tree: string, git: Git): Promise<boolean> =>
  !!(await git(tree, ['status', '--porcelain=v1', '--untracked-files=all']))
    .trim()

/** Bring the export's linked worktree to `head`, clean, making it when there is
 * none. Never writes the primary checkout, and loses no commit or file: a
 * landed branch fast-forwards, and anything else is kept before a restart. */
export let prepareTree = async (
  root: string,
  common: string,
  head: string,
  tree: string,
  git: Git,
  run: Run,
): Promise<void> => {
  try {
    await fs.lstat(tree)
  } catch (error) {
    if (!fs.isNotFound(error)) throw error
    await git(root, [
      'worktree',
      'add',
      '-b',
      `skills-${crypto.randomUUID()}`,
      tree,
      head,
    ])
    return
  }
  let dir = (await git(tree, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ])).trim()
  let gitdir =
    (await git(tree, ['rev-parse', '--path-format=absolute', '--git-dir']))
      .trim()
  let top = (await git(tree, ['rev-parse', '--show-toplevel'])).trim()
  // Exit 1 is a detached HEAD, as a stopped rebase leaves it.
  let on = await run(['symbolic-ref', '--quiet', 'HEAD'], tree)
  if (!on.ok && on.code != 1) throw new Error(on.err || on.out)
  let branch = on.ok ? on.out.trim() : undefined
  let primary = (await git(root, ['symbolic-ref', '--quiet', 'HEAD'])).trim()
  if (
    await fs.realPath(dir) != common || await fs.realPath(tree) == root ||
    await fs.realPath(gitdir) == common || top != await fs.realPath(tree) ||
    branch == primary
  ) throw new Refused('skills: export needs a linked worktree of its own')
  let again = () =>
    restart(tree, head, branch?.replace(/^refs\/heads\//, ''), git, run)
  if (!branch || await dirty(tree, git)) return await again()
  let current = (await git(tree, ['rev-parse', 'HEAD'])).trim()
  if (current == head) return
  let ancestor = await run(
    ['merge-base', '--is-ancestor', current, head],
    tree,
  )
  if (!ancestor.ok) {
    if (ancestor.code != 1) throw new Refused(ancestor.err || ancestor.out)
    return await again()
  }
  await git(tree, ['merge', '--ff-only', head])
  // The ignore rules moved with it: a generated file they covered before can
  // be untracked now, and landing refuses a dirty worktree.
  if (await dirty(tree, git)) await again()
}

// Compare raw bytes (including BOM/encoding) and never follow symlinks. Missing
// paths agree only with a planned deletion; every other I/O fault propagates.
export let exact = async (
  root: string,
  path: string,
  expected: string | undefined,
): Promise<boolean> => {
  try {
    let at = root
    for (let part of path.slice(root.length + 1).split('/')) {
      at += `/${part}`
      if ((await fs.lstat(at)).isSymlink) return false
    }
    if (expected == undefined) return false
    let bytes = await fs.readFile(path)
    let wanted = new TextEncoder().encode(expected)
    return bytes.length == wanted.length &&
      bytes.every((b, i) => b == wanted[i])
  } catch (error) {
    if (fs.isNotFound(error)) return expected == undefined
    throw error
  }
}

let gone = (error: unknown) =>
  fs.isNotFound(error) ||
  fs.isNotADirectory(error)

/** How long a change time stays racy: past the coarsest timestamp tick a
 * filesystem keeps, so a rewrite of equal size can no longer share it. */
export let RACY = 2_000

// One line per path: its kind, inode, size and change times, or its absence.
// A path changed within RACY of `now` is racy, as Git calls it: a rewrite in
// the same tick would leave every stat equal, so it has no stable mark.
let mark = async (path: string, now: number): Promise<string | undefined> => {
  try {
    let i = await fs.lstat(path)
    let kind = i.isSymlink ? 'l' : i.isDirectory ? 'd' : 'f'
    let changed = i.ctime?.getTime() ?? i.mtime?.getTime() ?? now
    if (changed > now - RACY) return
    let times = `${i.mtime?.getTime()} ${i.ctime?.getTime()}`
    return `${path} ${kind} ${i.ino} ${i.size} ${times}`
  } catch (error) {
    if (gone(error)) return `${path} -`
    throw error
  }
}
// Listed a directory at a time, so the thread runs its timers between them.
let walk = async (
  dir: string,
  out: string[],
  now: number,
): Promise<boolean> => {
  let line = await mark(dir, now)
  if (line === undefined) return false
  out.push(line)
  let entries: fs.DirEntry[]
  try {
    entries = await Array.fromAsync(fs.readDir(dir))
  } catch (error) {
    if (gone(error)) return true
    throw error
  }
  for (let entry of entries.sort((a, b) => a.name < b.name ? -1 : 1)) {
    let path = `${dir}/${entry.name}`
    if (entry.isDirectory) {
      if (!await walk(path, out, now)) return false
    } else {
      let line = await mark(path, now)
      if (line === undefined) return false
      out.push(line)
    }
  }
  return true
}

/** What a sync of `root` reads from disk, as stats: the checkout's index and
 * HEAD (the tracked set, staged blobs and branch) and every path under
 * .claude/skills. Equal stamps mean a sync would read the same files, so a
 * watcher compares these instead of syncing; a racy path keeps it syncing
 * until its change is RACY old. No Git process runs, and no stat or listing
 * holds the thread: a box under load can take seconds over one. */
export let stamp = async (
  root: string,
  now: number = Date.now(),
): Promise<string> => {
  let out: string[] = []
  let racy = () => `racy ${crypto.randomUUID()}`
  for (let name of ['index', 'HEAD']) {
    let line = await mark(`${root}/.git/${name}`, now)
    if (line === undefined) return racy()
    out.push(line)
  }
  if (!await walk(`${root}/.claude/skills`, out, now)) return racy()
  return out.join('\n')
}
