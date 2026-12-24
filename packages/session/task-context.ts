// A checkpoint freezes claimed task specifications. Later edits and claim
// changes are appended as context, never rewritten into the cached prefix.

import type { Bundle, Comp } from '@yaks/graph'
import { type Item, message } from '@yaks/model'

export type Tasks = Record<string, { title?: string; body?: string }>

export let snapshot = (rows: Bundle[]): Tasks =>
  Object.fromEntries(
    rows.toSorted((a, b) => a.entity.eid.localeCompare(b.entity.eid)).map(
      (b) => {
        let doc = b.doc as Comp | undefined
        return [b.entity.eid, {
          ...doc?.title == null ? {} : { title: String(doc.title) },
          ...doc?.body == null ? {} : { body: String(doc.body) },
        }]
      },
    ),
  )

export let spec = (doc: Tasks[string]): string =>
  [doc.title, doc.body].filter((v) => v != null).join('\n\n')

export let items = (tasks: Tasks): Item[] =>
  Object.entries(tasks).map(([eid, doc]) =>
    message({
      kind: 'instruction',
      text: 'Claimed task ' + eid + '\n' + spec(doc),
    }, 'the system (claimed task specification)')
  )

/** The task set this session was last told it holds: its own newest notice
 * since the checkpoint, else the checkpoint's set when this session wrote it.
 * A notice another session wrote says what that session held, never this one. */
export let admitted = (
  entries: Bundle[],
  checkpoint: Bundle,
  session: string,
): Tasks => {
  let mine = (b: Bundle) => (b.entry as Comp | undefined)?.session == session
  let later = entries.filter((b) =>
    mine(b) &&
    (b.task_context as Comp | undefined)?.checkpoint == checkpoint.entity.eid
  ).at(-1)
  let told = later?.task_context ??
    (mine(checkpoint) ? checkpoint.checkpoint : undefined)
  return ((told ?? {}) as Comp).tasks as Tasks ?? {}
}

/** New or edited specs in full, releases as explicit context corrections. */
export let changes = (before: Tasks, after: Tasks): string =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    .flatMap((eid) =>
      JSON.stringify(before[eid]) == JSON.stringify(after[eid])
        ? []
        : after[eid]
        ? ['Claimed task ' + eid + '\n' + spec(after[eid])]
        : ['Released task ' + eid + ': no longer claimed by this session.']
    ).join('\n\n')
