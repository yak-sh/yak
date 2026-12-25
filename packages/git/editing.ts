// Who else is changing the same files. Git holds the answer: a session's
// `home` names its checkout, and a diff there from where it left the base says
// what it has changed and not landed. It is read when asked, so no tool call
// pays to record it and nothing stored goes stale.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import type { LandOps, Run } from './land.ts'
import { readable } from './host.ts'

/** A session holding an open task, with unlanded edits to some of the files
 * asked about. */
export type Editor = { session: Bundle; task: Bundle; files: string[] }

/** Where the question is asked from. */
export type Asked = {
  /** the asker's own checkout, left out of the answer */
  path: string
  /** the repository's common Git directory */
  common: string
  /** the repository's entity */
  repository: string
}

// How many checkouts Git reads at once.
let ATONCE = 8

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let each = async <T>(list: T[], act: (one: T) => Promise<void>) => {
  let rest = list.values()
  await Promise.all(Array.from({ length: ATONCE }, async () => {
    for (let one of rest) await act(one)
  }))
}

/** The sessions with unlanded edits, committed or not, to tracked files at
 * `paths`: files or directories from the repository's root. Only a session on
 * this machine that holds an open task is asked about. */
export let editing = async (
  graph: Graph,
  git: Run,
  { path, common, repository }: Asked,
  paths: string[],
  report?: LandOps['report'],
): Promise<Editor[]> => {
  if (!paths.length) return []
  if (!['task', 'claim', 'home'].every((c) => graph.vocab.comp(c))) return []
  let tasks = await graph.read(
    line`.task&.claim&!completed&!cancelled&.claim.session.home.workspace.worktree.repository=${repository}&?claim&?doc`,
  )
  if (!tasks.length) return []
  let by = async (ids: unknown[], name: string) =>
    new Map(
      (await graph.get([...new Set(ids.map(String))], [name]))
        .map((b) => [b.entity.eid, b]),
    )
  let holder = (task: Bundle) => String(comp(task, 'claim')?.session)
  let sessions = await by(tasks.map(holder), 'home')
  let placed = (id: string) => String(comp(sessions.get(id), 'home')?.workspace)
  let places = await by([...sessions.keys()].map(placed), 'workspace')
  let rootOf = (task: Bundle) =>
    String(comp(places.get(placed(holder(task))), 'workspace')?.root ?? '')
  // The common directory's HEAD is the base every checkout lands onto.
  let base = await git(['rev-parse', 'HEAD'], common)
  if (!base.ok) throw new Error(`git rev-parse HEAD: ${base.err.trim()}`)
  let edits = new Map<string, string[]>()
  let roots = [...new Set(tasks.map(rootOf))].filter((r) => r && r != path)
  await each(roots, async (root) => {
    let diff = await git([
      '--no-optional-locks',
      '--literal-pathspecs',
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      '--merge-base',
      base.out.trim(),
      '--',
      ...paths,
    ], root)
    if (diff.ok) edits.set(root, diff.out.split('\0').filter(Boolean))
    // A claim can outlive its checkout, and a removal takes a checkout apart
    // while it is asked: one that Git still reads should have answered.
    else if (await readable(root)) {
      await report?.(new Error(`git diff in ${root}: ${diff.err.trim()}`), {
        tags: { step: 'editing' },
      })
    }
  })
  return tasks.flatMap((task) => {
    let files = edits.get(rootOf(task)) ?? []
    let session = sessions.get(holder(task))
    return files.length && session ? [{ session, task, files }] : []
  })
}

let SHOWN = 5

/** One line for each: the session, its task and the files. */
export let editingLines = (graph: Graph, editors: Editor[]): string[] => {
  let id = human(graph.vocab)
  return editors.map(({ session, task, files }) => {
    let title = comp(task, 'doc')?.title
    let more = files.length - SHOWN
    return `- ${id(session)} on ${id(task)}${title ? ` ${title}` : ''}: ${
      files.slice(0, SHOWN).join(', ')
    }${more > 0 ? ` and ${more} more` : ''}`
  })
}
