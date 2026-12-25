import type { Bundle, Comp, Graph } from '@yaks/graph'
import { short } from '@yaks/id'
import { line } from '@yaks/query'
import { helping } from '@yaks/session'
import { passes, worded } from '@yaks/session/turn'
import { readyTasks } from './operator-tasks.ts'

let words = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim()

// A row whose words are all here (`whole`) carries no link: a turn opens what
// it is given a link to, and would only read the same words again. A link is
// the short handle: a model copying whole eids can join two into one.
let section = (
  title: string,
  rows: Bundle[],
  fallback = '',
  whole = false,
) => {
  let items = rows.map((row) => {
    let doc = row.doc as Comp | undefined
    let content = row.content as Comp | undefined
    let summary = words(doc?.title || doc?.body || content?.body || fallback)
    let cut = summary.length > 160
    let text = cut ? summary.slice(0, 159) + '…' : summary
    return whole && !cut
      ? `- ${text}`
      : `- ${text} [Source](${short(row.entity.eid)})`
  })
  return items.length ? [title, ...items].join('\n') : ''
}

// The newest replies that said something: a blank line between tool calls and
// a reply that only listened (@yaks/session/turn `passes`) are no action.
let acted = (rows: Bundle[]) =>
  rows.flatMap((row) => {
    let body = worded(String((row.content as Comp | undefined)?.body ?? ''))
    return body.trim() && !passes(body) ? [{ ...row, content: { body } }] : []
  }).slice(0, 3)

/** The current work a background turn needs, read through the receiving
 * person's own graph. The transcript and its reports remain available by id.
 * `about` names what the turn's own input already tells of, left out here. */
export let standingBrief = async (
  g: Pick<Graph, 'read' | 'get' | 'vocab'>,
  who: { person: string; session: string },
  store: Pick<Graph, 'read' | 'get' | 'vocab'> = g,
  about: Set<string> = new Set(),
): Promise<string> => {
  let { person, session } = who
  let [goals, talks, older, decisions, helpers, actions, tasks] = await Promise
    .all([
      g.vocab.comp('goal')
        ? g.read('.goal&.fields=doc.title,doc.body&.order=-created.at&.limit=3')
        : [],
      // Asked in each form apart: one line taking either reads every session.
      g.read(
        line`.works_for.person=${person}&.main_conversation&.session&.fields=doc.title,updated.at&.order=-updated.at&.limit=3`,
      ),
      g.read(
        line`.operator_session.person=${person}&.operator_session.conversation=true&.session&.fields=doc.title,updated.at&.order=-updated.at&.limit=3`,
      ),
      g.read(
        line`.decision&.filed.assignee=${person}&.task.status=open,wip&!decided&.fields=doc.title,doc.body&.order=queue&.limit=3`,
      ),
      helping(g, session, 3, store),
      g.read(
        line`.entry.session=${session}&.output&!notice&.content&.fields=content.body&.order=-entry.seq&.limit=20`,
      ),
      readyTasks(store, g),
    ])
  let at = (b: Bundle) => String((b.updated as Comp | undefined)?.at ?? '')
  let threads = [...talks, ...older].filter((b) => b.entity.eid != session)
    .sort((a, b) => at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0).slice(0, 3)
  return [
    'Standing brief. Work from the new inputs. The records below are background. Open one with activity_read only when the new input cannot be acted on without it. Send an update only when the person needs to act or asked to hear.',
    section(
      'Open space tasks. Follow up where the new input lets you make progress.',
      tasks.filter((b) => !about.has(b.entity.eid)).slice(0, 5),
      'Task',
    ),
    section('Goals', goals, 'Standing goal'),
    section('Conversations', threads, 'Operator conversation'),
    section('Pending decisions', decisions, 'Decision'),
    section('Pending helpers', helpers, 'Helper'),
    section('Recent actions', acted(actions), '', true),
  ].filter(Boolean).join('\n\n')
}
