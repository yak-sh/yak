// A session replaces a stretch of its own context with its own summary of it.
// The summary is the `summarize` call's own words: the call stays where the
// model made it, and each line it stands in for is marked `droppable{}` and
// `summarized{call}`, so the runner archives them where a drop costs least,
// as it does what `drop` marks (./drop.ts). `expand` reads them back as its
// result, leaving the cached prefix as it is.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { type Tool, type ToolContext, ToolError } from './react.ts'
import { checkpointOf, summarized } from './pruning.ts'
import { kindOf, ordered, seqOf, textOf } from './state.ts'
import { speaking } from './who.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// The call a line answers, where it answers one.
let callOf = (b: Bundle): string | undefined => {
  let call = (comp(b, 'result') ?? comp(b, 'tool_progress'))?.call
  return call == null ? undefined : String(call)
}

// The kinds of line a model reads and a summary can stand in for.
let LINES = ['input', 'output', 'call', 'result', 'reasoning']

let mine = (b: Bundle, session: Eid) => comp(b, 'entry')?.session == session

// A line the model reads, of this session, not instructions it was given.
let line = (b: Bundle, session: Eid) =>
  mine(b, session) && LINES.includes(kindOf(b) ?? '') && !b.prompt &&
  !b.checkpoint && !b.task_context && !b.tool_context && !b.read_context

// The line an id names: a call by the id it carries, else the line itself.
let named = (entries: Bundle[], session: Eid, id: string) =>
  entries.find((b) =>
    mine(b, session) &&
    (b.entity.eid == id || String(comp(b, 'call')?.id ?? '') == id)
  )

/** The lines from `from` through `through` that a summary stands in for, and
 * the calls it leaves because they still run. Every line between them that
 * the session reads, its own, after the summary in force and not yet
 * dropped; a call goes with every answer to it, whichever end of the range
 * holds it. */
export let stretch = (
  entries: Bundle[],
  session: Eid,
  from: number,
  through: number,
): { lines: Bundle[]; running: Bundle[] } => {
  let behind = checkpointOf(entries)
  let bound = behind ? summarized(behind) : 0
  let open = (b: Bundle) =>
    line(b, session) && !b.archived && !b.droppable && seqOf(b) > bound
  let inside = entries.filter((b) =>
    open(b) && seqOf(b) >= from && seqOf(b) <= through
  )
  let calls = new Set(
    inside.flatMap((b) => b.call ? [b.entity.eid] : callOf(b) ?? []),
  )
  let answers = (call: string) => entries.filter((b) => callOf(b) == call)
  let running = entries.filter((b) =>
    calls.has(b.entity.eid) && !answers(b.entity.eid).some((a) => a.result)
  )
  let stays = new Set(running.map((b) => b.entity.eid))
  let lines = ordered(entries).filter((b) =>
    open(b) &&
    (b.call
      ? calls.has(b.entity.eid) && !stays.has(b.entity.eid)
      : callOf(b)
      ? calls.has(callOf(b)!) && !stays.has(callOf(b)!)
      : inside.includes(b))
  )
  return { lines, running }
}

/** The model-facing `summarize`: `droppable{}` and `summarized{call}` on
 * each of the caller's own lines from one id through another, naming this
 * call, whose `summary` stands in for them once they leave. */
export let summarizeTool = (g: Graph): Tool => ({
  name: 'summarize',
  description:
    "Replace a stretch of your context with your own summary of it: every line from `from` through `through`, the person's words, your replies, and calls with their results alike. Name each end by a call's id, as each result names it; without `from`, the stretch starts at the oldest line you still have, and without `through`, it runs through your newest finished call. The lines leave your context at the next moment that costs no extra cache, and this call, holding your summary, stays where you made it. Write the summary to work from: what was asked, decided and found, and any id or detail you may need again. `expand` with this call's id reads the lines again.",
  parameters: {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'a call id, or a line id' },
      through: { type: 'string', description: 'a call id, or a line id' },
      summary: {
        type: 'string',
        description: 'what stands in for the lines',
      },
    },
    required: ['summary'],
  },
  run: async (args, context?: ToolContext) => {
    if (!context) throw new ToolError('caller', 'summarize requires a caller')
    let { session, call } = context
    let entries = await context.entries()
    let summary = String(args.summary ?? '').trim()
    if (!summary) throw new ToolError('summary', 'write the summary')
    let end = (id: unknown, field: string) => {
      let b = named(entries, session, String(id))
      if (!b) throw new ToolError(field, `${id} is not a line of this session`)
      return seqOf(b)
    }
    let behind = checkpointOf(entries)
    let first = args.from == null
      ? (behind ? summarized(behind) : 0) + 1
      : end(args.from, 'from')
    let last = args.through == null
      ? Math.max(0, ...entries.filter((b) => line(b, session)).map(seqOf))
      : end(args.through, 'through')
    if (first > last) {
      throw new ToolError('from', '`from` comes after `through`')
    }
    let { lines, running: open } = stretch(entries, session, first, last)
    // This call runs as it is made, and goes unsaid.
    let running = open.filter((b) => b.entity.eid != call.entity.eid)
    if (!lines.length) {
      throw new ToolError(
        'through',
        'nothing to summarize there: those lines are gone, already summarized or still running',
      )
    }
    let $actor = await speaking(g, { entity: { eid: session } })
    await g.apply(
      lines.map((b) => ({
        entity: { eid: b.entity.eid },
        droppable: {},
        summarized: { call: call.entity.eid },
        $actor,
      })),
      { trusted: true },
    )
    let id = String(comp(call, 'call')?.id ?? call.entity.eid)
    return [
      `Summarizing ${lines.length} lines. They leave your context at the next moment that costs no extra cache; expand ${id} reads them again.`,
      ...running.length
        ? [
          'Still running, so kept: ' +
          running.map((b) => comp(b, 'call')?.id ?? b.entity.eid).join(', ') +
          '.',
        ]
        : [],
    ].join('\n')
  },
})

// A line as `expand` gives it back: who said it, then what.
let said = (b: Bundle, names: Map<string, string>): string => {
  let kind = kindOf(b)
  let c = comp(b, 'call')
  if (kind == 'call') {
    let args = c?.args == null ? textOf(b) : JSON.stringify(c.args)
    return `You called ${c?.name ?? 'a tool'} (${
      c?.id ?? b.entity.eid
    }): ${args}`
  }
  if (kind == 'result') {
    let value = comp(b, 'result')?.value
    let text = textOf(b) ||
      (value === undefined ? '' : JSON.stringify(value))
    return `${names.get(callOf(b)!) ?? 'The call'} answered: ${text}`
  }
  let from = comp(b, 'entry')?.from
  if (kind == 'output') return `You said: ${textOf(b)}`
  if (kind == 'reasoning') return `You thought: ${textOf(b)}`
  return `${typeof from == 'string' && from ? from : 'Said to you'}: ${
    textOf(b)
  }`
}

/** The model-facing `expand`: the lines a `summarize` call stood in for, as
 * they were said, read back as this call's result. */
export let expandTool = (): Tool => ({
  name: 'expand',
  description:
    'Read again the lines one of your summaries stands in for, named by its summarize call id. They come back as this answer, in the order they were said; your context before it is left as it is.',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string', description: 'a summarize call id' } },
    required: ['id'],
  },
  readOnly: true,
  run: async (args, context?: ToolContext) => {
    if (!context) throw new ToolError('caller', 'expand requires a caller')
    let { session } = context
    let entries = await context.entries()
    let call = named(entries, session, String(args.id))
    if (!call?.call) {
      throw new ToolError('id', `${args.id} is not a call of this session`)
    }
    let lines = entries.filter((b) =>
      comp(b, 'summarized')?.call == call.entity.eid
    )
    if (!lines.length) {
      throw new ToolError('id', `${args.id} summarized nothing`)
    }
    let names = new Map(
      entries.filter((b) => b.call).map((b) => [
        b.entity.eid,
        `${comp(b, 'call')?.name ?? 'The call'} (${
          comp(b, 'call')?.id ?? b.entity.eid
        })`,
      ]),
    )
    return ordered(lines).map((b) => said(b, names)).join('\n\n')
  },
})
