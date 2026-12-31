import { trash } from '@yaks/process/trash'
import * as io from '@yaks/file/io'
import { line } from '@yaks/query'
import * as system from '@yaks/process/system'
import { command as processCommand, pids } from '@yaks/process/command'
// Git checkouts on the machine this process runs on: find one, record what Git
// reports about it, create a new worktree, take one back once it holds
// nothing, and create it again where it stood.
//
// Git is authoritative here. The graph holds an observation of what Git
// reports, and writing that observation again changes nothing, so discovery
// can be run at any time. These functions run `git` as a subprocess, so they
// are kept out of ./mod.ts, which type-checks with only the web platform in
// scope.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid, identityEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { and, distinct, eq, fields, list, present } from '@yaks/query'
import { refEid } from './comp.ts'
import { localFilesystem } from './placement.ts'
import { checkoutBase } from './checkout.ts'
import { spares } from './spare.ts'
import { cache } from './cache.ts'
export { filesystemEid, localFilesystem } from './placement.ts'

export { checkoutDoc } from './checkout_vocab.ts'

/** The entity id of a repository: its declared identity, the canonical common
 * Git directory. */
export let repositoryEid = (common: string, workspace: string): string =>
  identityEid('repository', [workspace, common])
/** The entity id of a checkout, derived from its repository and its canonical
 * root path. */
export let worktreeEid = (repository: string, path: string): string =>
  derivedEid('worktree|' + repository + '|' + path)

let git = async (cwd: string, args: string[], optional = false) => {
  let p = await processCommand('git', {
    cwd,
    args,
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  let text = new TextDecoder().decode(p.stdout).trimEnd()
  if (!p.success && !optional) {
    throw new Error(
      'git ' + args.join(' ') + ': ' +
        new TextDecoder().decode(p.stderr).trim(),
    )
  }
  return p.success ? text : undefined
}
let row = async (g: Graph, eid: string) => (await g.get([eid]))[0]
let canonical = async (path: string): Promise<string> => {
  // The parent directories that do exist are canonicalized, so a path can be
  // canonicalized before the checkout at the end of it has been created.
  try {
    return await io.realPath(path)
  } catch (e) {
    if (!io.isNotFound(e)) throw e
    let absolute = path.startsWith('/') ? path : system.cwd() + '/' + path
    let parts: string[] = []
    for (let part of absolute.split('/')) {
      if (part == '..') parts.pop()
      else if (part && part != '.') parts.push(part)
    }
    let normalized = '/' + parts.join('/')
    let at = normalized.lastIndexOf('/')
    return await canonical(normalized.slice(0, at) || '/') + '/' +
      normalized.slice(at + 1)
  }
}

let exists = (path: string): Promise<boolean> =>
  io.lstat(path).then(() => true, (error) => {
    if (io.isNotFound(error)) return false
    throw error
  })

// Serialize creation and restoration at one worktree path, including requests
// through different graph clients. The advisory lock holds across processes,
// and the kernel releases it if this one dies. Lock files stay: unlinking one
// races with processes waiting on it.
let pending = new Map<string, Promise<unknown>>()
let locked = async <T>(
  common: string,
  path: string,
  change: () => Promise<T>,
): Promise<T> => {
  let before = pending.get(path) ?? Promise.resolve()
  let run = before.catch(() => {}).then(async () => {
    let dir = common + '/yaks-locks'
    await io.mkdir(dir, { recursive: true })
    let file = await io.open(
      dir + '/' + derivedEid('worktree lock|' + common + '|' + path),
      { create: true, write: true },
    )
    try {
      await file.lock(true)
      return await change()
    } finally {
      file.close()
    }
  })
  pending.set(path, run)
  try {
    return await run
  } finally {
    if (pending.get(path) === run) pending.delete(path)
  }
}

/** Canonical Git directories for the checkout containing `cwd`, or nothing
 * when that directory is gone or is not a checkout. Other filesystem and
 * subprocess failures remain errors. This observation writes no graph rows. */
export let locate = async (cwd: string): Promise<
  { path: string; common: string; gitdir: string } | undefined
> => {
  let dirs: string | undefined
  try {
    dirs = await git(cwd, [
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-common-dir',
      '--absolute-git-dir',
    ])
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('fatal: not a git repository')
    ) {
      try {
        await io.lstat(`${cwd}/.git`)
      } catch (missing) {
        if (io.isNotFound(missing)) return undefined
        throw missing
      }
    }
    if (!io.isNotFound(error)) {
      throw new Error(`Git checkout ${cwd}: ${String(error)}`, {
        cause: error,
      })
    }
    // ENOENT can also mean the git executable is missing. Only a missing
    // checkout directory is an absent observation.
    try {
      await io.stat(cwd)
    } catch (missing) {
      if (io.isNotFound(missing)) return undefined
      throw missing
    }
    throw new Error(`Git checkout ${cwd}: ${String(error)}`, { cause: error })
  }
  if (!dirs) return undefined
  let [path, common, gitdir] = await Promise.all(
    dirs.split('\n').map((dir) => io.realPath(dir)),
  )
  return { path, common, gitdir }
}

/** Current primary checkouts on this filesystem. Historical observations and
 * managed restore records do not stand in for a checkout that Git can open. */
export let primary = async (g: Graph): Promise<string[]> => {
  let filesystem = await localFilesystem(g)
  let refs = await g.rows(and(
    present('worktree'),
    eq('worktree.repository.repository.workspace', filesystem.entity.eid),
    distinct('worktree.repository'),
  ))
  let ids = refs.map((r) => r.value).filter((id): id is string =>
    typeof id == 'string'
  )
  let repos = ids.length ? await g.get(ids, ['repository']) : []
  let dirs = repos.flatMap((b) => {
    let common = (b.repository as Comp | undefined)?.common
    return typeof common == 'string' ? [common] : []
  })
  if (!dirs.length) return []
  let rows = await g.read(and(
    present('worktree'),
    eq('worktree.repository.repository.workspace', filesystem.entity.eid),
    eq('worktree.repository', list(...ids)),
    eq('worktree.gitdir', list(...dirs)),
    fields(
      'worktree.repository',
      'worktree.gitdir',
      'workspace.root',
      'worktree.repository.repository.common',
    ),
  ))
  let common = new Map(
    rows.filter((b) => b.repository).map((b) => [
      b.entity.eid,
      (b.repository as Comp).common,
    ]),
  )
  let trees = rows.filter((b) => b.worktree)
  let roots: string[] = []
  for (let b of trees) {
    let tree = b.worktree as Comp
    let root = (b.workspace as Comp | undefined)?.root
    let dir = common.get(String(tree.repository))
    if (
      typeof dir != 'string' || tree.gitdir != dir || typeof root != 'string'
    ) {
      continue
    }
    let current = await locate(root)
    if (
      current && current.gitdir == dir && current.common == dir &&
      current.path == root
    ) roots.push(root)
  }
  return [...new Set(roots)].sort()
}

/** Retire obsolete unmanaged checkout observations of the repository at
 * `common`, keeping the entity and its other components. Managed rows retain
 * the history required by restore, and are not read: a repository keeps
 * thousands. */
export let reconcile = async (
  g: Graph,
  common: string,
  repository: string,
): Promise<void> => {
  for (
    let tree of await g.read(
      line`.worktree.repository=${repository}&.worktree.managed!=true ?workspace`,
    )
  ) {
    let w = tree.worktree as Comp
    let path = (tree.workspace as Comp | undefined)?.root
    if (w.managed || typeof path != 'string') continue
    let current = await locate(path)
    if (
      current?.path == path && current.common == common &&
      current.gitdir == w.gitdir
    ) continue
    await g.apply([{
      entity: { eid: tree.entity.eid },
      worktree: null,
      $was: {
        worktree: Object.fromEntries(
          Object.entries(w).map(([key, value]) => [key, token(value)]),
        ),
      },
    }])
  }
}

/** Find the checkout containing `cwd`, and update the repository's refs from
 * Git. A ref that Git no longer has keeps its row, marked absent. With
 * `refs: false`, only the checkout's own row: a pass over many checkouts of
 * one repository would otherwise read and compare every ref it has (a
 * thousand and more) once for each. */
export let discover = async (
  g: Graph,
  cwd: string,
  o: { refs?: boolean } = {},
): Promise<Bundle> => {
  // Git is asked everything at once: each answer is about the checkout that
  // holds `cwd`, from wherever in it `cwd` is, and a session opening pays for
  // one round of processes rather than six in a row.
  let [dirs, head, branch, refs] = await Promise.all([
    locate(cwd),
    git(cwd, ['rev-parse', '--verify', 'HEAD'], true),
    git(cwd, ['symbolic-ref', '-q', 'HEAD'], true),
    o.refs == false ? undefined : git(cwd, [
      'for-each-ref',
      '--format=%(refname)%09%(objectname)%09%(symref)',
    ]).catch((error: Error) => error),
  ])
  // Outside a checkout every command fails; that it is not one is the answer.
  if (!dirs) throw new Error('not a checkout: ' + cwd)
  if (refs instanceof Error) throw refs
  let { path, common, gitdir } = dirs
  let filesystem = await localFilesystem(g)
  let repository = repositoryEid(common, filesystem.entity.eid)
  let eid = worktreeEid(repository, path)
  let bundles: Bundle[] = [{
    entity: { eid: repository },
    repository: { common, workspace: filesystem.entity.eid },
  }]
  let found = new Set<string>()
  for (let line of (refs ?? '').split('\n').filter(Boolean)) {
    let [name, oid, target] = line.split('\t')
    let id = refEid(repository, name)
    found.add(id)
    bundles.push({
      entity: { eid: id },
      ref: {
        app: repository,
        name,
        oid,
        target: target || null,
        present: true,
      },
    })
  }
  // A branch with no commits yet still gets an entity, even though Git has no
  // ref for it.
  if (refs != null && branch && !found.has(refEid(repository, branch))) {
    let id = refEid(repository, branch)
    found.add(id)
    bundles.push({
      entity: { eid: id },
      ref: {
        app: repository,
        name: branch,
        oid: null,
        target: null,
        present: false,
      },
    })
  }
  // Only a ref still marked present can have gone: the repository's absent
  // ones, every branch a session ever cut, are many times the present.
  let present = refs == null ? [] : await g.rows(
    line`.ref.app=${repository}&.ref.present=true .fields=entity.eid`,
  ) as { eid: string }[]
  for (let { eid } of present) {
    if (!found.has(eid)) {
      bundles.push({
        entity: { eid },
        ref: { present: false, oid: null, target: null },
      })
    }
  }
  let old = await row(g, eid)
  let tree: Bundle = {
    entity: { eid },
    worktree: {
      repository,
      gitdir,
      head: head ?? null,
      branch: branch ? refEid(repository, branch) : null,
      managed: Boolean((old?.worktree as Comp | undefined)?.managed),
    },
  }
  tree.workspace = {
    machine: (filesystem.workspace as Comp).machine,
    root: path,
  }
  bundles.push(tree)
  // Write only the rows whose values actually changed, so that discovering an
  // unchanged checkout updates no timestamps and notifies nobody.
  let previous = await g.get(
    bundles.map((b) => b.entity.eid),
    ['repository', 'ref', 'worktree', 'workspace'],
  )
  let byId = new Map(previous.map((b) => [b.entity.eid, b]))
  let changed = bundles.filter((b) =>
    Object.entries(b).some(([k, v]) =>
      k != 'entity' &&
      Object.entries(v as Comp).some(([prop, value]) =>
        (typeof value == 'boolean'
          ? Boolean((byId.get(b.entity.eid)?.[k] as Comp | undefined)?.[prop])
          : ((byId.get(b.entity.eid)?.[k] as Comp | undefined)?.[prop] ??
            null)) !== (value ?? null)
      )
    )
  )
  if (changed.length) await g.apply(changed)
  return (await row(g, eid))!
}

/** Repeating the same base request uses its original commit, even after a
 * branch moves. A different base must still name that pinned commit. With
 * `spare`, the checkout is made from the spare beside it ({@link keepSpare}) when
 * there is one. */
export type CheckoutRequest = {
  path: string
  base?: string
  branch?: string
  spare?: boolean
}
let resolve = async (source: string, base: string): Promise<string> =>
  (await git(source, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    base + '^{commit}',
  ]))!
/** Create a worktree, safely repeatable after a failure. A path that already
 * exists must be a checkout of the same repository. HEAD is detached unless a
 * branch is named, and the base is resolved to a commit, so uncommitted files
 * are never copied. Git's own worktree and ref locks settle races between
 * processes. */
let create = async (g: Graph, source: string, request: CheckoutRequest) => {
  let home = await discover(g, source)
  let repository = String((home.worktree as Comp).repository)
  let path = await canonical(request.path)
  let eid = worktreeEid(repository, path)
  let old = await row(g, eid)
  let intent = old?.checkout as Comp | undefined
  let resolved = intent
    ? await checkoutBase(intent, request.base, (name) => resolve(source, name))
    : undefined
  if (intent && (intent.branch ?? null) !== (request.branch ?? null)) {
    throw new Error('checkout request conflicts with existing branch intent')
  }
  if (old?.worktree && !intent) {
    throw new Error(
      'existing checkout must be attached by home, not created again',
    )
  }
  if (old?.worktree && intent?.state == 'ready') {
    await replace(g, path, old.worktree as Comp, request.spare)
    let current = await discover(g, path)
    if ((current.worktree as Comp).repository != repository) {
      throw new Error('worktree repository mismatch')
    }
    return current
  }
  if (!intent) {
    try {
      await io.stat(path)
      throw new Error('checkout path already exists; attach with home instead')
    } catch (e) {
      if (!io.isNotFound(e)) throw e
    }
  }
  await g.apply([{
    entity: { eid },
    checkout: {
      repository,
      path,
      requested: intent?.requested ?? request.base ?? 'HEAD',
      branch: request.branch ?? null,
      state: 'preparing',
      error: null,
    },
  }])
  let base: string
  try {
    base = resolved ?? await resolve(source, request.base ?? 'HEAD')
    await g.apply([{ entity: { eid }, checkout: { base } }])
  } catch (error) {
    await g.apply([{
      entity: { eid },
      checkout: { state: 'failed', error: String(error) },
    }])
    throw error
  }
  try {
    await add(
      source,
      path,
      request.branch ? ['-b', request.branch] : ['--detach'],
      base,
      request.spare,
    )
  } catch (failure) {
    // Another process, or a crash after `git worktree add` succeeded, may have
    // already done this; check before reporting a failure.
    try {
      let current = await discover(g, path)
      let c = current.worktree as Comp
      let desiredBranch = request.branch
        ? refEid(repository, 'refs/heads/' + request.branch)
        : null
      if (
        c.repository != repository || c.head != base ||
        (c.branch ?? null) != desiredBranch
      ) throw failure
    } catch {
      await g.apply([{
        entity: { eid },
        checkout: { state: 'failed', error: String(failure) },
      }])
      throw failure
    }
  }
  let current = await discover(g, path)
  await g.apply([{
    entity: { eid: current.entity.eid },
    worktree: { managed: true },
    checkout: { state: 'ready', error: null },
  }])
  return (await row(g, current.entity.eid))!
}

/** The checkout containing `cwd`, or undefined when `cwd` is not inside one.
 * Creating a worktree always goes through `discover`, which refuses that. */
export let checkoutAt = async (
  g: Graph,
  cwd: string,
): Promise<Bundle | undefined> => {
  if (!await locate(cwd)) {
    return undefined
  }
  return discover(g, cwd)
}

export let createWorktree = async (
  g: Graph,
  source: string,
  request: CheckoutRequest,
): Promise<Bundle> => {
  let path = await canonical(request.path)
  return locked(
    await commonOf(source),
    path,
    () => create(g, source, { ...request, path }),
  )
}

let commonOf = async (source: string): Promise<string> =>
  io.realPath(
    (await git(source, [
      'rev-parse',
      '--path-format=absolute',
      '--git-common-dir',
    ]))!,
  )

let { add, keep } = spares({
  git,
  exists,
  entries: io.readDir,
  remove: (path) =>
    io.remove(path, { recursive: true }).catch((error) => {
      if (!io.isNotFound(error)) throw error
    }),
  lock: async (source, path, change) =>
    locked(await commonOf(source), path, change),
})

/**
 * Cut the spare checkout beside `path` from `base` (a commit or ref of the
 * repository `source` is a checkout of), unless one is there: a checkout
 * created in that directory with `spare` is made from it in about a second,
 * where one cut whole writes every file and installs its dependencies. It is
 * cut under a name of its own and moved once whole, so nothing takes it half
 * made. Its Git registration stays locked through publication and claim; a
 * concurrent prune cannot remove it. Unfinished cuts are removed first.
 *
 * ```ts ignore
 * import { createWorktree, keepSpare } from '@yaks/git/host'
 *
 * let path = '/srv/runs/S-1'
 * await createWorktree(graph, '/srv/repo', { path, branch: 'b', spare: true })
 * await keepSpare('/srv/repo', path, 'refs/heads/main') // for the next one
 * ```
 */
export let keepSpare = async (
  source: string,
  path: string,
  base = 'HEAD',
): Promise<void> => {
  await keep(source, await canonical(path), base)
}

/** Why a worktree was kept: uncommitted files, commits that exist nowhere
 * else, an unfinished Git operation or lock, or a run that took it up
 * again. */
export type Held = 'dirty' | 'unlanded' | 'busy' | 'taken'

/** What the scan reads of this host's processes, each read failing as procfs
 * does: `procfs` reads Linux's, and a test hands the scan its own. */
export type Procs = {
  /** Every process listed, by pid. */
  pids: () => Promise<string[]>
  /** The uid that owns a process. */
  owner: (pid: string) => Promise<number>
  /** A process's canonical working directory. */
  cwd: (pid: string) => Promise<string>
  /** Where a process's open descriptors point; one that closed reads `''`. */
  links: (pid: string) => Promise<string[]>
  /** The cwd and absolute open file paths of each same-user process ptrace
   * hides, keyed by PID. Processes that cannot be read are absent. */
  privileged: (pids: string[]) => Promise<Record<string, string[]>>
}

// Linux's ptrace checks can hide even a same-user cwd (a capability-bearing
// manager or a non-dumpable PAM helper). Ask the user manager for a privileged
// reader in one launch. The root-owned helper and sudo permission are
// installed as described in README.md.
let readPrivileged = async (pids: string[]): Promise<unknown> => {
  let read = await processCommand('systemd-run', {
    args: [
      '--user',
      '--quiet',
      '--wait',
      '--pipe',
      '--collect',
      '/usr/bin/sudo',
      '-n',
      '/usr/local/libexec/yak-process-cwd',
      ...pids,
    ],
    env: {
      XDG_RUNTIME_DIR: `/run/user/${system.uid()}`,
      DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${system.uid()}/bus`,
    },
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  if (!read.success) return
  try {
    return JSON.parse(new TextDecoder().decode(read.stdout))
  } catch {
    return
  }
}

let absolutePaths = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 &&
  value.every((path) => typeof path == 'string' && path.startsWith('/'))

let privileged: Procs['privileged'] = async (pids) => {
  let found = await readPrivileged(pids)
  if (found && typeof found == 'object' && !Array.isArray(found)) {
    let rows = found as Record<string, unknown>
    return Object.fromEntries(
      pids.filter((pid) => absolutePaths(rows[pid])).map((pid) => [
        pid,
        rows[pid] as string[],
      ]),
    )
  }
  if (pids.length == 1) {
    return absolutePaths(found) ? { [pids[0]]: found } : {}
  }
  // The original installed helper accepts a single PID.
  return Object.assign(
    {},
    ...await Promise.all(pids.map((pid) => privileged([pid]))),
  )
}

/** This Linux host's processes, read from `/proc`. */
export let procfs: Procs = {
  pids: async () => {
    if (system.os != 'linux') {
      throw new Error('Worktree collection requires a local process scan')
    }
    return (await pids()).map(String)
  },
  owner: async (pid) => (await io.stat(`/proc/${pid}`)).uid,
  cwd: (pid) => io.realPath(`/proc/${pid}/cwd`),
  links: async (pid) => {
    let fd = `/proc/${pid}/fd`
    return await Promise.all(
      (await Array.fromAsync(io.readDir(fd))).map((entry) =>
        io.readLink(`${fd}/${entry.name}`).catch((error) => {
          if (io.isNotFound(error)) return ''
          throw error
        })
      ),
    )
  },
  privileged,
}

// Ask procfs about this user's processes, then give the privileged reader
// the PIDs ptrace hid. The helper checks their owner again.
let scan = async (
  procs: Procs,
  read: (pid: string) => Promise<string[]>,
  hidden = (paths: string[]) => paths,
): Promise<string[]> => {
  let denied: string[] = []
  let paths = await Promise.all((await procs.pids()).map(async (pid) => {
    try {
      if (await procs.owner(pid) != system.uid()) return []
      try {
        return await read(pid)
      } catch (error) {
        if (!io.isPermissionDenied(error)) throw error
        denied.push(pid)
      }
    } catch { /* The process went away before it could be read. */ }
    return []
  }))
  if (denied.length) {
    let found = await procs.privileged(denied).catch(() => ({}))
    paths.push(...Object.values(found).map(hidden))
  }
  return paths.flat()
}

/** Canonical directories occupied by this user's live local processes,
 * including agents outside the graph. A process that cannot be read holds
 * nothing. */
export let processCwds = async (procs = procfs): Promise<Set<string>> =>
  new Set([
    await io.realPath(system.cwd()),
    ...await scan(
      procs,
      async (pid) => [await procs.cwd(pid)],
      (paths) => paths.slice(0, 1),
    ),
  ])

/** Paths occupied by this user's processes: their directories and open files.
 * Procfs links name the canonical file even when it was opened through a
 * symlink. A process that cannot be read holds nothing. */
export let processPaths = async (procs = procfs): Promise<Set<string>> =>
  new Set(
    await scan(procs, async (pid) => [
      await procs.cwd(pid),
      ...(await procs.links(pid)).filter((path) => path.startsWith('/'))
        .map((path) => path.replace(/ \(deleted\)$/, '')),
    ]),
  )

// How old an empty index lock is before it can be called abandoned: a guard for
// a Git the process scan cannot read, such as another user's.
let ABANDONED = 10_000

/** Remove the `index.lock` a killed Git left in `gitdir`, and answer whether
 * there was one. Git keeps the lock open from creating it until the new index
 * is written, so an empty lock no process has open belongs to nobody. One with
 * content stays: `git commit` closes its lock while an editor is open. The
 * caller holds the checkout's land lock, so no landing replaces the file. */
export let clearIndexLock = async (
  gitdir: string,
  processes: () => Promise<Set<string>> = processPaths,
  now: number = Date.now(),
): Promise<boolean> => {
  let path = `${gitdir}/index.lock`
  let empty = async () => {
    let seen = await io.stat(path)
    return seen.size ? undefined : seen
  }
  try {
    let seen = await empty()
    if (!seen?.mtime || now - seen.mtime.getTime() < ABANDONED) return false
    if ((await processes()).has(await io.realPath(path))) return false
    // Another Git may have taken the lock during the scan.
    let still = await empty()
    if (
      still?.ino != seen.ino || still.mtime?.getTime() != seen.mtime.getTime()
    ) return false
    await io.remove(path)
    return true
  } catch (error) {
    if (io.isNotFound(error)) return false
    throw error
  }
}

/** A process using any path inside a worktree keeps the whole checkout. */
export let inUse = (path: string, cwds: Set<string>): boolean =>
  cwds.has(path) || cwds.values().some((cwd) => cwd.startsWith(path + '/'))

// A git command's output, or nothing when it failed or could not run at all —
// a path that is not a checkout is an answer here, not an error.
let quiet = (cwd: string, args: string[]): Promise<string | undefined> =>
  git(cwd, args, true).catch(() => undefined)

// The gitdir a linked worktree's `.git` file names, or nothing for a primary
// checkout or a path that is not a checkout at all. A worktree linked with
// `--relative-paths` names it relative to itself, never to this process.
let gitdirOf = async (path: string): Promise<string | undefined> => {
  let named = /^gitdir:\s*(.+)$/m.exec(
    await io.readTextFile(path + '/.git').catch(() => ''),
  )?.[1]?.trim()
  return named && !named.startsWith('/') ? `${path}/${named}` : named
}

// Git keeps operation state with the worktree, even after the process exits.
let BUSY = new Set([
  'rebase-merge',
  'rebase-apply',
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'sequencer',
  'BISECT_START',
  'locked',
  'index.lock',
])

let busy = async (path: string): Promise<boolean> => {
  let dir = await gitdirOf(path)
  if (!dir) return false
  try {
    for await (let entry of io.readDir(dir)) {
      if (BUSY.has(entry.name)) return true
    }
  } catch (error) {
    if (!io.isNotFound(error)) throw error
  }
  return false
}

/** A worktree Git has already lost: the gitdir its `.git` file names is gone,
 * so nothing can be committed from it and nothing read out of it. */
export let lost = async (path: string): Promise<boolean> => {
  let named = await gitdirOf(path)
  return !!named && !await io.stat(named).then(() => true, () => false)
}

/** Whether Git reads the checkout at `path`: its `.git` is there, and so is
 * the Git directory it names. A removal takes a checkout apart and a restore
 * puts one back, so for a while there can be no repository there. */
export let readable = async (path: string): Promise<boolean> => {
  let there = await io.stat(path + '/.git').then(() => true, () => false)
  return there && !await lost(path)
}

/// moved('a b J <j@x> 1700000000 -0400\tcommit: x\n') -> 1700000000000
/// moved('') -> 0
/** When a reflog's last entry moved HEAD, in milliseconds: the time written
 * in the entry, not the file's. `git gc` expires every worktree's reflog,
 * rewriting each file whole with the same entries, so its mtime says when
 * gc last ran. */
export let moved = (reflog: string): number => {
  let last = reflog.trimEnd().split('\n').at(-1) ?? ''
  let at = Number(/ (\d+) [+-]\d{4}\t/.exec(last)?.[1])
  return Number.isSafeInteger(at) ? at * 1000 : 0
}

/** How long, in milliseconds, since Git last moved this linked worktree's
 * HEAD: a commit, checkout, rebase or reset, by its reflog's last entry, or
 * HEAD's own write. Editing or staging a file moves neither, but it makes the
 * worktree dirty, and a dirty worktree is kept at any age. Zero for anything
 * that is not a linked worktree. */
export let idleFor = async (
  path: string,
  now: number = Date.now(),
): Promise<number> => {
  let dir = await gitdirOf(path)
  if (!dir) return 0
  let [head, reflog] = await Promise.all([
    io.stat(dir + '/HEAD').then((s) => s.mtime?.getTime() ?? 0, () => 0),
    io.readTextFile(dir + '/logs/HEAD').then(moved, () => 0),
  ])
  return Math.max(0, now - Math.max(head, reflog))
}

/** The linked worktrees of the repository whose common Git directory is
 * `common`: every checkout `git worktree list` names but the primary one.
 * Git's records of worktrees whose directory is already gone are pruned
 * first, so none of those is named. */
export let linked = async (common: string): Promise<string[]> => {
  let at = ['--git-dir=' + common, 'worktree']
  await quiet(common, [...at, 'prune'])
  let list = await quiet(common, [...at, 'list', '--porcelain']) ?? ''
  return list.split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
    .slice(1)
}

// What `git status` says of a checkout, from one process: whether it has
// uncommitted files, the commit it stands at and the branch it is on, by its
// short name. Nothing when the path is not a checkout.
let standing = async (path: string) => {
  let said = await quiet(path, ['status', '--porcelain=v2', '--branch'])
  if (said == null) return undefined
  let lines = said.split('\n')
  let header = (key: string) =>
    lines.find((l) => l.startsWith(`# branch.${key} `))?.split(' ')[2]
  let head = header('oid')
  let branch = header('head')
  return {
    dirty: lines.some((l) => l && !l.startsWith('#')),
    head: head == '(initial)' ? undefined : head,
    branch: branch == '(detached)' ? undefined : branch,
  }
}

// Containment on main proves landing only after the branch wrote work of its
// own. Reflogs retain commits through a rebase; a creation or a fast-forward
// alone is not work. Missing/expired evidence keeps the checkout.
let committed = async (path: string, branch: string, head: string) => {
  let log = await quiet(path, [
    'reflog',
    'show',
    '--format=%H%x09%gs',
    branch,
  ])
  let entries = log?.split('\n').filter(Boolean) ?? []
  let start = entries.at(-1)?.split('\t')[0]
  if (!start) return false
  let headLog = await quiet(path, [
    'reflog',
    'show',
    '--format=%H%x09%gs',
    'HEAD',
  ])
  for (let entry of [...entries, ...headLog?.split('\n') ?? []]) {
    let [hash, message] = entry.split('\t')
    if (
      !/^(commit(?: \([^)]*\))?|cherry-pick|rebase \((?:pick|continue)\)):/
        .test(
          message ?? '',
        )
    ) continue
    if (
      await quiet(path, ['merge-base', '--is-ancestor', hash, start]) == null &&
      await quiet(path, ['merge-base', '--is-ancestor', hash, head]) != null
    ) return true
  }
  return false
}

// What a checkout holds, beside the branch it stands on.
let holding = async (
  path: string,
  landed?: string,
  base?: string,
): Promise<{ held?: Held; branch?: string }> => {
  if (await busy(path)) return { held: 'busy' }
  let at = await standing(path)
  if (at?.dirty) return { held: 'dirty' }
  if (!at?.head) return { held: 'unlanded' }
  let own = at.branch && `refs/heads/${at.branch}`
  if (landed) {
    let merged = !!own && own != landed &&
      (!!base || await committed(path, own, at.head)) &&
      await quiet(path, [
          'merge-base',
          '--is-ancestor',
          at.head,
          landed,
        ]) != null
    return { held: merged ? undefined : 'unlanded', branch: at.branch }
  }
  let elsewhere = (await quiet(path, [
    'for-each-ref',
    '--contains',
    at.head,
    '--format=%(refname)',
    'refs/heads/',
  ]) ?? '').split('\n').filter((ref) => ref && ref != own)
  return { held: elsewhere.length ? undefined : 'unlanded', branch: at.branch }
}

/** What this worktree still holds, `undefined` when it holds nothing: a clean
 * working tree whose HEAD already exists on some other branch — the base it was
 * created from, a parent's branch, main. Its own branch never counts; that is
 * what "unlanded" means. A path that is not a worktree at all is reported as
 * `unlanded` — kept, never guessed at. With `landed`, only that full local
 * branch ref counts as a landing (for example `refs/heads/main`), and the
 * branch reflog must prove it committed work still contained in HEAD. A fresh
 * branch or missing reflog evidence is kept. A lock or unfinished Git
 * operation keeps a linked worktree as `busy`. A caller supplying the checkout's
 * pinned `base` needs no reflog evidence: a clean checkout whose HEAD is on
 * `landed` holds nothing, whether it is still at that commit or was only
 * brought forward. */
export let holds = async (
  path: string,
  landed?: string,
  base?: string,
): Promise<Held | undefined> => (await holding(path, landed, base)).held

// Git silently discards ignored files on worktree removal. Dependency/build
// caches and declared scratch are reproducible; every other ignored path is
// kept separately before the checkout goes.
let keepIgnored = async (path: string) => {
  let files = await git(path, [
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '-z',
  ])
  for (let file of files!.split('\0').filter(Boolean)) {
    if (cache(file)) continue
    await trash(`${path}/${file}`)
  }
}

/** Remove one worktree — the directory and the branch it was created on —
 * unless it still holds something. Returns what kept it, or nothing, and
 * throws Git's own words when Git refuses a step. A worktree Git has lost is
 * kept: its unique contents cannot be proved absent. Nothing here passes
 * `--force`, so Git's own refusal is a second guard behind `holds`. It is
 * removed under the lock creation takes at its path, after `free` (asked under
 * that lock) says nobody took it up again: a checkout created there meanwhile
 * waits for the removal to finish and cuts it again, rather than finding it
 * half gone. */
export let reclaim = async (
  path: string,
  landed?: string,
  base?: string,
  free: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<Held | undefined> => {
  if (await lost(path)) {
    // Without Git's index and HEAD, cleanliness and landing cannot be proved.
    return 'unlanded'
  }
  let common = await commonOf(path)
  return locked(common, await canonical(path), async () => {
    let { held, branch } = await holding(path, landed, base)
    if (held == 'busy') return held
    let caches = ['.cache', '.scratch', 'node_modules']
    let ignored = (await quiet(path, [
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--directory',
      '-z',
      '--',
      ...caches.map((dir) => dir + '/'),
    ]))?.split('\0')
    let disposable = caches.filter((dir) => ignored?.includes(dir + '/'))
    if (held && !disposable.length) return held
    if (!await free()) return 'taken'
    if (await busy(path)) return 'busy'
    // Release reproducible dependencies and scratch database copies even
    // when uncommitted files or unlanded commits keep the checkout.
    for (let dir of disposable) {
      await io.remove(`${path}/${dir}`, { recursive: true })
    }
    if (held) return held
    await keepIgnored(path)
    await git(path, ['worktree', 'remove', path])
    // The branch outlives its worktree, and only the repository can delete
    // it. `-D` is safe here: the commits were proved to exist on another
    // branch.
    if (branch) {
      await quiet(common, ['--git-dir=' + common, 'branch', '-D', branch])
    }
    return undefined
  })
}

/** The size of an untracked file too large to commit when shelving: a
 * megabyte. A checkout holding one is kept, as an asset never goes in Git. */
export let LARGE = 1_000_000

/** Put a worktree its agent left on its shelf: its uncommitted files are
 * committed onto its branch, a detached HEAD gets a `shelf/` branch of its
 * own, and the checkout is removed while the branch stays. Every commit stays
 * on a branch, so `restore` cuts it again where it stood once `onBranch` (run
 * with the work committed and the checkout still there) has recorded it.
 * Returns what kept it, or nothing: `dirty` for an untracked file of
 * {@link LARGE} or more, `busy` for a lock or unfinished Git operation. A step
 * Git refuses throws Git's own words. It is removed under the lock creation
 * takes at its path, as `reclaim` removes one. */
export let shelve = async (
  path: string,
  onBranch: () => Promise<unknown> = async () => {},
  free: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<Held | undefined> => {
  if (await lost(path)) return 'unlanded'
  let common = await commonOf(path)
  return locked(common, await canonical(path), () => put(path, onBranch, free))
}

// Shelve, under the lock creation takes at `path`.
let put = async (
  path: string,
  onBranch: () => Promise<unknown>,
  free: () => Promise<boolean>,
): Promise<Held | undefined> => {
  if (await busy(path)) return 'busy'
  let at = await standing(path)
  if (!at) return 'unlanded'
  if (at.dirty) {
    let untracked = (await quiet(path, [
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
    ]) ?? '').split('\0').filter(Boolean)
    for (let file of untracked) {
      let size = await io.lstat(`${path}/${file}`).then((s) => s.size, () => 0)
      if (size >= LARGE) return 'dirty'
    }
  }
  if (!await free()) return 'taken'
  if (await busy(path)) return 'busy'
  if (at.dirty) {
    await git(path, ['add', '-A'])
    await git(path, [
      '-c',
      'core.hooksPath=/dev/null',
      'commit',
      '--no-verify',
      '--quiet',
      '-m',
      `Shelved: what was left uncommitted in ${path}`,
    ])
  }
  if (!at.branch) {
    let name = 'shelf/' + path.replace(/\/+$/, '').split('/').at(-1)
    await git(path, ['switch', '--quiet', '-c', name])
  }
  await onBranch()
  await keepIgnored(path)
  await git(path, ['worktree', 'remove', path])
  return undefined
}

/** The path this worktree is checked out at, creating it again if it was
 * removed — same path, same branch, at the commit its row recorded — so work
 * taken back by `reclaim` comes back where it stood. Nothing new has to be
 * recorded for that: `workspace{root}` and `worktree{head, branch}` already holds it, as long
 * as `discover` brought it up to date before the files went. */
export let restore = async (g: Graph, tree: Bundle): Promise<string> => {
  let w = tree.worktree as Comp | undefined
  let place = tree.workspace as Comp | undefined
  if (!w || typeof place?.root != 'string') {
    throw new Error('worktree has no workspace root')
  }
  let local = (await localFilesystem(g)).workspace as Comp
  if (place.machine != local.machine || place.sandbox) {
    throw new Error('Worktree is not on the explicitly local filesystem')
  }
  let path = place.root
  let repo = (await row(g, String(w.repository)))?.repository as
    | Comp
    | undefined
  if (repo?.workspace != (await localFilesystem(g)).entity.eid) {
    throw new Error('Repository is not on the local filesystem')
  }
  let common = repo.common
  if (typeof common != 'string') {
    if (await io.stat(path).then(() => true, () => false)) return path
    throw new Error('nothing recorded to cut ' + path + ' again from')
  }
  return locked(common, path, () => replace(g, path, w, true))
}

// Called with the checkout path locked by create or restore. A peer may have
// restored it while this request waited; a checkout standing at the path is
// never replaced. A directory there without its `.git` is what a removal
// killed partway leaves: it goes to trash and the checkout grows again.
let replace = async (
  g: Graph,
  path: string,
  w: Comp,
  spare?: boolean,
): Promise<string> => {
  let there = await exists(path)
  if (there && await exists(path + '/.git')) return path
  let common = ((await row(g, String(w.repository)))?.repository as Comp)
    ?.common
  if (there && typeof common == 'string') await gone(common, path)
  let head = w.head
  if (typeof head != 'string' || typeof common != 'string') {
    throw new Error('nothing recorded to cut ' + path + ' again from')
  }
  let name = w.branch
    ? String(
      ((await row(g, String(w.branch)))?.ref as Comp | undefined)?.name ?? '',
    )
    : ''
  let branch = name.replace(/^refs\/heads\//, '')
  // Removing a worktree deletes its branch too, but a branch somebody else
  // kept is where that work actually is, not a stale copy of it.
  let standing = !!branch &&
    await quiet(common, ['rev-parse', '--verify', '--quiet', name]) != null
  await add(
    common,
    path,
    branch ? standing ? [] : ['-b', branch] : ['--detach'],
    standing ? branch : head,
    spare,
  )
  await discover(g, path)
  return path
}

// Trash what a killed `git worktree remove` left of the checkout at `path`:
// the directory, which Git empties before its registration, and the
// registration, which still claims the path and its branch.
let gone = async (common: string, path: string) => {
  let admin = common + '/worktrees'
  let names = await Array.fromAsync(io.readDir(admin)).catch((error) => {
    if (io.isNotFound(error)) return []
    throw error
  })
  for (let { name } of names) {
    let at = await io.readTextFile(`${admin}/${name}/gitdir`).catch(() => '')
    if (at.trim() == path + '/.git') await trash(`${admin}/${name}`)
  }
  await trash(path)
}
