// A session is live until it has `session.ended`, so a page of live sessions is
// a presence test and never reads an entry. An outside harness's session has no
// entry to say it is over when its process dies: a crash writes no SessionEnd,
// and a log read again can leave a model request newest, which reads `running`
// for good. So the mark is written here, from what the computer says runs now.
// Only what its entries leave unfinished reads `stopped` for it (`statusOf`),
// and its claims go with it (`session_release`).
//
// A session the harness moved on from reads as gone too, since the running
// process no longer names it; resuming it clears the mark (`session_context`).
// A subagent also ends once its log has been quiet, while the session it ran
// under goes on. A managed run is left to its own `exit` (@yaks/process). A
// session with no transcript file has no process here to ask about, so it is
// over once it has been quiet, a day if its turn is unfinished. A claim keeps
// it only mid-turn or while it is parked there (./wake.ts); otherwise the claim
// goes with the mark. A wake still to fire that reaches it keeps it too
// (./woken.ts `awaited`): a session that stays on a topic rests a day between
// turns and is not over. So does a run's wait on budget (./plan-wait.ts),
// until its operator is knocked. A standing native session stays open
// between turns. A closed task session reopens only on explicit input
// (./reopen.ts).

import { line } from '@yaks/query'
import * as fs from '@yaks/file/io'

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { TOMBSTONE } from '@yaks/graph/bundle'
import { absolute } from '@yaks/file/local'
import { pids } from '@yaks/process/command'
import { CLAIM, SESSION } from './comp.ts'
import { versionOf } from './files.ts'
import { UNFINISHED } from './state.ts'
import { parked, requested } from './wake.ts'
import { awaited } from './woken.ts'
import { planWaits } from './plan-wait.ts'

// A log this recent may belong to a process that has yet to list itself.
let SETTLING = 5 * 60 * 1000
// A log with no process to ask about counts as over when this quiet.
let QUIET = 2 * 60 * 60 * 1000
// A turn still owed an answer may be a long tool call, so it waits longer.
let STALLED = 24 * 60 * 60 * 1000
let BATCH = 50

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

/** The session ids Claude's processes run now, from the files in `dir`, one per
 * process and named for its pid, given the pids `running` on this computer.
 * Nothing where there is no such directory, so a computer without one ends
 * nothing. A file outlives a crash, so the directory is never listed: three
 * accounts here kept 78,000 files for 16 sessions, and reading them all kept
 * each new worker's thread too busy to take up any work (T-8807). */
export let runningSessions = async (
  dir: string,
  running: number[],
): Promise<Set<string> | undefined> => {
  try {
    await fs.stat(dir)
  } catch (e) {
    if (fs.isNotFound(e)) return undefined
    throw e
  }
  let ids = await Promise.all(running.map(async (pid) => {
    let text: string
    try {
      text = await fs.readTextFile(`${dir}/${pid}.json`)
    } catch (e) {
      if (fs.isNotFound(e)) return // another program, or it just ended
      throw e
    }
    let { sessionId } = JSON.parse(text)
    if (!sessionId) throw new Error(`${pid}.json names no running session`)
    return String(sessionId)
  }))
  return new Set(ids.filter((id) => id != undefined))
}

let mtime = (path: string): number | undefined => {
  try {
    return fs.statSync(path).mtime?.getTime()
  } catch {
    return undefined
  }
}

// Quiet since `cutoff`, and every line of it imported. A compressed log's lines
// can't be counted here: the importer says it reached the end of this version.
// The second stat closes a race with a harness appending during the read.
let endedFile = (path: string, read: Comp, cutoff: number): boolean => {
  try {
    let before = fs.statSync(path)
    if (!before.isFile || (before.mtime?.getTime() ?? Infinity) > cutoff) {
      return false
    }
    if (path.endsWith('.zst')) return read.finished == versionOf(before)
    let consumed = Number(read.consumed) - Number(read.before ?? 0)
    let bytes = fs.readFileSync(path)
    let after = fs.statSync(path)
    if (
      before.size != after.size ||
      before.mtime?.getTime() != after.mtime?.getTime() ||
      bytes.at(-1) != 10
    ) return false
    let lines = 0
    for (let byte of bytes) if (byte == 10) lines++
    return lines == consumed
  } catch {
    return false
  }
}

// Nothing has been written to this session since `cutoff`.
let quiet = async (g: Graph, b: Bundle, cutoff: number): Promise<boolean> => {
  let [last] = await g.rows(
    line`.entry.session=${b.entity.eid}&.order=-entry.seq&.limit=1&.fields=created.at`,
  )
  let at = last?.['created.at'] ?? comp(b, 'created').at
  return Date.parse(String(at)) <= cutoff
}

type Sweep = {
  /** each Claude Code account: where its transcripts are, and where it lists
   * its processes */
  claude?: { projects: string; running: string }[]
  /** the pids running on this computer (default: asked of it) */
  running?: number[]
  now?: number
}

/** The sessions {@link endGone} would mark, without marking them. */
export let goneSessions = async (g: Graph, o: Sweep = {}): Promise<Eid[]> => {
  let now = o.now ?? Date.now()
  let running = o.running ?? (o.claude?.length ? await pids() : [])
  let accounts = await Promise.all(
    (o.claude ?? []).map(async (a) => ({
      projects: `${a.projects}/`,
      live: await runningSessions(a.running, running),
    })),
  )
  let open = await g.read(
    line`.${SESSION} !${SESSION}.ended .fields=entity.eid`,
  )
  let held = await g.read(line`.${CLAIM}.session .fields=${CLAIM}.session`)
  let parts = [SESSION, 'spawned', 'process', 'exit', 'created', 'native']
  let rows = new Map<string, Bundle>()
  let read = async (eids: string[]) => {
    let wanted = eids.filter((eid) => !rows.has(eid))
    if (!wanted.length) return
    for (let b of await g.get(wanted, parts)) {
      if (b && b[TOMBSTONE] == null) rows.set(b.entity.eid, b)
    }
  }
  let holding = new Set(held.map((b) => String(comp(b, CLAIM).session)))
  let coming = await awaited(g)
  let budget = await planWaits(g)
  await read([...new Set([...open.map((b) => b.entity.eid), ...holding])])
  // A subagent runs in the process of the session at the top of its line.
  let root = async (b: Bundle): Promise<Bundle> => {
    let seen = new Set<string>()
    while (true) {
      let parent = String(comp(b, 'spawned').parent ?? '')
      if (!parent || seen.has(parent)) return b
      seen.add(parent)
      await read([parent])
      if (!rows.has(parent)) return b
      b = rows.get(parent)!
    }
  }
  let gone: Eid[] = []
  for (let b of [...rows.values()]) {
    let s = comp(b, SESSION)
    if (!b[SESSION] || s.ended == true) continue
    if (b.native && s.standing && s.status != 'stopped') continue
    let eid = b.entity.eid
    if (budget.has(eid)) continue
    let owes = UNFINISHED.includes(String(s.status))
    let rests = !owes && !holding.has(eid)
    if (b.process) {
      if (
        b.exit && (rests || (owes && s.transcript)) && !await requested(g, eid)
      ) {
        gone.push(eid)
      }
      continue
    }
    let [file] = s.transcript ? await g.get([String(s.transcript)]) : []
    let path = file && await absolute(g, file)
    // No log to ask about: quiet says it. A wake coming to it keeps it, and
    // what it holds does only while its turn is unfinished or it is parked
    // there.
    if (!path) {
      let keeps = coming.has(eid) ||
        holding.has(eid) && (owes || await parked(g, eid))
      if (
        !keeps && !coming.has(eid) &&
        await quiet(g, b, now - (owes ? STALLED : QUIET))
      ) {
        gone.push(eid)
      }
      continue
    }
    let account = accounts.find((a) => path.startsWith(a.projects))
    if (account) {
      let live = account.live
      if (!live || (mtime(path) ?? 0) > now - SETTLING) continue
      let id = String(comp(await root(b), SESSION).id ?? '')
      // A subagent finishes long before the process it ran in.
      let finished = comp(b, 'spawned').parent && !holding.has(eid) &&
        (mtime(path) ?? 0) <= now - QUIET
      if (!live.has(id) || finished) gone.push(eid)
    } else if (
      endedFile(path, comp(file, 'transcript'), now - QUIET)
    ) gone.push(eid)
  }
  return gone
}

/**
 * Write `session.ended` on every session whose process is gone or, with no
 * process to ask about, that has come to rest, and answer with their eids.
 * `claude` names each Claude Code account's transcripts and the directory where
 * it lists its processes. It is an observation, not an edit, so `updated` stays as it was.
 *
 * ```ts
 * import { endGone } from '@yaks/session/ended'
 *
 * // await endGone(graph, { claude: [{ projects, running }] })
 * ```
 */
export let endGone = async (g: Graph, o: Sweep = {}): Promise<Eid[]> => {
  let gone = await goneSessions(g, o)
  for (let i = 0; i < gone.length; i += BATCH) {
    await g.apply(
      gone.slice(i, i + BATCH).map((eid) => ({
        entity: { eid },
        [SESSION]: { ended: true },
      })),
      { trusted: true, stamp: false },
    )
  }
  return gone
}
