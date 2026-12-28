/**
 * What agents are changing, and the task each change is for. A change belongs
 * to the task its session holds (`claim{session}`); a session that holds none
 * has one made for it, bare until the agent says what it is doing.
 * `session_change{target, session, task, did, at, made, released}` is what a
 * session last did to one thing (an app, a repository), which is how the next
 * agent to open that thing sees who is on it.
 *
 * A change is never held up: what its task lacks is asked for in one line on
 * the change's answer ({@link reminder}). A release needs the task filled in,
 * as it needs a commit message ({@link lacking}), and leaves its commit on it.
 *
 * @module
 */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/guard'
import { line } from '@yaks/query'

/** How long after its last change a conversation still counts as working. */
export let LEASE: number = 60 * 60 * 1000

/** How long finished work on an app is still worth telling. */
export let RECENT: number = 24 * 60 * 60 * 1000

let LISTED = 20

type Reads = Pick<Graph, 'read' | 'get'>
type Writes = Reads & Pick<Graph, 'apply'>

/** Who is changing things: the session, and the actor it writes as. */
export type Worker = {
  session: string
  by: string
  /** the rows that make the session, where the graph may not hold it yet */
  opening?: Bundle[]
  /** the session's own transcript holds the person's request, so its task
   * need not cite one */
  asked?: boolean
  /** the task the session was started for, which its changes are under until
   * it holds another */
  task?: string
}

/** What a task may lack: a name, a word on whether it is still the same work,
 * or the person's request behind it, which it cites. */
export type Asking = 'name' | 'moved' | 'words'

/** Where a conversation stands as it changes an app. */
export type Standing = {
  task: string
  title?: string
  /** yaks.app made the task, not the agent */
  made: boolean
  asks: Asking[]
}

/** What an agent did to a thing; a release also carries its commit. */
export type Change = {
  target: string
  did: string
  release?: { commit?: string; message?: string }
}

/** One session's work on a thing, as another agent is told it. */
export type Working = {
  task: string
  title?: string
  session: string
  did: string
  at: string
  /** it holds the task: by a change within {@link LEASE} that it has not
   * released, or by the lock it was started with */
  now: boolean
  yours?: true
}

let word = (b: Bundle | undefined, name: string, prop: string) => {
  let value = (b?.[name] as Comp | null | undefined)?.[prop]
  return typeof value == 'string' && value ? value : undefined
}

let ended = (b?: Bundle) => !!(b?.completed || b?.cancelled)
let iso = (ms: number) => new Date(ms).toISOString()

/** The row of what `session` did to `target`. */
export let changeId = (target: string, session: string): string =>
  derivedEid(JSON.stringify(['session change', target, session]))

// The task made for a conversation holding none. It is named by the one before
// it, so changes sent together make one task and not one each.
let madeId = (session: string, before = '') =>
  derivedEid(JSON.stringify(['session work', session, before]))

let held = async (g: Reads, session: string) =>
  (await g.read(
    line`.task&.claim.session=${session}&?claim&?doc&?completed&?cancelled .order=-claim.until .limit=5`,
  )).find((b) => !ended(b))

// Whether another conversation holds `task` now. A claim with no end is a
// session's own lock, held until its harness lets it go.
let elsewhere = (task: Bundle, session: string, now: number) => {
  let holder = word(task, 'claim', 'session')
  let until = word(task, 'claim', 'until')
  return !!holder && holder != session && (!until || Date.parse(until) > now)
}

// A session's own lock, taken when it was started on the task: it has no end,
// and only its harness lets it go.
let locked = (task: Bundle | undefined, session: string) =>
  word(task, 'claim', 'session') == session && !word(task, 'claim', 'until')

// The hold on a task, handed over by whoever let theirs lapse.
let holding = (
  task: Bundle | undefined,
  session: string,
  by: string,
  now: number,
): Partial<Bundle> => {
  if (locked(task, session)) return {}
  let from = word(task, 'claim', 'session')
  return {
    claim: { session, by, until: iso(now + LEASE) },
    ...from && from != session
      ? { $was: { claim: { session: token(from) } } }
      : {},
  }
}

let changesOf = (g: Reads, session: string) =>
  g.read(
    line`.session_change.session=${session} .order=-session_change.at .limit=${LISTED}`,
  )

let stood = async (
  g: Reads,
  target: string,
  worker: Worker,
  now: number,
): Promise<{ at: Standing; row?: Bundle }> => {
  let { session } = worker
  let [holds, before] = await Promise.all([
    held(g, session),
    changesOf(g, session),
  ])
  let last = word(before[0], 'session_change', 'task') ?? worker.task
  let under = (eid: string) =>
    before.filter((b) => word(b, 'session_change', 'task') == eid)
  let made = (eid: string) =>
    under(eid).some((b) => (b.session_change as Comp).made === true)
  // A finished task is taken up again only where a release finished it, by more
  // work on what it was for. One its agent finished is done with.
  let resumes = (eid: string) =>
    made(eid) && (before[0]?.session_change as Comp).released === true &&
    under(eid).some((b) => word(b, 'session_change', 'target') == target)
  let row = holds ??
    (last
      ? (await g.get([last], [
        'task',
        'doc',
        'claim',
        'completed',
        'cancelled',
      ])).find((b) =>
        b.task && !b.cancelled && (!b.completed || resumes(last)) &&
        !elsewhere(b, session, now)
      )
      : undefined)
  let task = row?.entity.eid ?? madeId(session, last)
  let title = word(row, 'doc', 'title')
  let mine = under(task)
  let here = mine.some((b) => word(b, 'session_change', 'target') == target)
  let cited = !!worker.asked || !!row &&
      (await g.read(line`.cites&.edge.from=${task} .limit=1`)).length > 0
  let at: Standing = {
    task,
    ...title ? { title } : {},
    made: !row || made(task),
    asks: [
      ...!title
        ? ['name' as const]
        : mine.length && (!holds || !here)
        ? ['moved' as const]
        : [],
      ...cited ? [] : ['words' as const],
    ],
  }
  return { at, row }
}

/** Where a conversation stands as it changes `target`: the task the change is
 * for, and what that task lacks. More work on what a release was of goes on in
 * the task it released, until the agent finishes it or starts another. */
export let standing = async (
  g: Reads,
  target: string,
  worker: Worker,
  now: number,
): Promise<Standing> => (await stood(g, target, worker, now)).at

let titled = (message?: string) => message?.trim().split('\n', 1)[0].trim()

/** Keep a change that landed, and answer where its task stood. The task is
 * held for another {@link LEASE}; a release lets it go with its commit on it,
 * and finishes one made here. */
export let changed = async (
  g: Writes,
  worker: Worker,
  { target, did, release }: Change,
  now: number,
): Promise<Standing> => {
  let { at, row } = await stood(g, target, worker, now)
  let { session } = worker
  let { task, made } = at
  let title = at.title ?? titled(release?.message)
  let $actor = { by: worker.by, via: session }
  await g.apply([
    ...worker.opening ?? [],
    {
      entity: { eid: task },
      ...made ? { task: {} } : {},
      ...title && !at.title ? { doc: { title } } : {},
      ...release
        ? {
          ...locked(row, session) ? {} : { claim: null },
          ...made ? { completed: {} } : {},
        }
        : {
          ...holding(row, session, worker.by, now),
          ...row?.completed ? { completed: null } : {},
        },
      $actor,
    },
    {
      entity: { eid: changeId(target, session) },
      session_change: {
        target,
        session,
        task,
        did,
        at: iso(now),
        made,
        released: !!release,
      },
      $actor,
    },
    ...release?.commit
      ? [{
        entity: { eid: release.commit },
        commit: { target: task, message: release.message ?? title ?? did },
        $actor,
      }]
      : [],
  ], { trusted: true })
  return at
}

/** Take a task for a conversation, so its later changes are under it; one
 * another conversation holds now stays theirs. The bare task made for this one
 * before, if any, gives its changes over and goes. */
export let taken = async (
  g: Writes,
  worker: Worker,
  task: string,
  now: number,
): Promise<void> => {
  let { session } = worker
  let [before, changes, [row]] = await Promise.all([
    held(g, session),
    changesOf(g, session),
    g.get([task], ['task', 'claim', 'completed', 'cancelled']),
  ])
  if (!row?.task || ended(row) || elsewhere(row, session, now)) return
  let bare =
    before && before.entity.eid != task && !word(before, 'doc', 'title')
      ? before.entity.eid
      : undefined
  await g.apply(
    [
      ...worker.opening ?? [],
      {
        entity: { eid: task },
        ...holding(row, session, worker.by, now),
      },
      ...bare
        ? [
          {
            entity: { eid: bare },
            claim: null,
            cancelled: { reason: 'Its agent named the work in another task.' },
          },
          ...changes.filter((b) => word(b, 'session_change', 'task') == bare)
            .map((b) => ({
              entity: b.entity,
              session_change: { task, made: false },
            })),
        ]
        : [],
    ].map((b) => ({ $actor: { by: worker.by, via: session }, ...b })),
    {
      trusted: true,
    },
  )
}

/** Who is working on `target`, the latest first: each session with work on
 * it unreleased, and those whose work ended within {@link RECENT}. */
export let workingOn = async (
  g: Reads,
  target: string,
  now: number,
  session?: string,
): Promise<Working[]> => {
  let rows = await g.read(
    line`.session_change.target=${target} .order=-session_change.at .limit=${LISTED}`,
  )
  if (!rows.length) return []
  let ids = new Set(
    rows.flatMap((b) => word(b, 'session_change', 'task') ?? []),
  )
  let tasks = await g.get([...ids], [
    'task',
    'doc',
    'claim',
    'completed',
    'cancelled',
  ])
  let at = new Map(tasks.map((b) => [b.entity.eid, b]))
  return rows.flatMap((b): Working[] => {
    let row = b.session_change as Record<string, string>
    let of = at.get(row.task)
    if (!of?.task) return []
    if (ended(of) && now - Date.parse(row.at) > RECENT) return []
    let title = word(of, 'doc', 'title')
    return [{
      task: row.task,
      ...title ? { title } : {},
      session: row.session,
      did: row.did,
      at: row.at,
      now: locked(of, row.session) ||
        word(of, 'claim', 'session') == row.session &&
          Date.parse(word(of, 'claim', 'until') ?? '') > now,
      ...row.session == session ? { yours: true as const } : {},
    }]
  })
}

/** How long ago, in as few words as tell it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal([20e3, 5 * 60e3, 3 * 3600e3, 72 * 3600e3].map(ago), [
 *   'just now',
 *   '5 min ago',
 *   '3 h ago',
 *   '3 days ago',
 * ])
 * ```
 */
export let ago = (ms: number): string => {
  let min = Math.floor(ms / 60_000)
  return min < 1
    ? 'just now'
    : min < 60
    ? `${min} min ago`
    : min < 48 * 60
    ? `${Math.floor(min / 60)} h ago`
    : `${Math.floor(min / 1440)} days ago`
}

/** The lines that tell an agent who else is on a thing, or none. `whose`
 * names the agent behind each.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let at = '2026-12-24T12:00:00.000Z'
 * let now = Date.parse(at) + 120_000
 * let one = { task: 't1', session: 's', did: 'app_files', at, now: true }
 * equal(workingLines([{ ...one, title: 'Add a map' }], now, () => 'ChatGPT'), [
 *   'Working on it now:',
 *   '- ChatGPT · Add a map · app_files 2 min ago · task t1',
 * ])
 * equal(workingLines([{ ...one, yours: true }], now, () => 'ChatGPT'), [])
 * ```
 */
export let workingLines = <W extends Working>(
  rows: W[],
  now: number,
  whose: (row: W) => string,
): string[] => {
  let said = (r: W) =>
    `- ${whose(r)} · ${r.title ?? 'has not said what for'} · ${r.did} ${
      ago(now - Date.parse(r.at))
    } · task ${r.task}`
  let others = rows.filter((r) => !r.yours)
  let on = others.filter((r) => r.now), off = others.filter((r) => !r.now)
  return [
    ...on.length ? ['Working on it now:', ...on.map(said)] : [],
    ...off.length ? ['Worked on it before:', ...off.map(said)] : [],
  ]
}

let REQUEST = "request: the person's request behind it, verbatim"

/** How the agent being told calls a task tool, by the tool's name. */
export type Named = (tool: string) => string

let plain: Named = (tool) => tool

/** The line a change's answer ends with while its task lacks something.
 * `named` words each tool as the agent calls it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let at = { task: 't1', made: true }
 * equal(reminder({ ...at, asks: [] }), undefined)
 * equal(
 *   reminder({ ...at, asks: ['name'] }),
 *   'Tell the other agents here what you are doing: task_update with ' +
 *     'task "t1" and a short title.',
 * )
 * equal(
 *   reminder({ ...at, asks: ['name'] }, (tool) => `yak ${tool}`)
 *     ?.includes('yak task_update with task "t1"'),
 *   true,
 * )
 * ```
 */
export let reminder = (
  { task, asks }: Standing,
  named: Named = plain,
): string | undefined => {
  let words = asks.includes('words')
  if (asks.includes('name')) {
    return 'Tell the other agents here what you are doing: ' +
      `${named('task_update')} with task "${task}" and a short title` +
      (words ? `, and ${REQUEST}.` : '.')
  }
  if (asks.includes('moved')) {
    return `This went under your task "${task}". If it is other work, start ` +
      `its own: ${named('task_new')} with status "wip", a title and ${REQUEST}.`
  }
  return words
    ? `Task "${task}" lacks the request it came from: ` +
      `${named('task_update')} with ` +
      `${REQUEST}.`
    : undefined
}

/** What a release still needs of its task, or nothing. Its message names a
 * task that has no name, and the space to send the update to when needed.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let at = { task: 't1', made: true, asks: ['name' as const] }
 * equal(lacking(at, 'Add a map'), undefined)
 * equal(lacking({ ...at, asks: ['moved'] }), undefined)
 * equal(lacking(at)?.includes('task "t1" and title: '), true)
 * ```
 */
export let lacking = (
  { task, asks }: Standing,
  message?: string,
  named: Named = plain,
  space?: string,
): string | undefined => {
  let needs = [
    ...asks.includes('name') && !titled(message)
      ? ['title: a few words on what it does']
      : [],
    ...asks.includes('words') ? [REQUEST] : [],
  ]
  return needs.length
    ? `A release says what it is for. Call ${named('task_update')} ` +
      `with ${space ? `space: "${space}", ` : ''}task "${task}" ` +
      `and ${needs.join(', and ')}. Then deploy again; the draft is kept.`
    : undefined
}
