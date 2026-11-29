import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'

let words = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim()

let section = (title: string, rows: Bundle[], fallback: string) => {
  let items = rows.map((row) => {
    let doc = row.doc as Comp | undefined
    let content = row.content as Comp | undefined
    let summary = words(doc?.title || doc?.body || content?.body || fallback)
    let text = summary.length > 160 ? summary.slice(0, 159) + '…' : summary
    return `- ${text} [Source](#${row.entity.eid})`
  })
  return items.length ? [title, ...items].join('\n') : ''
}

/** The current work a background turn needs, read through the receiving
 * person's own graph. The transcript and its reports remain available by id. */
export let standingBrief = async (
  g: Pick<Graph, 'read' | 'vocab'>,
  visible: Pick<Graph, 'get'>,
  who: { person: string; session: string },
) => {
  let { person, session } = who
  // Find candidates by index. Apply visibility when reading their words, so
  // the computed session status does not embed the policy in its joins.
  let groups = await Promise.all([
    g.vocab.comp('goal')
      ? g.read('.goal&.fields=entity.eid&.order=-created.at&.limit=12')
      : [],
    g.read(
      line`.operator_session.person=${person}&.operator_session.conversation=true&.session&.fields=entity.eid&.order=-updated.at&.limit=3`,
    ),
    g.read(
      line`.decision&.filed.assignee=${person}&!decided&!cancelled&.fields=entity.eid&.order=-created.at&.limit=3`,
    ),
    g.read(
      line`.spawned.parent=${session}&.session.status=pending,running,queued&.fields=entity.eid&.order=-created.at&.limit=3`,
    ),
    g.read(
      line`.entry.session=${session}&.output&!notice&.content&.fields=entity.eid&.order=-entry.seq&.limit=3`,
    ),
  ])
  let ids = [...new Set(groups.flat().map((row) => row.entity.eid))]
  let known = new Map(
    (ids.length ? await visible.get(ids, ['doc', 'content']) : [])
      .map((row) => [row.entity.eid, row]),
  )
  let [goals, threads, decisions, helpers, actions] = groups.map((group) =>
    group.flatMap((row) => known.get(row.entity.eid) ?? []).slice(0, 3)
  )
  return [
    'Standing brief. Work from the new inputs. The records below are source material. Open a source for its full context. Send an update only when the person needs to act or asked to hear.',
    section('Goals', goals, 'Standing goal'),
    section('Conversations', threads, 'Operator conversation'),
    section('Pending decisions', decisions, 'Decision'),
    section('Pending helpers', helpers, 'Helper'),
    section('Recent actions', actions, 'Earlier answer'),
  ].filter(Boolean).join('\n\n')
}
