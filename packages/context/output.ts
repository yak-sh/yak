/** Model-facing views of complete tool results. Programs keep their full answers. */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { snapshot } from './mod.ts'
import { derivedEid } from '@yaks/graph/identity'
import { resultBytes, resultSummary } from './result.ts'
import { trim } from './trim.ts'
import { expiredNote } from '@yaks/tools/expired'

export const OUTPUT_LIMIT = 16_384

/** The most bytes of plain text (a command's output, a file) sent whole: a
 * result is sent again with every later request, so a long one costs most
 * after it is read. */
export const TEXT_LIMIT = 12_000

/** The characters a longer text is trimmed to ({@link trim}). */
export const TEXT_SHOWN = 4_000
export type KeepOutput = (value: unknown, source: Bundle) => Promise<unknown>

/** JSON answers retain their structure; ordinary tool prose remains text. */
export let outputValue = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

// A result's `result` with its value, read by name where the line was read
// without it.
let valued = async (g: Graph, entry: Bundle): Promise<Comp> => {
  let result = entry.result as Comp | undefined
  if (!result || 'value' in result) return result ?? {}
  let [row] = await g.get([entry.entity.eid], ['result'])
  return (row?.result as Comp | undefined) ?? result
}

/** A result line's complete text, as a kept copy holds it: its value where the
 * tool answered one (`result{value}`, or `output{value}` before it lands), else
 * its words. */
export let outputBody = (entry: Bundle): string => {
  let gone = expiredNote(entry)
  if (gone) return gone
  let text = String((entry.content as Comp | undefined)?.body ?? '')
  let kept = (entry.result as Comp | undefined)?.value ??
    (entry.output as Comp | undefined)?.value
  let value = kept ?? outputValue(text)
  return typeof value == 'string'
    ? value
    : kept == null
    ? text
    : JSON.stringify(value)
}

/** Whether the graph holds the kept copy `id`, asked without its text. An id is
 * derived from its text's hash, so a copy found is the copy wanted. Every
 * request words its results again, and writing or comparing each one's text
 * loaded all of them each time (bug 1e43f434). */
export let keeps = async (g: Graph, id: string): Promise<boolean> =>
  (await g.read(
    line`.entity.eid=${id}&.context_output&.fields=context_output.revision`,
  )).length > 0

/** A result as the model reads it: whole within `limit`, else a summary naming
 * the complete copy kept in the graph. Plain text past {@link TEXT_LIMIT} is
 * shown by its start, its end and its failing lines. The source entry remains
 * unchanged. Hosts may supply a scoped snapshot store. */
export const outputView = async (
  g: Graph,
  entry: Bundle,
  limit = OUTPUT_LIMIT,
  keep?: KeepOutput,
): Promise<string> => {
  if (!Number.isSafeInteger(limit) || limit < 512) {
    throw new Error('output limit must be an integer >= 512')
  }
  let gone = expiredNote(entry)
  if (gone) return gone
  let text = String((entry.content as Comp | undefined)?.body ?? '')
  // The model receives the tool's prose. A concise view (search hits, for
  // example) stays useful even when its backing rows carry large bodies, so
  // the value is read only where there is no prose or too much of it: a
  // transcript is read without its results' values (@yaks/session `reach`).
  let size = new TextEncoder().encode(text).length
  let fits = size <= limit
  let long = !keep && size > TEXT_LIMIT
  if (fits && !long && text.length > 0) return text
  // A result keeps its tool's answer as data in `result{value}`; an answer
  // not yet landed carries it in `output{value}`.
  let whole = { ...entry, result: await valued(g, entry) }
  let kept = whole.result.value ?? (entry.output as Comp | undefined)?.value
  let value = kept ?? outputValue(text)
  let prose = !keep && typeof value == 'string'
  if (fits && !(long && prose) && (text || resultBytes(value) <= limit)) {
    return text
  }
  if (keep) return JSON.stringify(await keep(value, entry))
  // Rows a graph tool answered are read as the words it drew them in, and
  // their kept copy is the rows, for `result_query`.
  let rows = !!text && Array.isArray((value as Comp | null)?.result)
  let body = outputBody(whole)
  let revision = (await snapshot(body, entry.entity.eid)).revision
  let handle = derivedEid('output:' + entry.entity.eid + ':' + revision)
  if (!await keeps(g, handle)) {
    await g.apply([{
      entity: { eid: handle },
      context_output: { source: entry.entity.eid, revision, body },
    }], { trusted: true })
  }
  if (prose) {
    let shown = trim(value as string, Math.min(limit, TEXT_SHOWN))
    return `[${shown.lines} lines, ${size || resultBytes(value)} bytes, too ` +
      `long to send whole. All of it is kept as ${handle}: read more with ` +
      `graph_value_read or graph_value_search (entity=${handle}, ` +
      `component=context_output, property=body), or result_query.]\n` +
      shown.text
  }
  if (rows) {
    let shown = trim(text, Math.min(limit, TEXT_SHOWN))
    return `[${shown.lines} lines, ${size} bytes, too long to send whole. ` +
      `Its rows are kept as ${handle}: read them with result_query, such as ` +
      `.result[0].doc.body, or ask for fewer rows or fields.]\n` +
      shown.text
  }
  let summary = resultSummary(handle, value)
  summary.message =
    'The complete result is kept in the graph. Use result_query({id, query}) with jq syntax, or graph_value_read and graph_value_search with entity=id, component=context_output, property=body. The preview is abbreviated.'
  return JSON.stringify({ ...summary, revision })
}
