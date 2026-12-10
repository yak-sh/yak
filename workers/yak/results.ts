import { snapshot } from '@yaks/context'
import type { Bundle, Graph, Tool } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { structured, texts } from '@yaks/tools/result'
import { imagesIn, valueIn } from '@yaks/tools/value'
import { refuse } from '@yaks/tools/arguments'
import {
  RESULT_MAX,
  type ResultSummary,
  resultSummary,
} from '@yaks/context/result'
export { RESULT_MAX, RESULT_SCHEMA } from '@yaks/context/result'

/** A snapshot names its call and reader; the graph holding it scopes its space. */
export let keepResult = async (
  g: Graph,
  value: unknown,
  source: Bundle,
  person: string,
): Promise<ResultSummary> => {
  let body = JSON.stringify(value) ?? 'null'
  let bytes = new TextEncoder().encode(body).length
  if (bytes > RESULT_MAX) {
    throw refuse('limit', 'Tool result exceeds the 32 MiB system safety bound.')
  }
  let { revision } = await snapshot(body, source.entity.eid)
  let id = derivedEid(
    'tool-result:' + person + ':' + source.entity.eid + ':' + revision,
  )
  await g.apply([{
    entity: { eid: id },
    context_output: {
      source: source.entity.eid,
      reader: person,
      revision,
      body,
    },
  }], { trusted: true })
  return resultSummary(id, value ?? null, bytes)
}

/**
 * The refusal of a kept result the scope read does not hold, naming `where`
 * it looked: a result is kept in the space (or app, or catalogue) of the call
 * that kept it, and code_mode's `results.read` reads only code_mode's own.
 * `found` is where else the caller's spaces were searched for it: the call
 * that reads it there, or null where none keeps it.
 *
 * ```ts
 * missingResult('the space acme').message
 * // 'That kept result is not in the space acme. A result is kept where the call that made it ran: call result_query with the space and app its summary names (or scope: "catalogue" for a public directory tool\'s), or run that call again.'
 * missingResult('the space acme', null).message
 * // 'That kept result is not in the space acme, nor in any other space of yours. Run the call that made it again for a new result.'
 * missingResult('the space acme', { space: 'work', id: 'r1', query: '.' }).message
 * // 'That kept result is not in the space acme: it is kept in the space work. Call result_query with {"space":"work","id":"r1","query":"."}.'
 * ```
 */
export let missingResult = (
  where = 'this scope',
  found?: Record<string, unknown> | null,
) =>
  refuse(
    'missing',
    found
      ? `That kept result is not in ${where}: it is kept in the space ` +
        `${found.space}. Call result_query with ${JSON.stringify(found)}.`
      : found === null
      ? `That kept result is not in ${where}, nor in any other space of ` +
        'yours. Run the call that made it again for a new result.'
      : `That kept result is not in ${where}. A result is kept where the ` +
        'call that made it ran: call result_query with the space and app its ' +
        'summary names (or scope: "catalogue" for a public directory ' +
        "tool's), or run that call again.",
  )

/** Whether `reader` keeps the result `id` in this graph: what a refusal asks
 * of each of the caller's spaces to say where a result is. */
export let holdsResult = async (g: Graph, id: string, reader: string) => {
  let [row] = await g.get([id], ['context_output'])
  return (row?.context_output as { reader?: string } | undefined)?.reader ==
    reader
}

// A call's id, as a code_mode receipt (`calls[].id`) names it, read as if it
// were a kept result's.
let receiptRead = () =>
  refuse(
    'arguments',
    "That id names a tool call (a code_mode receipt's calls[].id), not a " +
      'kept result. The call answered the script that made it: return what ' +
      'you need of that answer from the script. An answer too large to ' +
      'return whole came back as a summary, and its id reads it.',
  )

export let readResult = async (
  g: Graph,
  id: string,
  person: string,
): Promise<unknown> => {
  let [row] = await g.get([id], ['context_output', 'call'])
  let output = row?.context_output as
    | { reader?: string; body: string }
    | undefined
  // A public result scope cannot discover results kept for another reader.
  if (
    !output?.reader || person.startsWith('public:') && output.reader != person
  ) {
    let mine = !person.startsWith('public:')
    if (mine && !output && row?.call) throw receiptRead()
    throw missingResult()
  }
  if (output.reader != person) {
    throw refuse(
      'access',
      'That kept result belongs to another caller. Retry from the session ' +
        'that made it, using the same account.',
    )
  }
  return JSON.parse(output.body)
}

/** Custom values and accompanying content occupy separate fields so neither
 * can replace a property the tool's schema owns. */
export let resultValue = (
  answer: Bundle[],
  tool: Tool,
): Record<string, unknown> => {
  let value = structured(tool, answer)
  if (!tool.outputSchema) return value
  let images = imagesIn(answer)
  return {
    structuredContent: value,
    content: texts(answer, Infinity).map((text) => ({ type: 'text', text })),
    ...images.length ? { images } : {},
  }
}

/**
 * A kept result's answer as data again, as `resultValue` kept it: the value a
 * tool declares its answer by, or the one among the bundles it answered
 * (`output{value}`), or the value itself where the result was kept bare.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { keptValue, resultValue } from './results.ts'
 * let said = { entity: { eid: '$said' }, output: { value: { version: 2 } } }
 * let schema = { outputSchema: { type: 'object' } }
 * for (let tool of [{}, schema]) {
 *   assertEquals(keptValue(resultValue([said], tool as never)), { version: 2 })
 * }
 * assertEquals(keptValue({ version: 2 }), { version: 2 })
 * ```
 */
export let keptValue = (kept: unknown): Record<string, unknown> | undefined => {
  let v = kept as Record<string, unknown> | null | undefined
  let held = (v?.structuredContent ?? v) as Record<string, unknown> | null
  if (Array.isArray(held?.result)) return valueIn(held.result as Bundle[])
  return held && typeof held == 'object' ? held : undefined
}
