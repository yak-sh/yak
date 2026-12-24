// What is kept of the heap snapshot a config's reads start from (./freeze.ts):
// a file of lines the shim reads in the shell (bin/install), so that finding
// and starting a snapshot takes no runtime of its own.
//
//   <commit> <digest of the config's text>
//   <hostname> <port>           where a server for the config would listen
//   <snapshot>                  empty where this commit's could not be built
//   help|version|graph show|…   the commands it answers
//
// The shim only guesses from it. The snapshot leaves a line it should not
// answer (./frozen.ts), so a stale file costs time alone.

import { createHash } from 'node:crypto'
import * as disk from '@yaks/file/io'

export type Kept = {
  commit: string
  /** the config's text */
  text: string
  at: { hostname: string; port: number }
  blob?: string
  commands: string[]
}

type Env = (name: string) => string | undefined

/// frozenAt('/src', '/h/yak.json', () => '/c') -> '/c/yak/frozen/%src:%h%yak.json'
/** Where what is kept for the checkout at `root` and the config at `path` is.
 * The shim spells the same name. */
export let frozenAt = (root: string, path: string, env: Env): string =>
  `${env('XDG_CACHE_HOME') || `${env('HOME')}/.cache`}/yak/frozen/${
    `${root}:${path}`.replaceAll('/', '%')
  }`

let head = (commit: string, text: string) =>
  `${commit} ${createHash('sha256').update(text).digest('hex')}`

/// keptText({ commit: 'c', text: '', at: { hostname: 'h', port: 1 }, blob: '/b', commands: ['help', 'graph show'] }).split('\n').slice(1) -> ['h 1', '/b', 'help|graph show', '']
/** The file's text. */
export let keptText = ({ commit, text, at, blob, commands }: Kept): string =>
  [
    head(commit, text),
    `${at.hostname} ${at.port}`,
    blob ?? '',
    commands.join('|'),
    '',
  ].join('\n')

/** Whether the file at `at` is for `commit` and a config that says `text`. */
export let frozenFor = (at: string, commit: string, text: string): boolean => {
  try {
    return disk.readTextFileSync(at).split('\n', 1)[0] == head(commit, text)
  } catch {
    return false
  }
}

/// unedited('# branch.oid abc\n# branch.head main\n') -> 'abc'
/// unedited('# branch.oid abc\n1 .M N... a.ts\n') -> undefined
/** The commit a checkout holds, by `git status --porcelain=v2 --branch`, where
 * no tracked file differs from it. */
export let unedited = (status: string): string | undefined =>
  /^[12u] /m.test(status)
    ? undefined
    : /^# branch\.oid (\S+)/m.exec(status)?.[1]
