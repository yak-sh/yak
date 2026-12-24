/**
 * Which session on a caller's own yak.sh made what a problem is about. A yak
 * CLI call leaves that session's id on what it writes (`yak_run`), so a
 * `platform_bug` report about it can go first to the agent that made it, who
 * knows whether it is its own test (@yaks/heal).
 *
 * @module
 */
import { addressed, type Bundle, type Comp, type Graph } from '@yaks/graph'
import { minted } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { workingOn } from '@yaks/session/changes'

/** What a report is about: its words, the conversation reporting it, and the
 * app it names. */
export type Reported = { text: string; session?: string; app?: string }

let prop = (b: Bundle | undefined, name: string, key: string) => {
  let value = (b?.[name] as Comp | undefined)?.[key]
  return typeof value == 'string' && value ? value : undefined
}

let ID = /\b(?:[TC]-\d+|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/gi

/// namedIn('T-12 and T-12, then C-3') -> ['T-12', 'C-3']
/// namedIn('nothing here') -> []
/** The tasks, comments and ids a report's words name. */
export let namedIn = (text: string): string[] => [
  ...new Set(text.match(ID) ?? []),
]

type Reads = Pick<Graph, 'get' | 'read' | 'address'>

// The run marked on the first of `eids` that has one, else on what each tells
// of or was written through: a knock's subject, a comment's task, the words
// of the conversation that filed a task.
let marked = async (
  g: Reads,
  eids: string[],
  deeper = true,
): Promise<string | undefined> => {
  if (!eids.length) return
  let found = await g.get(eids, ['yak_run', 'knock', 'comment', 'created'])
  let rows = new Map(found.map((b) => [b.entity.eid, b]))
  for (let eid of eids) {
    let run = prop(rows.get(eid), 'yak_run', 'id')
    if (run) return run
  }
  if (!deeper) return
  for (let eid of eids) {
    let row = rows.get(eid)
    let on = prop(row, 'knock', 'about') ?? prop(row, 'comment', 'target')
    let via = prop(row, 'created', 'via')
    let run = on && await marked(g, [on], false) || via && await spoken(g, via)
    if (run) return run
  }
}

let spoken = async (g: Reads, session: string) => {
  let [words] = await g.read(
    line`.entry.session=${session} .yak_run .order=-entry.seq .limit=1 .fields=yak_run.id`,
  )
  return prop(words, 'yak_run', 'id')
}

// The run behind the words a conversation is answering now. Older words are
// left out: an agent may have tested in a conversation a person talks in.
let answering = async (g: Reads, session: string) => {
  let [input] = await g.read(
    line`.entry.session=${session} .intake .order=-entry.seq .limit=1 .fields=yak_run.id,intake.item`,
  )
  let item = prop(input, 'intake', 'item')
  return prop(input, 'yak_run', 'id') ??
    (item ? await marked(g, [item]) : undefined)
}

/** The yak.sh session that made what `reported` is about, by its id there:
 * what the words name, then what the conversation is answering, then whoever
 * changed the app last within a day. None where no such session made it. */
export let makerOf = async (
  g: Reads,
  { text, session, app }: Reported,
  now: number,
): Promise<string | undefined> => {
  let named = (await addressed(g, namedIn(text))).filter(minted)
  let run = await marked(g, named) ??
    (session ? await answering(g, session) : undefined)
  if (run || !app) return run
  let [last] = await workingOn(g, app, now)
  return last && now - Date.parse(last.at) < DAY
    ? await marked(g, [last.session], false)
    : undefined
}

let DAY = 24 * 60 * 60 * 1000
