// Preserve a fixer's findings without copying its transcript or tracker reports.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { absent, and, eq, fields, limit, order, present } from '@yaks/query'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

export let findings = async (g: Graph, task: string, fixer: string) => {
  if (!g.vocab.comp('comment')) return {}
  let eid = derivedEid(`heal-findings|${task}|${fixer}`)
  let [saved] = await g.get([eid], ['doc'])
  if (saved?.doc) return { body: String(comp(saved, 'doc')?.body) }
  let [note] = g.vocab.prop('created', 'via')
    ? await g.read(and(
      eq('comment.target', task),
      eq('created.via', fixer),
      order('-created.at'),
      limit(1),
      fields('doc.body'),
    ))
    : []
  if (note?.doc) return { body: String(comp(note, 'doc')?.body) }
  if (!g.vocab.comp('output') || !g.vocab.comp('content')) return {}
  let [reply] = await g.read(and(
    eq('entry.session', fixer),
    present('output'),
    present('content'),
    ...['result', 'reasoning', 'notice', 'lines']
      .filter((c) => g.vocab.comp(c)).map((c) => absent(c)),
    order('-entry.seq'),
    limit(1),
    fields('content.body'),
  ))
  let text = String(comp(reply, 'content')?.body ?? '').trim()
  if (!text) return {}
  let body =
    `Last reply from fixer ${fixer}, whose patches are drafts until a lander lands them:\n\n` +
    text.slice(0, 4000).split('\n').map((s) => `> ${s}`).join('\n')
  let write: Bundle = {
    entity: { eid },
    comment: { target: task },
    doc: { body },
  }
  return { body, write }
}
