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
  who: { person: string; session: string },
) => {
  let { person, session } = who
  let [goals, threads, decisions, helpers, actions] = await Promise.all([
    g.vocab.comp('goal')
      ? g.read('.goal&.fields=doc.title,doc.body&.order=-created.at&.limit=3')
      : [],
    g.read(
      line`.operator_session.person=${person}&.operator_session.conversation=true&.session&.fields=doc.title&.order=-updated.at&.limit=3`,
    ),
    g.read(
      line`.decision&.filed.assignee=${person}&!decided&!cancelled&.fields=doc.title,doc.body&.order=-created.at&.limit=3`,
    ),
    g.read(
      line`.spawned.parent=${session}&.session.status=pending,running,queued&.fields=doc.title&.order=-created.at&.limit=3`,
    ),
    g.read(
      line`.entry.session=${session}&.output&!notice&.content&.fields=content.body&.order=-entry.seq&.limit=3`,
    ),
  ])
  return [
    'Standing brief. Work from the new inputs. The records below are source material. Use activity_read to open a source. Send an update only when the person needs to act or asked to hear.',
    section('Goals', goals, 'Standing goal'),
    section('Conversations', threads, 'Operator conversation'),
    section('Pending decisions', decisions, 'Decision'),
    section('Pending helpers', helpers, 'Helper'),
    section('Recent actions', actions, 'Earlier answer'),
  ].filter(Boolean).join('\n\n')
}

/** Give a space's Operator the evidence and tools for an app's reported break. */
export let recoveryBrief = ({ app, space, message, at, version, file, error }: {
  app: string
  space: string
  message: string
  at: string
  version?: number | null
  file?: string
  error: string
}): string =>
  `Fix this error in ${app}: ${message}\n\nIt happened${at ? ` at ${at}` : ''}${
    version != null ? ` in version ${version}` : ''
  }. ` +
  (file
    ? `The browser reported that this file could not load: ${file}. `
    : '') +
  `Read error ${error} with app_errors. Find its cause in ${space}/${app}. ` +
  `Use app_versions to check what is live and verify what still affects visitors. ` +
  `If the current release is healthy, record that and keep it serving. ` +
  `If the app's files caused the break, decide whether to deploy a fix or use ` +
  `app_rollback to restore a known good version of the affected app. ` +
  `Verify what serves after your change. If yaks.app itself is at fault, ` +
  `report it with platform_bug, giving error ${error}, and leave the app as it is. ` +
  `Record your findings here, beside the break on the dashboard. ` +
  `Use notification_send once if the person has to act or the app still blocks their work. ` +
  `If they need to choose a fix, use decision_new.`
