import { snapshot } from './mod.ts'
import type { Bundle, Graph, Tool } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { starting } from '@yaks/id/graph'
import { structured, texts } from '@yaks/tools/result'
import { imagesIn, valueIn } from '@yaks/tools/value'
import type { CallError } from '@yaks/tools/errors'
import { expiredNote } from '@yaks/tools/expired'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { keeps } from './output.ts'
import { RESULT_MAX, type ResultSummary, resultSummary } from './result.ts'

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
  if (!await keeps(g, id)) {
    await g.apply([{
      entity: { eid: id },
      context_output: {
        source: source.entity.eid,
        reader: person,
        revision,
        body,
      },
    }], { trusted: true })
  }
  return resultSummary(id, value ?? null, bytes)
}

/**
 * The refusal of a kept result the scope read does not hold, naming `where`
 * it looked: a result is kept in the space (or app, or catalogue) of the call
 * that kept it.
 * `found` is where else the caller's spaces were searched for it: the call
 * that reads it there, or null where none keeps it.
 *
 * ```ts
 * missingResult('the space acme').message
 * // 'That kept result is not in the space acme. A result is kept where the call that made it ran: call result_query with the space and app its summary names (or scope: "catalogue" for a public directory tool\'s), or run that call again.'
 * missingResult('the space acme', null).message
 * // 'That kept result is not in the space acme, nor in any other space of yours. Run the call that made it again for a new result.'
 * missingResult('the space acme', { space: 'work', id: 'r1', query: '.' }).message
 * // 'That kept result is not in the space acme: it is kept in the space work. Call result_query(space: "work", id: "r1", query: ".").'
 * ```
 */
export let missingResult = (
  where = 'this scope',
  found?: Record<string, unknown> | null,
): CallError =>
  refuse(
    'missing',
    found
      ? refusalWords(
        `That kept result is not in ${where}: it is kept in the space ${found.space}. Call `,
        commandRef('result_query', found),
        '.',
      )
      : found === null
      ? `That kept result is not in ${where}, nor in any other space of ` +
        'yours. Run the call that made it again for a new result.'
      : refusalWords(
        `That kept result is not in ${where}. A result is kept where the call that made it ran: call `,
        commandRef('result_query'),
        ' with the space and app its summary names (or scope: "catalogue" for a public directory ' +
          "tool's), or run that call again.",
      ),
  )

/** A miss inside an Operator, whose reads take no other scope: its own store is
 * the only place to look, so the id or the call is what there is to change. */
export let unheld = (id: string): CallError =>
  refuse(
    'missing',
    `No kept result here has the id ${id}. Copy the id from the summary that ` +
      'named it, or run the call that made it again.',
  )

/** Whether `reader` keeps the result `id` in this graph: what a refusal asks
 * of each of the caller's spaces to say where a result is. */
export let holdsResult = async (
  g: Graph,
  id: string,
  reader: string,
): Promise<boolean> => {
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

type Output = { reader?: string; body: string }

let bare = (id: string) =>
  id.replace(/^#/, '').replaceAll('-', '').toLowerCase()

// The reader's results whose ids start as `id` does. A model retypes a long id
// with a slip (`…6d6d…` for `…686d…`), and a short handle is an id's start.
let alike = async (g: Graph, id: string, reader: string) => {
  let hex = bare(id)
  if (!/^[0-9a-f]{8,}$/.test(hex)) return []
  let rows = await g.get(await starting(g, hex.slice(0, 8)), [
    'context_output',
    ...g.vocab.comp('expired') ? ['expired'] : [],
  ])
  return rows.filter((r) =>
    (r.context_output as Output | undefined)?.reader == reader
  )
}

// The result an id names none of exactly: the one it is the start of, or a
// refusal giving the ids that begin the same.
let near = async (g: Graph, id: string, reader: string) => {
  let found = await alike(g, id, reader)
  if (found.length == 1 && bare(found[0].entity.eid).startsWith(bare(id))) {
    return found[0]
  }
  if (found.length) {
    throw refuse(
      'arguments',
      `No kept result has the id ${id}. Kept here and starting the same: ` +
        `${found.map((r) => r.entity.eid).join(', ')}.`,
    )
  }
}

export let readResult = async (
  g: Graph,
  id: string,
  person: string,
): Promise<unknown> => {
  let marks = g.vocab.comp('expired') ? ['expired'] : []
  let [row] = await g.get([id], ['context_output', 'call', ...marks])
  let held = row?.context_output || row?.call ? row : await near(g, id, person)
  let output = held?.context_output as Output | undefined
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
  let gone = expiredNote(held!)
  if (gone) throw refuse('missing', gone)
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
 * import { keptValue, resultValue } from './kept-result.ts'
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
