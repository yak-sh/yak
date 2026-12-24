// A fresh workspace's checkout: one commit fetched from origin onto a branch of
// its own. Git runs in the workspace, with whatever credential is there; only
// `tip`, which asks origin where a branch points, runs on this host.
import { settle, type Workspace } from '@yaks/machine'
import { quote } from '@yaks/machine/connectors'
import { type Run, run } from './land.ts'

/** The repository a checkout is fetched from and pushed to, and the branch
 * work on it starts from. */
export type Origin = { url: string; branch?: string }

/** The commit to start from, and the branch to put it on. */
export type Start = { from: string; branch: string }

// A transfer that carries nothing for 30 seconds ends, on any image.
let stall = ['http.lowSpeedLimit=1', 'http.lowSpeedTime=30']
  .flatMap((set) => ['-c', set])
let patient = `timeout 300 git ${stall.join(' ')}`

/** The commit origin's branch (`main` by default) points at now. */
export let tip = async (origin: Origin, git: Run = run): Promise<string> => {
  let ref = 'refs/heads/' + (origin.branch ?? 'main')
  let said = await git([...stall, 'ls-remote', '--', origin.url, ref], '/')
  if (!said.ok) {
    throw new Error(`git ls-remote ${origin.url} ${ref}: ${said.err.trim()}`)
  }
  let sha = said.out.split(/\s/)[0]
  if (!sha) throw new Error(`${origin.url} has no ${ref}`)
  return sha
}

// The last line records that this start was made, so a repeat leaves the work
// done since alone. The lock waits out an attempt still running, so an
// index.lock found under it is a dead one's. A checkout already there (an
// image's) is fetched onto, which brings only what is newer; an empty directory
// gets that one commit. The base branch moves too, because what a branch
// changed is measured from there. The workspace keeps its own receipts in .yak,
// which Git is told to ignore.
let script = ({ url, branch: base = 'main' }: Origin, start: Start) =>
  `set -eu
export GIT_TERMINAL_PROMPT=0
from=${quote(start.from)} branch=${quote(start.branch)} base=${quote(base)}
url=${quote(url)}
test -e .git || git init -q .
exec 9<.git
flock 9
if test "$(git config --local yak.start)" = "$from $branch"; then exit 0; fi
rm -f .git/index.lock
mkdir -p .git/info
grep -qxF /.yak/ .git/info/exclude 2>/dev/null || echo /.yak/ >> .git/info/exclude
git remote add origin "$url" 2>/dev/null || git remote set-url origin "$url"
depth=
git rev-parse -q --verify HEAD >/dev/null || depth='--depth=1 --filter=blob:none'
git cat-file -e "$from^{commit}" 2>/dev/null ||
  ${patient} fetch -q --no-tags $depth origin "$from"
git update-ref "refs/remotes/origin/$base" "$from"
git update-ref "refs/heads/$base" "$from"
${patient} checkout -q --force --no-track -B "$branch" "$from"
git config --local yak.start "$from $branch"`

/** Put commit `from` of origin in the workspace's `root`, on `branch`. Running
 * it again finishes an interrupted attempt and leaves a finished one, and the
 * work done on it since, alone. */
export let prepare = async (
  origin: Origin,
  start: Start,
  workspace: Workspace,
  root: string,
): Promise<void> => {
  let id = await workspace.start(script(origin, start), root)
  let ended = await settle(workspace, id)
  if (ended?.exit?.code === 0) return
  let said = (await workspace.tail(id, 20)).join('\n').trim()
  throw new Error(
    `git could not put ${start.from} on ${start.branch}: ` +
      (said || `exit ${ended?.exit?.code ?? 'unknown'}`),
  )
}
