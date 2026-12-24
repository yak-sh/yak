// A session says which lines of its own context it no longer needs, by the
// ids it knows them by: a finished call with every answer to it (an old
// screenshot, a long listing it has read), or a worker's report. It marks them
// `droppable{}`, and does not choose the moment: the runner archives them where
// a drop costs least, as it does what a session that drops has replied past
// (./dropping.ts `drop`). The model states the intent; the runner picks the
// moment. The row stays, readable by its id, and the person's words, the
// model's own replies and a call still running are never among them.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { and, eq, fields, list, or } from '@yaks/query'
import { type Tool, type ToolContext, ToolError } from './react.ts'
import { checkpointOf, report, summarized } from './pruning.ts'
import { seqOf } from './state.ts'
import { speaking } from './who.ts'

// The call a line answers, where it answers one.
let callOf = (b: Bundle): string | undefined => {
  let call = ((b.result ?? b.tool_progress) as Comp | undefined)?.call
  return call == null ? undefined : String(call)
}

let LOOKS = [
  'entry',
  'call.id',
  'result.call',
  'tool_progress.call',
  'delivery',
  'attention',
  'archived',
  'droppable',
]

let LATER =
  'They leave your context at the next moment that costs no extra cache.'

let ids = (bs: Bundle[]) => bs.map((b) => b.entity.eid)

/** The model-facing `drop`: `droppable{}` on the caller's own lines it names.
 * Answers what it marked, the line each marked result is read again by, and
 * why any other id stays. */
export let dropTool = (g: Graph): Tool => ({
  name: 'drop',
  description:
    "Say which lines of your context you no longer need, and they leave it at the next moment that costs no extra cache: a finished tool call with its result (a screenshot or a long answer you have finished with), named by the call's id, or a worker's report by its line id. They stay in your context until then. The line stays in the graph, and a dropped result is read again with result_query by the line id this answers. A person's words, your own replies and calls still running stay.",
  parameters: {
    type: 'object',
    properties: {
      ids: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        description: 'call ids, or line ids',
      },
    },
    required: ['ids'],
  },
  run: async (args, context?: ToolContext) => {
    if (!context) throw new ToolError('caller', 'drop requires a caller')
    let { session } = context
    let named = Array.isArray(args.ids)
      ? [...new Set(args.ids.map(String))]
      : []
    if (!named.length) throw new ToolError('ids', 'name at least one id')
    // What decides whether a line drops, and none of its words.
    let looks = fields(
      ...LOOKS.filter((f) => g.vocab.comp(f.split('.')[0])),
    )
    let own = (...p: Parameters<typeof or>) =>
      g.read(and(eq('entry.session', session), or(...p), looks))
    let found = await own(
      eq('entity.eid', list(...named)),
      ...g.vocab.comp('call') ? [eq('call.id', list(...named))] : [],
    )
    // Each id's line: a call named by the id it carries, else the line itself.
    let byName = new Map<string, Bundle>()
    for (let b of found) {
      let call = b.call as Comp | undefined
      if (call?.id != null) byName.set(String(call.id), b)
      byName.set(b.entity.eid, b)
    }
    // A named answer drops with its call, and a call with all its answers.
    let calls = new Map<Eid, string>()
    let reports = new Map<Eid, string>()
    let kept: string[] = []
    let behind = checkpointOf(await context.entries())
    let bound = behind ? summarized(behind) : 0
    for (let id of named) {
      let b = byName.get(id)
      let why = !b
        ? 'not a line of this session'
        : !b.call && !callOf(b) && !report(b)
        ? "a person's words and your replies stay"
        : b.archived || b.droppable
        ? 'already dropped'
        : seqOf(b) <= bound
        ? 'already summarized'
        : ''
      if (why) kept.push(`${id} (${why})`)
      else if (b!.call) calls.set(b!.entity.eid, id)
      else if (callOf(b!)) calls.set(callOf(b!)!, id)
      else reports.set(b!.entity.eid, id)
    }
    let answers = calls.size
      ? await own(
        eq('result.call', list(...calls.keys())),
        ...g.vocab.comp('tool_progress')
          ? [eq('tool_progress.call', list(...calls.keys()))]
          : [],
      )
      : []
    let callRows = calls.size
      ? await g.get([...calls.keys()], ['entry', 'call'])
      : []
    let gone: Bundle[] = [], said: string[] = []
    for (let call of callRows) {
      let id = calls.get(call.entity.eid)!
      let to = answers.filter((a) => callOf(a) == call.entity.eid)
      let result = to.find((a) => a.result)
      if (!result) {
        kept.push(`${id} (still running)`)
        continue
      }
      gone.push(call, ...to)
      said.push(`${id} (its result is line ${result.entity.eid})`)
    }
    gone.push(...await g.get([...reports.keys()], ['entry']))
    if (!gone.length) {
      throw new ToolError('drop', 'nothing dropped: ' + kept.join(', '))
    }
    let $actor = await speaking(g, { entity: { eid: session } })
    await g.apply(
      ids(gone).map((eid) => ({
        entity: { eid },
        droppable: {},
        $actor,
      })),
      { trusted: true },
    )
    return [
      `Dropping ${[...said, ...reports.values()].join(', ')}. ${LATER}`,
      ...kept.length ? ['Not dropped: ' + kept.join(', ') + '.'] : [],
    ].join('\n')
  },
})
