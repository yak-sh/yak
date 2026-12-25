// Which commit may go live.
//
// Builds finish in any order. A completed build may deploy unless a newer
// commit is already live: on main's history, only a commit that
// equals or descends from what serves goes live. Read live versions again
// right before the step that puts a version live, and before each retry: a
// newer build can go live while this one prepares, uploads or waits.
// `wrangler deploy` uploads and goes live in one call, so a look before it is
// as old as Wrangler's start and the upload: on 2026-11-07 f08d33d0's look was
// 27 s old when it went live, 9 s after its child d6e29ff9 had (a look after
// a deploy, `undo`, then saw it and was refused by the same guard, since
// f08d33d0 alone was live by then). A Worker's version is uploaded first,
// serving nothing, and goes live in a step of its own (./steps `staged`).
// Nothing is put back after a deploy: a build behind a newer live commit
// declines and says so, and leaves the newer one serving.
import { command as spawnCommand } from '@yaks/process/command'
import { call, CallFailed, type Observe } from '@yaks/outside'
import { unavailable } from '@yaks/git/remote'
import { observer } from '@yaks/workerd/defects'
import { timed } from './lanes.ts'

/** This build's commit and the commits live now, with whether each is ahead
 * of this one (null when git cannot tell). */
export type Seen = {
  head: string
  live: { sha: string; ahead: boolean | null }[]
}

let short = (sha: string) => sha.slice(0, 8)

/** Why this commit must not go live, or null when it may. Equality permits a
 * retry to finish a promotion after its main Worker went live; ./siblings
 * `mainStep` reuses unchanged bytes instead of starting its isolates cold. */
export let superseded = ({ head, live }: Seen): string | null => {
  let newer = live.find((l) => l.ahead)
  return newer
    ? `${short(newer.sha)} is live and ahead of ${short(head)}`
    : null
}

/** Git run in a checkout. */
export type Git = (
  root: string,
  ...args: string[]
) => Promise<{ code: number; out: string; err?: string }>

let git: Git = async (root, ...args) => {
  let remote = args[0] == 'fetch'
  let r = await spawnCommand('git', {
    args,
    cwd: root,
    stdout: 'piped',
    stderr: remote ? 'piped' : 'null',
  }).output()
  let text = new TextDecoder()
  return {
    code: r.code,
    out: text.decode(r.stdout).trim(),
    err: text.decode(r.stderr),
  }
}

// Fetches the ancestry of a commit a shallow clone lacks, without its trees.
let fetched = async (
  root: string,
  sha: string,
  read: Git,
  observe?: Observe,
) => {
  if (!(await read(root, 'cat-file', '-e', `${sha}^{commit}`)).code) return
  let failed = false
  await timed(`Git ${short(sha)}`, () =>
    call({
      service: 'git origin',
      name: 'guard fetch',
      replay: { kind: 'never' },
      transient: () => failed,
    }, async () => {
      let result = await read(
        root,
        'fetch',
        '--quiet',
        '--no-tags',
        '--filter=tree:0',
        'origin',
        sha,
      )
      if (!result.code) return
      failed = unavailable(result.err ?? result.out)
      throw new Error('git could not fetch ancestry')
    }, { observe }).catch((error) => {
      if (!(error instanceof CallFailed)) throw error
      // The existing merge-base below still decides whether Git can tell.
    }))
}

/** Whether `sha` descends from `head` (null when git cannot tell), fetching
 * the ancestry a shallow clone lacks. */
export let aheadOf = async (
  root: string,
  head: string,
  sha: string,
  read: Git = git,
  observe: Observe | undefined = observer(),
): Promise<boolean | null> => {
  if (sha == head) return false
  await fetched(root, sha, read, observe)
  let { code } = await read(root, 'merge-base', '--is-ancestor', head, sha)
  return code == 0 ? true : code == 1 ? false : null
}

/** What a deploy from `root`'s checkout sees, given the commits live now.
 * Fetch ancestry a shallow clone lacks, without trees or file contents. */
export let seen = async (
  root: string,
  live: string[] | Promise<string[]>,
  read: Git = git,
): Promise<Seen> => {
  let [checked, named] = await Promise.all([
    read(root, 'rev-parse', 'HEAD'),
    live,
  ])
  let head = checked.out
  return {
    head,
    live: await Promise.all(
      named.map(async (sha) => ({
        sha,
        ahead: await aheadOf(root, head, sha, read),
      })),
    ),
  }
}

/** The deploy guard looks beside preparation (`first`) and reads fresh live
 * versions before each upload (`still`). Once a newer commit is live, this
 * build leaves it serving for every remaining upload. */
export let guard = (
  look: () => Promise<Seen>,
  note: (line: string) => void = console.log,
): {
  first: () => Promise<boolean>
  still: () => Promise<boolean>
  declined: () => boolean
} => {
  let looked: Promise<Seen> | undefined
  let once = () => looked ??= look()
  let refused: string | null = null
  let decide = (saw: Seen) => {
    refused ??= superseded(saw)
    if (refused) note(`not deploying: ${refused}`)
    return !refused
  }
  return {
    first: async () => {
      let saw = await once()
      let live = saw.live.map((l) =>
        short(l.sha) + (l.ahead == null ? '?' : '')
      )
      note(`deploy ${short(saw.head)}: live ${live.join(' ') || '(unread)'}`)
      return decide(saw)
    },
    still: async () => !refused && decide(await look()),
    declined: () => refused != null,
  }
}
