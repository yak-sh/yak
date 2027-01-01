// Skills import from the primary checkout. Graph exports are proposals in a
// dedicated linked worktree: no mirror write is allowed to touch main.

import * as fs from '@yaks/file/io'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { edgeEid } from '@yaks/edge'
import { fileOf } from '@yaks/file'
import { Refused, Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { land, LandError, type Run, run } from '@yaks/git/land'
import {
  localFilesystem,
  primary as primaryRoots,
  repositoryEid,
} from '@yaks/git/host'
import {
  type Agreed,
  type Binding,
  blobOf,
  plan,
  type Report,
} from '@yaks/mirror'
import { parseSkill, renderSkill } from './skill-text.ts'
import { agreement, exact, prepareTree } from './skill-mirror-io.ts'
import { renderFiles, skillScope } from './skills.ts'

export type SkillSync = Report & { landed?: string; worktree?: string }
/** An aborted `signal` ends a sync still waiting for its turn or for the
 * repository's lock, which then reports nothing. One under way finishes. */
export type SkillSyncOpts = {
  worktree?: string
  run?: Run
  signal?: AbortSignal
}

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (b: Bundle | undefined, name: string, prop: string): string =>
  String(comp(b, name)[prop] ?? '')
let skillPath = (title: string) => `.claude/skills/${title}/SKILL.md`
let covered = (path: string) =>
  /^\.claude\/skills\/[a-z0-9][a-z0-9_-]*\/.+/i.test(path) &&
  !/[\\:]/.test(path) &&
  ![...path].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) == 127) &&
  path.split('/').every((p) => p && p != '.' && p != '..')
let primary = (path: string) =>
  path.split('/').length == 4 && path.endsWith('/SKILL.md')
let titleOf = (path: string) => path.split('/')[2]
let owned: Record<string, string[]> = {
  skill: ['invoke', 'arguments', 'paths', 'fork', 'options'],
  doc: ['title', 'body'],
  content: ['body'],
  file: ['path', 'root'],
  edge: ['from', 'to'],
  references: [],
}

// State every property we own, including absent values: a concurrent editor
// may add a field as well as replace one. The entire import is one apply.
let guarded = (before: Bundle | undefined, change: Bundle): Bundle => {
  let was: Record<string, Record<string, string | null>> = {}
  for (let name of Object.keys(change)) {
    if (!owned[name]) continue
    was[name] = Object.fromEntries(
      owned[name].map((p) => [p, token(comp(before, name)[p])]),
    )
  }
  return { ...change, $was: was }
}

/** Current local primary checkouts, including repositories using master. */
export let skillRoots = primaryRoots

// An export lands the bytes the graph renders, which agreement records.
// Formatting them would leave every exported file disagreeing with its source.
let format: Run = () => Promise.resolve({ ok: true, code: 0, out: '', err: '' })

/** Mirror tracked skill text, keeping agreement outside the graph. Expected
 * conflicts and Git refusals are reports. A failed landing never acknowledges
 * unlanded graph writes: the next pass keeps its commit on a branch and
 * proposes them again from the current head. */
let syncRepository = async (
  g: Graph,
  root: string,
  memory: string,
  opts: SkillSyncOpts = {},
): Promise<SkillSync> => {
  let out: SkillSync = {
    read: [],
    wrote: [],
    removed: [],
    conflicts: [],
    failed: [],
  }
  if (opts.signal?.aborted) return out
  let command = opts.run ?? run
  let git = async (at: string, args: string[]) => {
    let r = await command(args, at)
    if (!r.ok) {
      throw new Error(r.err || r.out || `git ${args.join(' ')} failed`)
    }
    return r.out
  }
  let fail = (e: unknown) => out.failed.push(String(e))
  let lock: fs.FsFile | undefined
  try {
    root = await fs.realPath(root)
    // Ask only about this checkout. Listing every linked worktree makes each
    // ordinary poll pay for unrelated agent checkouts in the repository.
    let check = await command([
      'rev-parse',
      '--is-bare-repository',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-common-dir',
      '--absolute-git-dir',
      '--symbolic-full-name',
      '--verify',
      '--quiet',
      'HEAD',
    ], root)
    let [bare, top, shared, own, branch] = check.out.trimEnd().split('\n')
    if (bare == 'true') {
      fail('skills: root must be a primary checkout on a branch')
      return out
    }
    if (!check.ok && check.code != 1) {
      throw new Error(
        check.err || check.out || 'skills: cannot inspect checkout',
      )
    }
    let common = await fs.realPath(shared)
    let gitdir = await fs.realPath(own)
    // An unborn branch has no HEAD object yet; symbolic-ref still names it.
    if (!check.ok) branch = (await git(root, ['symbolic-ref', 'HEAD'])).trim()
    if (top != root || gitdir != common || !branch?.startsWith('refs/heads/')) {
      fail('skills: root must be a primary checkout on a branch')
      return out
    }
    // Keep the inode: unlinking it races with waiters. The kernel releases
    // this advisory lock even when a CLI/effects process crashes.
    lock = await fs.open(`${common}/skill-mirror.lock`, {
      create: true,
      write: true,
    })
    try {
      await lock.lock(true, opts.signal)
    } catch (e) {
      if (opts.signal?.aborted) return out
      throw e
    }
    let repository = repositoryEid(
      common,
      (await localFilesystem(g)).entity.eid,
    )
    let { skills, places, edges, files } = await skillScope(g, repository, true)
    let locations = new Map<string, Bundle>()
    for (let skill of skills) {
      let location = places.get(skill.entity.eid)
      if (location) locations.set(str(location, 'file', 'path'), skill)
    }
    for (let [old, skill] of locations) {
      let next = skillPath(str(skill, 'doc', 'title'))
      if (next != old && locations.has(next)) {
        throw new Refused(`skills: rename destination is occupied ${next}`)
      }
    }
    let before = new Map([...files, ...skills, ...edges].map((b) => [
      b.entity.eid,
      b,
    ]))
    // A locator is known by its ends. The row holding them may predate the id
    // @yaks/edge derives, and an old id can be a name for it (@yaks/alias), so
    // a guard read from a computed id would refuse that row on every pass.
    let located = (skill: string, file: string): Bundle => {
      let held = edges.find((b) =>
        str(b, 'edge', 'from') == skill && str(b, 'edge', 'to') == file
      )
      return guarded(held, {
        entity: { eid: held?.entity.eid ?? edgeEid(skill, 'references', file) },
        edge: { from: skill, to: file },
        references: {},
      })
    }
    let values = renderFiles(skills, places, files)
    for (let path of values.keys()) {
      if (!covered(path)) throw new Refused(`skills: unsafe path ${path}`)
    }
    let tracked = (await git(root, [
      'ls-files',
      '--stage',
      '-z',
      '--',
      '.claude/skills',
    ])).split('\0').filter(Boolean)
    let raw = new Map<string, string>()
    let blobs = new Map<string, string>()
    for (let entry of tracked) {
      let [metadata, path] = entry.split('\t')
      if (!covered(path)) {
        throw new Refused(`skills: unsafe tracked path ${path}`)
      }
      if (!/^100(644|755) [a-f0-9]+ 0$/.test(metadata)) {
        throw new Refused(
          `skills: non-regular or unmerged tracked file ${path}`,
        )
      }
      let full = `${root}/${path}`
      try {
        // Check every ancestor too; a directory symlink must not escape root.
        let at = root
        for (let part of path.split('/')) {
          at += `/${part}`
          if ((await fs.lstat(at)).isSymlink) {
            throw new Refused(`skills: symlink ${at}`)
          }
        }
        let bytes = await fs.readFile(full)
        if (bytes.includes(0)) throw new Refused(`skills: binary file ${path}`)
        let text: string
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        } catch (e) {
          if (!(e instanceof TypeError)) throw e
          throw new Refused(`skills: invalid UTF-8 ${path}`)
        }
        raw.set(path, text)
        blobs.set(full, await blobOf(text))
      } catch (e) {
        if (!fs.isNotFound(e)) throw e
      }
    }
    // Parsing all tracked documents before mutation avoids half an import.
    for (let [path, text] of raw) {
      if (primary(path)) parseSkill(text, titleOf(path))
      else if (
        !raw.has(skillPath(titleOf(path))) &&
        !skills.some((b) => str(b, 'doc', 'title') == titleOf(path))
      ) {
        throw new Refused(`skills: support file has no skill ${path}`)
      }
    }
    let memoryStore = agreement(memory)
    let agreed = await memoryStore.agreed()
    // A memo belongs to one root. Never let a stale key become a write target.
    for (let path of agreed.keys()) {
      if (
        !path.startsWith(`${root}/`) || !covered(path.slice(root.length + 1))
      ) {
        throw new Refused(`skills: unsafe agreement path ${path}`)
      }
    }
    let absolute = new Map([...values].map(([p, t]) => [`${root}/${p}`, t]))
    let binding: Binding = {
      name: 'skills',
      files: () => Promise.resolve(blobs),
      values: () => Promise.resolve(absolute),
      agreed: () => Promise.resolve(agreed),
      read: () => Promise.resolve(),
    }
    let decisions = await plan(binding)
    out.conflicts = decisions.filter((d) => d.act == 'conflict').map((d) =>
      d.path
    )
    // A pending title rename is one proposal in BOTH directions. No read or
    // same acknowledgement may change one half while another half conflicts.
    let groups = new Map<string, string[]>()
    let blocked = new Set<string>()
    for (let [old, skill] of locations) {
      let next = skillPath(str(skill, 'doc', 'title'))
      if (old == next) continue
      let dirs = [old.slice(0, -8), next.slice(0, -8)]
      let group = decisions.filter((d) =>
        dirs.some((dir) => d.path.startsWith(`${root}/${dir}`))
      )
      groups.set(skill.entity.eid, group.map((d) => d.path))
      if (group.some((d) => d.act == 'conflict')) {
        for (let d of group) blocked.add(d.path)
      }
    }
    let reads = decisions.filter((d) => d.act == 'read' && !blocked.has(d.path))
    let pending = new Map<string, Agreed | null>()
    let bundles: Bundle[] = []
    let removedSkills = new Set<string>()
    let renamed = new Set<string>()
    let readPaths = new Set(reads.map((d) => d.path.slice(root.length + 1)))
    for (let d of reads) {
      let path = d.path.slice(root.length + 1)
      let text = raw.get(path)
      let file = files.find((b) => str(b, 'file', 'path') == path)
      let skill = locations.get(path)
      if (text != undefined && primary(path)) {
        let parsed = parseSkill(text, titleOf(path))
        if (!skill) {
          // A file rename can preserve identity when its instructions identify
          // one deleted document unambiguously. Ambiguous matches must wait.
          let candidates = [...locations].filter(([old, b]) =>
            readPaths.has(old) && !raw.has(old) &&
            str(b, 'content', 'body') == parsed.content.body &&
            str(b, 'doc', 'body') == parsed.doc.body
          )
          if (candidates.length > 1) {
            throw new Refused(`skills: ambiguous rename ${path}`)
          }
          skill = candidates[0]?.[1]
          if (skill) renamed.add(skill.entity.eid)
        }
        let eid = skill?.entity.eid ?? crypto.randomUUID()
        bundles.push(guarded(skill, { entity: { eid }, ...parsed }))
        let fid = fileOf(repository, path)
        bundles.push(guarded(file, {
          entity: { eid: fid },
          file: { path, root: repository },
        }))
        bundles.push(located(eid, fid))
        pending.set(d.path, {
          blob: blobs.get(d.path)!,
          hash: await blobOf(renderSkill(parsed)),
        })
      } else if (text != undefined) {
        bundles.push(guarded(file, {
          entity: { eid: fileOf(repository, path) },
          file: { path, root: repository },
          content: { body: text },
        }))
        pending.set(d.path, {
          blob: blobs.get(d.path)!,
          hash: await blobOf(text),
        })
      } else {
        if (file) {
          bundles.push(guarded(file, {
            entity: { eid: file.entity.eid },
            file: null,
            content: null,
          }))
        }
        if (skill) removedSkills.add(skill.entity.eid)
        for (
          let edge of edges.filter((b) =>
            str(b, 'edge', 'to') == file?.entity.eid
          )
        ) {
          bundles.push(
            guarded(edge, {
              entity: { eid: edge.entity.eid },
              edge: null,
              references: null,
            }),
          )
        }
        pending.set(d.path, null)
      }
    }
    for (let eid of removedSkills) {
      if (!renamed.has(eid)) {
        bundles.push(guarded(before.get(eid), {
          entity: { eid },
          skill: null,
          doc: null,
          content: null,
        }))
      }
    }
    if (bundles.length) {
      try {
        await g.apply(bundles)
        out.read = reads.map((d) => d.path)
      } catch (e) {
        if (!(e instanceof Refused || e instanceof Stale)) throw e
        out.conflicts.push(e.message)
        return out
      }
    }
    // Imports remember raw bytes and canonical graph text separately. Mirror's
    // generic read callback cannot infer a renderer's normalization.
    for (
      let d of decisions.filter((d) => d.act == 'same' && !blocked.has(d.path))
    ) {
      if (d.sides.file != undefined) {
        pending.set(d.path, { blob: d.sides.file, hash: d.sides.value })
      } else pending.set(d.path, null)
    }
    if (pending.size) await memoryStore.remember!(pending)
    // Exports commit in a linked worktree and land by fast-forward, which
    // leaves unrelated edits in the primary checkout alone. Only a skill file
    // someone is changing there waits: committing or reverting it moves the
    // stamp, and the next pass writes it.
    let changing = new Set(
      (await git(root, [
        'status',
        '--porcelain=v1',
        '-z',
        '--no-renames',
        '--untracked-files=all',
        '--',
        '.claude/skills',
      ])).split('\0').filter(Boolean).map((l) => `${root}/${l.slice(3)}`),
    )
    let writes = decisions.filter((d) =>
      d.act == 'write' && !blocked.has(d.path) && !changing.has(d.path)
    )
    if (!writes.length) return out
    let head = (await git(root, ['rev-parse', 'HEAD'])).trim()
    let tree = opts.worktree ?? `${common}/skill-mirror`
    out.worktree = tree
    await prepareTree(root, common, head, tree, git, command)
    // Only planned writes enter the rebased binding. Imports always read main.
    let stagedFiles = new Map<string, string>()
    let stagedValues = new Map<string, string>()
    let stagedAgreed = new Map<string, Agreed>()
    for (let d of writes) {
      let p = `${tree}/${d.path.slice(root.length + 1)}`
      if (d.sides.file) stagedFiles.set(p, d.sides.file)
      if (d.text != undefined) stagedValues.set(p, d.text)
      if (d.sides.agreed) stagedAgreed.set(p, d.sides.agreed)
    }
    let learned = new Map<string, Agreed | null>()
    let result: Report = {
      read: [],
      wrote: [],
      removed: [],
      conflicts: [],
      failed: [],
    }
    let staged = await plan({
      name: 'skills',
      files: () => Promise.resolve(stagedFiles),
      values: () => Promise.resolve(stagedValues),
      agreed: () => Promise.resolve(stagedAgreed),
      read: () => Promise.resolve(),
    })
    for (let d of staged) {
      if (d.act != 'write') {
        if (d.act != 'same') result.conflicts.push(d.path)
        continue
      }
      // Graph-created paths can have a tracked symlink ancestor outside the
      // skill subtree. Never follow it out of the dedicated checkout.
      let target = tree
      for (let part of d.path.slice(tree.length + 1).split('/')) {
        target += `/${part}`
        try {
          if ((await fs.lstat(target)).isSymlink) {
            throw new Refused(`skills: symlink ${target}`)
          }
        } catch (e) {
          if (!fs.isNotFound(e)) throw e
          break
        }
      }
      if (d.text == undefined) {
        await fs.remove(d.path)
        learned.set(d.path, null)
        result.removed.push(d.path)
      } else {
        let folder = d.path.slice(0, d.path.lastIndexOf('/'))
        await fs.mkdir(folder, { recursive: true })
        let tmp = `${d.path}.${crypto.randomUUID()}.tmp`
        await fs.writeTextFile(tmp, d.text)
        await fs.rename(tmp, d.path)
        learned.set(d.path, { blob: d.sides.value!, hash: d.sides.value })
        result.wrote.push(d.path)
      }
    }
    if (result.conflicts.length) {
      out.conflicts.push(...result.conflicts)
      return out
    }
    await git(tree, ['add', '--all', '--', '.claude/skills'])
    await git(tree, ['commit', '-m', 'Mirror graph skills'])
    let outcome = await land({
      cwd: tree,
      run: command,
      format,
      write: () => {},
    })
    // These commits contain validated skill text only. A clean rebase that
    // returns combined two edits of one file: it needs no TS tests, but the
    // combined documents must be validated again.
    if ('diverged' in outcome && !outcome.conflict) {
      let paths = (await git(tree, ['ls-files', '-z', '--', '.claude/skills']))
        .split('\0').filter(Boolean)
      for (let path of paths.filter(primary)) {
        parseSkill(await fs.readTextFile(`${tree}/${path}`), titleOf(path))
      }
      outcome = await land({ cwd: tree, run: command, format, write: () => {} })
    }
    if (!('landed' in outcome)) {
      out.conflicts.push(
        'skills: main diverged; linked worktree remains unresolved',
      )
      return out
    }
    out.landed = outcome.landed
    // Landing may have rebased onto concurrent edits. Acknowledge only exact
    // landed bytes/absence, excluding an entire rename if any member differs.
    let invalid = new Set<string>()
    let verifying = new Set(
      [...learned.keys()].map((path) =>
        `${root}/${path.slice(tree.length + 1)}`
      ),
    )
    for (let [old, skill] of locations) {
      let next = skillPath(str(skill, 'doc', 'title'))
      if (
        result.removed.includes(`${tree}/${old}`) &&
        result.wrote.includes(`${tree}/${next}`)
      ) {
        for (let path of groups.get(skill.entity.eid) ?? []) {
          verifying.add(path)
        }
      }
    }
    for (let original of verifying) {
      if (!await exact(root, original, absolute.get(original))) {
        invalid.add(original)
        out.conflicts.push(
          `skills: landed export differs from proposal ${original}`,
        )
      }
    }
    for (let paths of groups.values()) {
      if (paths.some((path) => invalid.has(path))) {
        for (let path of paths) invalid.add(path)
      }
    }
    for (let path of invalid) {
      learned.delete(`${tree}/${path.slice(root.length + 1)}`)
    }
    // Rename locator rows only after exact exported bytes were verified.
    let moves: Bundle[] = []
    for (let [old, skill] of locations) {
      let next = skillPath(str(skill, 'doc', 'title'))
      if (
        old == next || groups.get(skill.entity.eid)?.some((p) =>
          invalid.has(p)
        ) ||
        !result.removed.includes(`${tree}/${old}`) ||
        !result.wrote.includes(`${tree}/${next}`)
      ) continue
      moves.push(
        guarded(skill, {
          entity: { eid: skill.entity.eid },
          doc: {},
          content: {},
          skill: {},
        }),
      )
      for (
        let file of files.filter((b) =>
          str(b, 'file', 'path').startsWith(old.slice(0, -8))
        )
      ) {
        let path = str(file, 'file', 'path')
        let destination = next.slice(0, -8) + path.slice(old.length - 8)
        let fid = fileOf(repository, destination)
        let body = comp(file, 'content').body
        moves.push(
          guarded(file, {
            entity: { eid: file.entity.eid },
            file: null,
            content: null,
          }),
        )
        moves.push(guarded(before.get(fid), {
          entity: { eid: fid },
          file: { path: destination, root: repository },
          ...(body == undefined ? {} : { content: { body } }),
        }))
        if (path == old) {
          for (
            let edge of edges.filter((b) =>
              str(b, 'edge', 'from') == skill.entity.eid &&
              str(b, 'edge', 'to') == file.entity.eid
            )
          ) {
            moves.push(
              guarded(edge, {
                entity: { eid: edge.entity.eid },
                edge: null,
                references: null,
              }),
            )
          }
          moves.push(located(skill.entity.eid, fid))
        }
      }
    }
    if (moves.length) await g.apply(moves)
    let landed = new Map([...learned].map(([p, a]) => [
      `${root}/${p.slice(tree.length + 1)}`,
      a,
    ]))
    await memoryStore.remember!(landed)
    out.wrote = result.wrote.map((p) => `${root}/${p.slice(tree.length + 1)}`)
    out.removed = result.removed.map((p) =>
      `${root}/${p.slice(tree.length + 1)}`
    )
  } catch (e) {
    if (e instanceof LandError) out.conflicts.push(e.message)
    else if (e instanceof Stale) out.conflicts.push(e.message)
    else if (e instanceof Refused) fail(e)
    else throw e
  } finally {
    lock?.close()
  }
  return out
}

// Advisory locks are process-scoped on some platforms. Serialize callers in
// this process too; the persistent common-dir lock coordinates other processes.
// Callers are served in the order they called: roots resolve one after
// another, and each caller joins its root's queue as its lookup ends, so a
// later lookup cannot finish first and take the head.
let pending = new Map<string, Promise<unknown>>()
let resolving: Promise<unknown> = Promise.resolve()
let failed = (root: string, error: unknown) => {
  if (!(error instanceof Error)) {
    return new Error(`skills at ${root}: ${String(error)}`, { cause: error })
  }
  error.message = `skills at ${root}: ${error.message}`
  return error
}
export let syncSkills = async (
  g: Graph,
  root: string,
  memory: string,
  opts: SkillSyncOpts = {},
): Promise<SkillSync> => {
  let joined = resolving.then(async () => {
    let real: string
    try {
      real = await fs.realPath(root)
    } catch (error) {
      throw failed(root, error)
    }
    let before = pending.get(real) ?? Promise.resolve()
    let next = before.catch(() => {}).then(() =>
      syncRepository(g, real, memory, opts)
    ).catch((error) => {
      throw failed(real, error)
    })
    pending.set(real, next)
    return { real, next }
  })
  resolving = joined.catch(() => {})
  let { real, next } = await joined
  try {
    return await next
  } finally {
    if (pending.get(real) === next) pending.delete(real)
  }
}
