// Bound disposable local storage before the nightly snapshot needs disk.
import * as fs from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { dirOf } from '@yaks/process'

let GiB = 1024 ** 3
let DAY = 86400_000
type Entry = { path: string; bytes: number; at: number }

let missing = (e: unknown) => (e as NodeJS.ErrnoException).code == 'ENOENT'
let info = (path: string) =>
  fs.lstat(path).catch((e) => {
    if (!missing(e)) throw e
    return undefined
  })

/** The NUL-terminated records in a stream of text, each as it completes. */
export let records = async function* (
  chunks: AsyncIterable<string>,
): AsyncGenerator<string> {
  let rest = ''
  for await (let chunk of chunks) {
    let parts = (rest + chunk).split('\0')
    rest = parts.pop()!
    yield* parts
  }
  if (rest) yield rest
}

// Measure allocated blocks, with one low-priority walk for all the roots.
// NUL records keep arbitrary path names intact. They are read as they arrive:
// du writes one small record at a time, and Deno's `output()` held 500 MB for
// 10 MB of them, which filled the backup's memory cap and stalled du (T-9554).
let usage = async (roots: string[]): Promise<Entry[]> => {
  let found: string[] = []
  for (let root of roots) {
    if ((await info(root))?.isDirectory()) found.push(root)
  }
  if (!found.length) return []
  let child = new Deno.Command('nice', {
    args: [
      '-n',
      '19',
      'du',
      '-a',
      '-0',
      '-B1',
      '-d1',
      '--time',
      '--time-style=+%s',
      '--',
      ...found,
    ],
    env: { LC_ALL: 'C' },
    stdout: 'piped',
    stderr: 'piped',
  }).spawn()
  let errors = new Response(child.stderr).text()
  let entries: Entry[] = []
  let text = child.stdout.pipeThrough(new TextDecoderStream())
  for await (let record of records(text)) {
    let [bytes, at] = record.split('\t', 2)
    let path = record.slice(bytes.length + at.length + 2)
    if (!found.includes(dirname(path))) continue
    entries.push({ path, bytes: Number(bytes), at: Number(at) * 1000 })
  }
  let [{ success }, stderr] = await Promise.all([child.status, errors])
  // A cache writer can remove a file while du is walking. This pass's counts
  // are incomplete in that case and the next pass takes a fresh measurement.
  if (
    !success &&
    !stderr.split('\n').filter(Boolean).every((line) =>
      line.endsWith(': No such file or directory')
    )
  ) throw new Error(`Measuring disposable storage failed: ${stderr.trim()}`)
  return entries
}

/** Oldest eligible entries that need to go to bring the measured pool to its
 * budget. Recent entries and items in use can leave it above budget. */
export let excess = (
  entries: Entry[],
  budget: number,
  before: number,
): Entry[] => {
  let bytes = entries.reduce((sum, e) => sum + e.bytes, 0)
  let remove: Entry[] = []
  for (let e of entries.toSorted((a, b) => a.at - b.at)) {
    if (bytes <= budget) break
    if (e.at >= before) continue
    bytes -= e.bytes
    remove.push(e)
  }
  return remove
}

let trashEntries = async (root: string): Promise<Entry[]> => {
  let entries: Entry[] = []
  for (let entry of await usage([root])) {
    let stamp = await info(join(entry.path, 'source.json'))
    if (!stamp?.isFile() || !await info(join(entry.path, 'data'))) continue
    entries.push({ ...entry, at: Math.max(entry.at, stamp.mtimeMs) })
  }
  return entries
}

let purge = async (entries: Entry[]) => {
  for (let entry of entries) {
    let current = await info(entry.path)
    if (!current || current.mtimeMs >= entry.at + 1000) continue
    await fs.rm(entry.path, { recursive: true, force: true })
    console.log(`storage upkeep: removed ${entry.path} (${entry.bytes} bytes)`)
  }
}

/** Remove generated Deno code for managed worktrees that no longer exist.
 * Deno keys these files by source path and Git only removes the source tree.
 * A recent cache directory may still belong to a checkout being created. */
export let pruneWorktreeCode = async (
  worktrees: string,
  deno: string,
  before: number,
): Promise<string[]> => {
  if (!(await info(worktrees))?.isDirectory()) return []
  let generated = join(deno, 'gen/file', worktrees)
  if (!(await info(generated))?.isDirectory()) return []
  let removed: string[] = []
  for await (let entry of await fs.opendir(generated)) {
    if (!entry.isDirectory()) continue
    let path = join(generated, entry.name)
    let stamp = await info(path)
    if (!stamp?.isDirectory() || stamp.mtimeMs >= before) continue
    if (await info(join(worktrees, entry.name))) continue
    await fs.rm(path, { recursive: true, force: true })
    removed.push(path)
  }
  return removed
}

if (import.meta.main && Deno.build.os == 'linux') {
  let home = homedir()
  let cache = Deno.env.get('XDG_CACHE_HOME') || join(home, '.cache')
  let deno = Deno.env.get('DENO_DIR') || join(cache, 'deno')
  let before = Date.now() - DAY
  for (
    let path of await pruneWorktreeCode(
      join(home, '.yak/worktrees'),
      deno,
      before,
    )
  ) {
    console.log(`storage upkeep: removed generated code for ${path}`)
  }
  await purge(excess(
    await trashEntries(join(home, '.yak/trash/files')),
    8 * GiB,
    before,
  ))
  await purge(
    excess(await trashEntries(join(dirOf(), '.trash')), 2 * GiB, before),
  )
  // These records reached durable tracker intake before acknowledgement.
  await purge(excess(
    await trashEntries(join(home, '.yak/tracker-spool/.trash')),
    GiB,
    before,
  ))
  // Claude Code keeps a log directory for each working directory, and every
  // model step runs in a new one.
  await purge(excess(
    await usage([join(cache, 'claude-cli-nodejs')]),
    GiB / 4,
    before,
  ))
  // These directories contain downloaded packages or generated artifacts.
  // Deno's open SQLite indexes and yak's runtime pin stay outside this walk.
  // So do its npm and remote caches: sandboxes install and import from them
  // offline, and a registry's directory keeps an old mtime while its packages
  // are in use, so the whole npm cache once went in a night (T-9575).
  let disposable = [
    ...['gen', 'dl'].map((p) => join(deno, p)),
    ...['Homebrew', 'pip', 'pnpm', 'yarn', 'uv', 'node-gyp'].map((p) =>
      join(cache, p)
    ),
  ]
  await purge(excess(await usage(disposable), 8 * GiB, before))
}
