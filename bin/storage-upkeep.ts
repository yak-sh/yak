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

// Measure allocated blocks, with one low-priority walk for all the roots.
// NUL records keep arbitrary path names intact.
let usage = async (roots: string[]): Promise<Entry[]> => {
  let found: string[] = []
  for (let root of roots) {
    if ((await info(root))?.isDirectory()) found.push(root)
  }
  if (!found.length) return []
  let result = await new Deno.Command('nice', {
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
  }).output()
  let decode = (b: Uint8Array) => new TextDecoder().decode(b)
  // A cache writer can remove a file while du is walking. This pass's counts
  // are incomplete in that case and the next pass takes a fresh measurement.
  let stderr = decode(result.stderr)
  if (
    !result.success &&
    !stderr.split('\n').filter(Boolean).every((line) =>
      line.endsWith(': No such file or directory')
    )
  ) throw new Error(`Measuring disposable storage failed: ${stderr.trim()}`)
  return decode(result.stdout).split('\0').filter(Boolean).map((record) => {
    let [bytes, at] = record.split('\t', 2)
    return {
      path: record.slice(bytes.length + at.length + 2),
      bytes: Number(bytes),
      at: Number(at) * 1000,
    }
  }).filter((e) => found.includes(dirname(e.path)))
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

if (import.meta.main && Deno.build.os == 'linux') {
  let home = homedir()
  let cache = Deno.env.get('XDG_CACHE_HOME') || join(home, '.cache')
  let deno = Deno.env.get('DENO_DIR') || join(cache, 'deno')
  let before = Date.now() - DAY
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
  // These directories contain downloaded packages or generated artifacts.
  // Deno's open SQLite indexes and yak's runtime pin stay outside this walk.
  let disposable = [
    ...['gen', 'remote', 'npm', 'dl'].map((p) => join(deno, p)),
    ...['Homebrew', 'pip', 'pnpm', 'yarn', 'uv', 'node-gyp'].map((p) =>
      join(cache, p)
    ),
  ]
  await purge(excess(await usage(disposable), 8 * GiB, before))
}
