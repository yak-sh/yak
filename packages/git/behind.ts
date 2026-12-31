// The commits behind lines of code: what a checkout has replaced since it left
// its base, and every commit that wrote those lines before. Git is asked when
// somebody wants to know, so nothing is recorded as code changes and a commit
// made by hand counts like any other.
import type { Run } from './land.ts'

/** Lines `from` through `to` of a file, counted from 1. */
export type Span = { path: string; from: number; to: number }

/** What a checkout replaced: its root, the commit it left its base at, and the
 * lines as they stood there, each path from the root. */
export type Replaced = { root: string; base: string; spans: Gone[] }

/** Lines taken out or rewritten, and what they said. */
export type Gone = Span & { text: string }

let name = (said: string): string | undefined => {
  let path = said.replace(/\t$/, '')
  return path == '/dev/null' ? undefined : path.replace(/^a\//, '')
}

/**
 * The lines a `git diff -U0` takes out or rewrites, by where they stood
 * before. Lines only added replace nothing. Each hunk's own count says where
 * it ends, so a removed line that reads like a header is not taken for one.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let diff = '--- a/x.ts\n+++ b/x.ts\n@@ -3,2 +3 @@\n-a\n--- b\n+c\n@@ -9,0 +9 @@\n+d\n'
 * equal(spansOf(diff), [{ path: 'x.ts', from: 3, to: 4, text: 'a\n-- b' }])
 * ```
 */
export let spansOf = (diff: string): Gone[] => {
  let out: Gone[] = []
  let path: string | undefined
  let lines = diff.split('\n')
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]
    if (line.startsWith('--- ')) path = name(line.slice(4))
    let hunk = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line)
    if (!hunk) continue
    let from = Number(hunk[1]), gone = Number(hunk[2] ?? 1)
    let text = lines.slice(i + 1, i + 1 + gone).map((l) => l.slice(1))
      .join('\n')
    i += gone + Number(hunk[3] ?? 1)
    if (path && gone) out.push({ path, from, to: from + gone - 1, text })
  }
  return out
}

/** What the checkout at `cwd` replaced since it left the branch the shared
 * checkout is on, committed or not; nothing where Git reads no checkout. */
export let replaced = async (
  git: Run,
  cwd: string,
): Promise<Replaced | undefined> => {
  let found = await git([
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
  ], cwd)
  if (!found.ok) return
  let [root, common] = found.out.split('\n')
  let head = await git(['rev-parse', 'HEAD'], common)
  if (!head.ok) return
  let base = await git(['merge-base', 'HEAD', head.out.trim()], root)
  if (!base.ok) return
  let at = base.out.trim()
  let diff = await git([
    '--no-optional-locks',
    '-c',
    'core.quotePath=false',
    'diff',
    '-U0',
    '-w',
    '-M',
    '--ignore-blank-lines',
    '--no-color',
    '--no-ext-diff',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    at,
    '--',
  ], root)
  return diff.ok ? { root, base: at, spans: spansOf(diff.out) } : undefined
}

/**
 * Where `git blame --porcelain` says lines came from, where that is another
 * file than `path`: the commit that wrote them there and the lines they were.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let sha = 'a'.repeat(40)
 * let said = `${sha} 7 1 1\nauthor A\nfilename old.ts\n\tlet a = 1\n${sha} 8 2\n\tlet b = 2\n`
 * equal(movedFrom(said, 'new.ts'), [{ sha, path: 'old.ts', from: 7, to: 8 }])
 * equal(movedFrom(said, 'old.ts'), [])
 * ```
 */
export let movedFrom = (
  said: string,
  path: string,
): (Span & { sha: string })[] => {
  // A commit's header, its filename included, is said the first time only.
  let files = new Map<string, string>()
  let out: (Span & { sha: string })[] = []
  let sha = '', line = 0
  for (let row of said.split('\n')) {
    let head = /^([0-9a-f]{40,64}) (\d+) \d+/.exec(row)
    if (head) sha = head[1], line = Number(head[2])
    else if (row.startsWith('filename ')) files.set(sha, row.slice(9))
    else if (row.startsWith('\t')) {
      let from = files.get(sha)
      if (!from || from == path) continue
      let last = out.at(-1)
      if (last?.sha == sha && last.path == from && last.to == line - 1) {
        last.to = line
      } else out.push({ sha, path: from, from: line, to: line })
    }
  }
  return out
}

// How many files or commits Git reads at once.
let ATONCE = 4

/** Act on every one of `list`, a few at once. */
export let each = async <T>(
  list: T[],
  act: (one: T) => Promise<void>,
): Promise<void> => {
  let rest = list.values()
  await Promise.all(Array.from({ length: ATONCE }, async () => {
    for (let one of rest) await act(one)
  }))
}

let grouped = <T extends Span>(spans: T[], key: (s: T) => string): T[][] => {
  let by = new Map<string, T[]>()
  for (let s of spans) by.set(key(s), [...by.get(key(s)) ?? [], s])
  return [...by.values()]
}

let walk = async (git: Run, cwd: string, rev: string, spans: Span[]) => {
  let log = await git([
    'log',
    '-s',
    '--format=%H',
    ...spans.map((s) => `-L${s.from},${s.to}:${s.path}`),
    rev,
  ], cwd)
  return log.ok ? log.out.split('\n').filter(Boolean) : []
}

/** Every commit that wrote the lines at `spans`, as they stand at `rev`, asked
 * from the checkout's root. A
 * line is followed through renames, and through a move from another file to
 * what it was there. A span Git cannot read has no history. */
export let behind = async (
  git: Run,
  cwd: string,
  rev: string,
  spans: Span[],
): Promise<string[]> => {
  let shas = new Set<string>()
  let add = async (at: string, some: Span[]) => {
    for (let sha of await walk(git, cwd, at, some)) shas.add(sha)
  }
  await each(grouped(spans, (s) => s.path), async (some) => {
    let { path } = some[0]
    let [, blame] = await Promise.all([
      add(rev, some),
      git([
        'blame',
        '--porcelain',
        '-w',
        '-C',
        ...some.map((s) => `-L${s.from},${s.to}`),
        rev,
        '--',
        path,
      ], cwd),
    ])
    if (!blame.ok) return
    let moved = movedFrom(blame.out, path)
    for (let from of grouped(moved, (s) => `${s.sha} ${s.path}`)) {
      await add(from[0].sha, from)
    }
  })
  return [...shas]
}

/**
 * How many lines each commit in a `git show --format=%x00%H --numstat` changed.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let said = '\0aa\n\n1\t1\tx.ts\n-\t-\ty.png\n\0bb\n\n3\t0\tz.ts\n'
 * equal([...sizesOf(said)], [['aa', 2], ['bb', 3]])
 * ```
 */
export let sizesOf = (shown: string): Map<string, number> =>
  new Map(
    shown.split('\0').slice(1).map((part) => {
      let [sha, ...rows] = part.split('\n')
      let lines = rows.map((r) => /^(\d+)\t(\d+)\t/.exec(r))
        .reduce((n, m) => m ? n + Number(m[1]) + Number(m[2]) : n, 0)
      return [sha.trim(), lines]
    }),
  )

/** How many lines each of `shas` changed in all: a commit that changed few was
 * about the lines it changed. */
export let sizes = async (
  git: Run,
  cwd: string,
  shas: string[],
): Promise<Map<string, number>> => {
  if (!shas.length) return new Map()
  let shown = await git(
    ['show', '--format=%x00%H', '--numstat', '-M', ...shas, '--'],
    cwd,
  )
  return sizesOf(shown.ok ? shown.out : '')
}
