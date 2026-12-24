import * as fs from '@yaks/file/io'
import { isAbsolute, posix, relative, resolve, sep } from 'node:path'
import { format, type Ran, type Run } from '@yaks/git/land'
import type { Need } from './landing.ts'
import {
  type Carried,
  type File,
  fileOf,
  type Saved,
  shaOf,
  type Target,
} from './push.ts'
import { CallError } from '@yaks/tools/errors'
import { decodeBase64 } from './make.ts'
import { output } from './subprocess.ts'

let text = new TextDecoder()

/** Save the changes a push merged from the platform. */
export let writeCarried = async (dir: string, files: Carried[]) => {
  for (let file of files) {
    let at = `${dir}/${file.path}`
    await fs.mkdir(posix.dirname(at), { recursive: true })
    if ('content' in file) await fs.writeTextFile(at, file.content)
    else await fs.writeFile(at, decodeBase64(file.base64))
  }
}

/** Stage the source paths that were written and commit only a changed tree. */
export let commitCarried = async (
  tree: string,
  need: Need,
  paths: string[],
  message: string,
) => {
  await need(tree, ['--literal-pathspecs', 'add', '--', ...paths])
  if (await need(tree, ['diff', '--cached', '--name-only', '-z'])) {
    await need(tree, ['commit', '-q', '--no-verify', '-m', message])
  }
}

/** The commit for a platform change, naming the writer that brought it to Git. */
export let carrying = (to: Target, files: Carried[], writer: string): string =>
  `${to.space ? `${to.space}/` : ''}${to.app}: carry ${
    files.map((f) => f.path).join(', ')
  } into git\n\nMerged platform changes into the app's Git source.\n\n` +
  [
    `Writer: ${writer}`,
    ...files.flatMap(({ path, from }) =>
      from ? [`Platform-File: ${from} ${JSON.stringify(path)}`] : []
    ),
  ].join('\n')

/** Full messages for commits touching the app's source, oldest first. On
 * startup, use the latest matching commit as no previous tip is known. */
export let releaseMessage = async (
  run: (args: string[]) => Promise<string>,
  sha: string,
  paths: string[],
  previous?: string,
): Promise<string | undefined> => {
  let log = (range: string, options: string[]) =>
    run([
      '--literal-pathspecs',
      'log',
      '--format=%B%x00',
      ...options,
      range,
      '--',
      ...paths,
    ])
  let messages = previous ? await log(`${previous}..${sha}`, ['--reverse']) : ''
  messages ||= await log(sha, ['-1'])
  return messages.split('\0').map((message) => message.trim()).filter(Boolean)
    .join('\n\n') || undefined
}

/** Git's earlier texts, the hash of each earlier version that is not UTF-8,
 * and the platform hashes already merged into them. A retry can find its
 * commit even if Git formatted or combined the text. */
export let fileHistory = async function* (
  run: (args: string[]) => Promise<Ran>,
  read: Blobs,
  path: string,
  file: string,
  at?: string,
) {
  let log = await run([
    '--literal-pathspecs',
    'log',
    '--format=%H%x00%(trailers:key=Platform-File,valueonly,separator=%x00)%x01',
    ...at ? [at] : [],
    '--',
    file,
  ])
  if (!log.ok) {
    if (!at) return
    throw new Error(`git log for ${file}: ${log.err.trim()}`)
  }
  for (let entry of log.out.split('\x01')) {
    let [commit, ...sources] = entry.trim().split('\0')
    if (!commit) continue
    for (let source of sources) {
      let [, sha, name] = /^([a-f0-9]{64}) (.+)$/.exec(source) ?? []
      if (name == JSON.stringify(path)) yield { sha }
    }
    let [bytes] = await read([`${commit}:${file}`])
    if (!bytes) continue
    let f = fileOf(path, bytes)
    yield 'content' in f ? f.content : { sha: await shaOf(f) }
  }
}

/** The Git source of each eligible file, following file links and Git ignores. */
export let workingSource = async (dir: string, run: Run) => {
  let repo = await run(['rev-parse', '--show-toplevel'], dir)
  if (!repo.ok) return
  let root = repo.out.trim()
  return {
    root,
    path: async (path: string) => {
      let file = resolve(dir, path)
      let target = await fs.realPath(file).catch((error) => {
        if (fs.isNotFound(error)) return file
        throw error
      })
      let source = relative(root, target)
      if (
        isAbsolute(source) || source == '..' || source.startsWith(`..${sep}`)
      ) {
        throw new Error(`${path} links outside the Git checkout`)
      }
      // check-ignore consults the index, so a tracked file still has a Git
      // source even when an ignore rule would hide a new file at that path.
      let ignored = await run(['check-ignore', '-q', '--', `./${source}`], root)
      if (ignored.ok) return
      if (ignored.code != 1) {
        throw new Error(`git check-ignore for ${source}: ${ignored.err.trim()}`)
      }
      return source
    },
  }
}

/** Refuse a manual push if origin/main advanced in its source paths and the
 * checkout has not incorporated those changes. Local and uncommitted changes
 * can still be pushed when the checkout includes main's source. */
export let checkMain =
  (run: Run, root: string, paths: string[]) => async () => {
    let origin = await run(['remote', 'get-url', 'origin'], root)
    if (!origin.ok) return // A local Git repository has no remote main.
    let need = async (args: string[]) => {
      let r = await run(args, root)
      if (!r.ok) {
        throw new CallError(
          'git',
          `Could not check origin/main: ${r.err.trim()}`,
        )
      }
      return r.out.trim()
    }
    let head = await need(['ls-remote', 'origin', 'refs/heads/main'])
    if (!head) return
    let sha = head.split(/\s+/)[0]
    if (!(await run(['cat-file', '-e', `${sha}^{commit}`], root)).ok) {
      await need([
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-write-fetch-head',
        '--filter=blob:none',
        'origin',
        sha,
      ])
    }
    let base = await need(['merge-base', 'HEAD', sha])
    if (base == sha) return
    let diff = (from: string) =>
      need([
        '--literal-pathspecs',
        'diff',
        '--name-only',
        from,
        sha,
        '--',
        ...paths,
      ])
    if (await diff(base) && await diff('HEAD')) {
      throw new CallError(
        'stale',
        `${
          paths[0]
        } is behind origin/main. Update the checkout before pushing, or use app_rollback to restore a kept release.`,
      )
    }
  }

/** A manual push commits any local work on the carried paths before replacing
 * it. Path-limited commits leave the rest of the caller's index alone. */
export let saveCarried = async (
  dir: string,
  to: Target,
  files: Carried[],
  run: Run,
  writer: string,
  source: Awaited<ReturnType<typeof workingSource>>,
  formatter: Run = format,
): Promise<Saved[]> => {
  let sources = await Promise.all(files.map(({ path }) => source?.path(path)))
  let gitFiles = files.flatMap((file, i) => {
    let path = sources[i]
    return path == null ? [] : [{ file, path }]
  })
  let formatted = new Map<string, string>()
  if (source && gitFiles.length) {
    formatted = await saveInGit(
      dir,
      source.root,
      to,
      gitFiles,
      run,
      writer,
      formatter,
    )
  }
  let disk = files.filter((_, i) => sources[i] == null)
  await writeCarried(dir, disk)
  return files.map((file, i) => {
    let content = formatted.get(file.path)
    return content == null
      ? { ...file, inGit: sources[i] != null }
      : { ...file, content, inGit: true }
  })
}

let saveInGit = async (
  dir: string,
  root: string,
  to: Target,
  files: { file: Carried; path: string }[],
  run: Run,
  writer: string,
  formatter: Run,
): Promise<Map<string, string>> => {
  let paths = files.map(({ path }) => path)
  let git = async (...args: string[]) => {
    let r = await run(['--literal-pathspecs', ...args], root)
    if (!r.ok) {
      throw new Error(
        `${writer}: git ${args[0]} failed in ${dir} for ${
          paths.join(', ')
        }: ${r.err.trim()}`,
      )
    }
    return r.out
  }

  let head = await run(['rev-parse', '--verify', 'HEAD'], root)
  let tracked = head.ok
    ? await git(
      'diff',
      '--name-only',
      '-z',
      'HEAD',
      '--',
      ...paths,
    )
    : await git('ls-files', '--cached', '-z', '--', ...paths)
  let untracked = await git(
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    ...paths,
  )
  let local = (tracked + untracked).split('\0').filter(Boolean)
  let commit = (message: string, selected: string[], ...flags: string[]) =>
    git(
      'commit',
      '--only',
      '--no-verify',
      ...flags,
      '-m',
      message,
      '--',
      ...selected,
    )
  if (local.length) {
    if (untracked) {
      await git(
        'add',
        '--intent-to-add',
        '--',
        ...untracked.split('\0').filter(Boolean),
      )
    }
    let app = to.space ? `${to.space}/${to.app}` : to.app
    await commit(
      `${app}: save local edits before carrying platform changes\n\nWriter: ${writer}`,
      local,
    )
  }
  await writeCarried(
    root,
    files.map(({ file, path }) => ({ ...file, path })),
  )
  // Formatted as a landing formats, so main's format check passes on what is
  // carried, and the platform is sent the same text git holds. A formatter
  // error leaves the file as the platform had it: formatting is an edit.
  let texts = files.filter(({ file }) => 'content' in file)
  let formatted = new Map<string, string>()
  if (texts.length) {
    let ran = await formatter(texts.map(({ path }) => `./${path}`), root)
    if (!ran.ok) {
      console.warn(`${writer}: format ${paths.join(', ')}: ${ran.err.trim()}`)
    }
    for (let { file, path } of texts) {
      let content = await fs.readTextFile(`${root}/${path}`)
      if ('content' in file && content != file.content) {
        formatted.set(file.path, content)
      }
    }
  }
  await git('add', '--intent-to-add', '--', ...paths)
  await commit(
    carrying(to, files.map(({ file }) => file), writer),
    paths,
    '--allow-empty',
  )
  return formatted
}

/** Git's NUL-delimited batch replies. Blob lengths frame the raw bytes, so
 * both names and blobs may contain newlines and blobs may contain NULs. */
export let objects = (bytes: Uint8Array, count: number) => {
  let at = 0
  let out: (Uint8Array | undefined)[] = []
  for (let i = 0; i < count; i++) {
    let end = bytes.indexOf(0, at)
    if (end < 0) throw new Error('git cat-file returned an incomplete header')
    let header = text.decode(bytes.subarray(at, end))
    at = end + 1
    if (header.endsWith(' missing')) {
      out.push(undefined)
      continue
    }
    let [, type, size] = /^\w+ (\w+) (\d+)$/.exec(header) ?? []
    let next = at + Number(size)
    if (bytes[next] !== 0) {
      throw new Error('git cat-file returned an incomplete object')
    }
    out.push(type == 'blob' ? bytes.subarray(at, next) : undefined)
    at = next + 1
  }
  if (at != bytes.length) throw new Error('git cat-file returned extra data')
  return out
}

type Blobs = (specs: string[]) => Promise<(Uint8Array | undefined)[]>

export let blobs =
  (cwd: string, stopping: AbortSignal): Blobs => async (specs) => {
    if (!specs.length) return []
    let input = new TextEncoder().encode(specs.join('\0') + '\0')
    let ran = await output(
      'git',
      {
        cwd,
        args: ['cat-file', '--batch', '-Z'],
        stdout: 'piped',
        stderr: 'piped',
      },
      stopping,
      input,
    )
    if (!ran.success) {
      throw new Error(
        `git cat-file exited ${ran.code}: ${text.decode(ran.stderr)}`,
      )
    }
    return objects(ran.stdout, specs.length)
  }

/** Files as the commit holds them, with dotfiles omitted and in-tree file
 * links read at that commit. Each app needs one Git batch for its files and
 * at most one more for link targets. */
export let filesAt = async (
  run: (args: string[]) => Promise<string>,
  read: Blobs,
  sha: string,
  dir: string,
) => {
  let listed = await run([
    'ls-tree',
    '-r',
    '-z',
    '--full-tree',
    sha,
    '--',
    `${dir}/`,
  ])
  let entries = listed.split('\0').flatMap((entry) => {
    let [, mode, oid, path] = /^(\d+) blob (\w+)\t(.+)$/s.exec(entry) ?? []
    if (!path) return []
    let rel = path.slice(dir.length + 1)
    return rel.split('/').some((name) => name.startsWith('.'))
      ? []
      : [{ oid, path, rel, link: mode == '120000' }]
  })
  let bytes = await read(entries.map(({ oid }) => oid))
  let own = entries.map(({ oid }, i) => {
    if (!bytes[i]) throw new Error(`git cat-file did not return blob ${oid}`)
    return bytes[i]!
  })
  let links = new Map(entries.flatMap(({ path, rel, link }, i) => {
    if (!link) return []
    let target = text.decode(own[i])
    let source = posix.join(posix.dirname(path), target)
    return [[rel, posix.isAbsolute(target) ? target : source] as const]
  }))
  let targets = links.size
    ? await read([...links.values()].map((path) => `${sha}:${path}`))
    : []
  let next = 0
  let sources = new Map<string, string>()
  let files: File[] = entries.flatMap(({ rel, link }, i) => {
    let bytes = link ? targets[next++] : own[i]
    if (link && bytes) sources.set(rel, links.get(rel)!)
    return bytes ? [fileOf(rel, bytes)] : []
  }).sort((a, b) => a.path < b.path ? -1 : 1)
  return {
    files,
    source: (path: string) => {
      if (links.has(path) && !sources.has(path)) {
        throw new Error(`${dir}/${path} has no file target in Git`)
      }
      return sources.get(path) ?? `${dir}/${path}`
    },
  }
}
