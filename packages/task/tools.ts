// What anybody may ask of a to-do list: the module a server imports as
// `@yaks/task/tools` — the implementations behind the declarations marked
// `tool: true` in ./vocab.json.
//
// They write components that are not this package's, and that is the point: a
// task with a title carries @yaks/doc's `doc`, and one filed in a portfolio
// carries @yaks/project's `filed`. A tool returns bundles, which are plain
// data, so naming a neighbour's component costs no import — and a server that
// composes neither package refuses the write, naming the component it does not
// know.
//
// There is no `task show`, no `task search` and no `task tree` here. Showing an
// entity whole is `graph_show`, and ranked text search is `search`; both are in
// @yaks/mcp's generic tier and work over any vocabulary at all, so a second
// name for either would be two implementations of one thing. task_new turns a
// compact plan into tasks and links in one transaction; graph_apply remains
// the door for arbitrary vocabulary.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { argsOf, personOf, TOLD, who } from '@yaks/graph/call'
import { human } from '@yaks/id'
import { reduced, withPerson } from '@yaks/graph/read'
import { answer, check, type Choice, shows, titled } from './decision.ts'
import { type Edit, edited, type Runs, type TextEdit } from '@yaks/graph/tools'
import { Arguments } from '@yaks/graph/errors'
import { ACCEPTED, accepted, decide } from './proposal.ts'
import type { Member } from '@yaks/reach'
import { sideBySide } from '@yaks/reach/side'
import { moving, unlanded } from './move.ts'
import {
  conjoin,
  type Line,
  line,
  listed as members,
  parse,
  whole,
} from '@yaks/query'
import { address } from '@yaks/chart/address'
import { burn, letter } from './burn.ts'
import { taskText } from './text.ts'
import { linking } from '@yaks/edge'
import { type Lending, requested, type Requesting } from './request.ts'

// Where the work is filed, as arguments. The two that name an entity arrive
// as eids: a person types `P-19`, and the runner resolves every argument the
// declaration marks `ref` before a tool sees it (@yaks/tools).
let PLACES = ['project', 'assignee', 'priority', 'domain'] as const

// The text a person reads, as arguments. An argument nobody passed is left out
// of the patch, so the stored title stays as it was instead of being blanked —
// writing `null` is what clears a property.
let picked = (
  args: Record<string, unknown>,
  keys: readonly string[],
): Comp | undefined => {
  let said = keys.filter((key) => Object.hasOwn(args, key))
  return said.length
    ? Object.fromEntries(said.map((key) => [key, args[key]]))
    : undefined
}

let filedIn = (args: Record<string, unknown>): Comp | undefined =>
  picked(args, PLACES)
let docIn = (args: Record<string, unknown>): Comp | undefined =>
  picked(args, ['title', 'body'])

/**
 * A status, as the marks that mean it. Nothing writes `task.status` — it is
 * computed from these — so moving a task means adding one mark and removing
 * the other, which is why finishing something records when and by whom instead
 * of overwriting a value.
 */
export let marked: Record<string, Record<string, Comp | null>> = {
  open: { started: null, completed: null, cancelled: null },
  wip: { started: {}, completed: null, cancelled: null },
  done: { completed: {}, cancelled: null },
  cancelled: { cancelled: {}, completed: null },
}

/**
 * The query a listing runs, with `.task` always part of it.
 *
 * The default is the open tasks but for proposals nobody accepted. A caller's own query is passed
 * through as typed and narrowed to tasks as a whole (`.a|.b` lists the tasks
 * that are either), and every task comes back whole (`*`): a listing shows
 * tasks, not the words it matched.
 */
let OPEN = `.task.status=open&${ACCEPTED}`

// A caller's own query, narrowed: `conjoin` groups it, and refuses one whose
// groups or quotes do not close, so it cannot reach past the narrowing.
export let listing = (query?: unknown, limit?: unknown): Line =>
  whole(conjoin(
    '.task',
    String(query ?? '').trim() || OPEN,
    limit == null ? '' : line`.limit=${Number(limit)}`,
    '*',
  ))

/** How many tasks a listing that names no limit answers. A task comes whole,
 * so thousands of them take seconds to read and nobody reads them. */
export let PAGE = 20

// What a query says of its own window or shape, which a listing leaves alone.
let WINDOWED = new Set(['limit', 'count', 'distinct', 'tally'])

// The tasks a call lists. One that names no limit is answered its first PAGE,
// newest first unless it says an order, and told how many more there are.
let listed = async (call: Bundle, graph: Graph): Promise<Bundle[]> => {
  let { query, limit, related_to } = argsOf(call)
  let said = String(query ?? '').trim()
  let subject = typeof related_to == 'string' && related_to
    ? line`(.entity.eid=${related_to}|.about[<=1]->${related_to})`
    : ''
  let asked = conjoin(
    subject,
    said || (subject ? '' : accepted(graph.vocab, '.task.status=open')),
  )
  let clauses = said ? parse(said).clauses : []
  // `me` is the person the call is for, whose eid differs from graph to graph.
  let person = personOf(call) ?? null
  let bound = (line: Line) =>
    /\bme\b/.test(said) ? withPerson(graph.vocab, parse(line), person) : line
  if (limit != null || clauses.some((c) => WINDOWED.has(c.kind))) {
    return await graph.read(bound(listing(asked, limit)))
  }
  let newest = graph.vocab.prop('created', 'at') &&
    !clauses.some((c) => c.kind == 'order')
  // Asked together: a full page is the ordinary case, and needs both.
  let [found, rows] = await Promise.all([
    graph.read(bound(
      listing(newest ? conjoin(asked, '.order=-created.at') : asked, PAGE),
    )),
    graph.rows(bound(whole(conjoin('.task', asked, '.count')))),
  ])
  let { count } = reduced('count', rows) as { count: number }
  if (count <= found.length) return found
  return [...found, {
    entity: { eid: '$said' },
    content: {
      body: `${found.length} of ${count} tasks. Give a limit for more, ` +
        'or a query to narrow them.',
    },
    output: { source: call.entity.eid },
  }]
}

type Args = Record<string, unknown>

// Why a task is cancelled, said with the status it explains. A reason written
// alone would create the `cancelled` mark, and so cancel a task nobody asked
// to cancel.
let reasoned = (args: Args): Record<string, Comp> => {
  if (!Object.hasOwn(args, 'reason')) return {}
  if (!args.status) {
    throw new Arguments(
      'A reason is why a task is cancelled: pass status cancelled with it',
    )
  }
  return args.status == 'cancelled'
    ? {
      cancelled: { reason: args.reason == null ? null : String(args.reason) },
    }
    : {}
}

let conditions = (args: Args): Record<string, Comp | null> => ({
  ...(Object.hasOwn(args, 'accept')
    ? { accept: args.accept == null ? null : { body: String(args.accept) } }
    : {}),
  ...(Object.hasOwn(args, 'blocked')
    ? { blocked: args.blocked == null ? null : { on: String(args.blocked) } }
    : {}),
  ...(Object.hasOwn(args, 'deadline')
    ? {
      deadline: args.deadline == null ? null : { on: String(args.deadline) },
    }
    : {}),
  ...(Object.hasOwn(args, 'low_risk')
    ? { low_risk: args.low_risk ? {} : null }
    : {}),
  ...reasoned(args),
})

let fields = (args: Args): Record<string, Comp | null> => {
  let doc = docIn(args)
  let filed = filedIn(args)
  return {
    ...(args.status ? marked[String(args.status)] : {}),
    ...(doc ? { doc } : {}),
    ...(filed ? { filed } : {}),
    ...conditions(args),
  }
}

/** A step: its title alone, or a task row without the links the chain makes. */
type Step = string | Args

/**
 * Steps as the plan rows that write them: one task per step, each later one
 * requiring the one before, the first requiring `after`, every one under
 * `parent`. A step takes `defaults` (where the work is filed) unless it says
 * otherwise. A chain is how work that is done in order is filed: a step that
 * can be completed in isolation is its own task, never a line in another's
 * body (M-112).
 */
let chain = (
  steps: Step[],
  defaults: Args,
  { parent, after = [] }: { parent?: unknown; after?: unknown[] },
): Args[] => {
  let ids = steps.map((_, i) => `$step-${i + 1}`)
  return steps.map((step, i) => ({
    ...picked(defaults, [...PLACES, 'from', 'proposed']),
    ...(typeof step == 'string' ? { title: step } : step),
    id: ids[i],
    ...(parent ? { parent } : {}),
    requires: i ? [ids[i - 1]] : after,
  }))
}

// `steps` as the rows they write. Given a title, the task it names is written
// with them and holds them; otherwise they go under `parent`, and the first
// takes the plan's `requires`.
let chained = (args: Args): Args => {
  let steps = args.steps as Step[] | undefined
  if (!steps) return args
  if (args.tasks) throw new Arguments('Pass steps or tasks, not both')
  let { steps: _, ...rest } = args
  if (typeof args.title != 'string') {
    return {
      tasks: chain(steps, rest, {
        parent: args.parent,
        after: args.requires as unknown[],
      }),
    }
  }
  return {
    tasks: [
      { ...rest, id: '$task' },
      ...chain(steps, rest, { parent: '$task' }),
    ],
  }
}

let plans = (args: Args): Bundle[] => {
  args = chained(args)
  let tasks = args.tasks as Args[] | undefined
  let rows = tasks ?? [args]
  let named = rows.flatMap((item) => item.id ? [String(item.id)] : [])
  let used = new Set(named)
  if (used.size != named.length) {
    throw new Arguments('Each task id must be distinct')
  }
  let fresh = (name: string): string => {
    while (used.has(name)) name += '-'
    used.add(name)
    return name
  }
  let ids = rows.map((item, i) =>
    String(item.id ?? fresh(tasks ? `$task-${i + 1}` : '$task'))
  )
  return rows.flatMap((item, i) => {
    let task = tasks ? { ...args, ...item } : item
    if (typeof task.title != 'string') {
      throw new Arguments('Supply title, or tasks with a title each')
    }
    let eid = ids[i]
    if (!eid.startsWith('$')) {
      throw new Arguments('A new task id must start with $')
    }
    let links = [
      ...(task.parent
        ? [{ from: String(task.parent), relation: 'contains', to: eid }]
        : []),
      ...((task.requires ?? []) as string[]).map((to) => ({
        from: eid,
        relation: 'requires',
        to,
      })),
    ]
    return [
      {
        entity: { eid },
        task: {},
        ...fields(task),
        ...(task.proposed ? { proposed: {} } : {}),
        doc: taskText(
          task.title,
          typeof task.body == 'string' ? task.body : undefined,
        ),
      },
      ...links.map((l, n) => link(l, fresh(`$task-link-${i}-${n}`))),
      ...linking(eid, 'cites', froms(task.from)),
    ]
  })
}

export { citeRequest, opened } from './request.ts'
export type { Kept, Lending, Requesting } from './request.ts'

/** The memories a caller says the work comes from (`from`): one or several. */
let froms = (v: unknown): string[] => (v == null ? [] : [v].flat()).map(String)

type Link = { from: string; relation: string; to: string }

/** A link as its own entity: an edge, and the relation it is. */
let link = ({ from, relation, to }: Link, eid: string): Bundle => ({
  entity: { eid },
  edge: { from, to },
  [relation]: {},
})

/** The `requires` links a task gains: from it to each prerequisite. */
let required = (task: Args): Link[] =>
  ((task.requires ?? []) as string[]).map((to) => ({
    from: String(task.task),
    relation: 'requires',
    to,
  }))

// Words for a caller who started tasks other sessions hold: which task, and who
// holds it. The write stands. A graph whose claims name no session has none.
let held = async (
  ids: string[],
  call: Bundle,
  graph: Graph,
): Promise<Bundle[]> => {
  if (!ids.length || !graph.vocab.prop('claim', 'session')) return []
  let holder = (b: Bundle) => (b.claim as Comp | undefined)?.session
  let mine = who(call)?.via
  let theirs = (await graph.get(ids, ['claim']))
    .filter((b) => holder(b) && holder(b) != mine)
  if (!theirs.length) return []
  let sessions = await graph.get(
    [...new Set(theirs.map((b) => String(holder(b))))],
    ['entity'],
  )
  let id = human(graph.vocab)
  let names = new Map(sessions.map((b) => [b.entity.eid, id(b)]))
  let named = (eid: string) => names.get(eid) ?? id({ entity: { eid } })
  return [{
    entity: { eid: TOLD },
    content: {
      body: theirs.map((b) =>
        `${id(b)} is claimed by another session, ${named(String(holder(b)))}.`
      ).join('\n'),
    },
    output: { source: call.entity.eid },
  }]
}

let updates = async (call: Bundle, graph: Graph): Promise<Bundle[]> => {
  let args: Args = argsOf(call)
  let items = args.updates as Args[] | undefined
  let rows = (items ?? [args]).map((item) => {
    let task = items ? { ...args, ...item } : item
    if (typeof task.task != 'string') {
      throw new Arguments('Supply task, or updates with a task each')
    }
    return task
  })
  let edits: Edit[] = rows.map((task) => {
    let set = Object.fromEntries(
      Object.entries(fields(task)).flatMap(([comp, value]) =>
        value == null || !Object.keys(value).length
          ? [[comp, value]]
          : Object.entries(value).map(([prop, v]) => [`${comp}.${prop}`, v])
      ),
    )
    // Moving a task takes it out of a snooze, where the graph has one.
    if (task.status && graph.vocab.comp('snoozed')) set.snoozed = null
    return {
      id: String(task.task),
      set,
      ...((Object.hasOwn(task, 'body') || task.edit) && task.was !== undefined
        ? { was: { 'doc.body': task.was as string | null } }
        : {}),
      ...(task.edit
        ? {
          text: [{
            was: task.was as string | null | undefined,
            ...(task.edit as TextEdit),
            path: 'doc.body',
          }],
        }
        : {}),
    }
  })
  let links = [
    ...rows.flatMap(required),
    ...rows.flatMap((task) =>
      froms(task.from).map((to) => ({
        from: String(task.task),
        relation: 'cites',
        to,
      }))
    ),
  ]
  return [
    ...await edited(graph, edits),
    ...links.map((l, n) => link(l, `$task-link-${n}`)),
    ...await held(
      rows.filter((t) => t.status == 'wip').map((t) => String(t.task)),
      call,
      graph,
    ),
  ]
}

// A decision on `args.question` and `args.choices`: asked, recommending
// `pick`, or, given `why`, already made by its writer, who took `pick`.
let decision = (args: Args, pick: unknown, why?: string): Bundle[] => {
  let asked = titled(String(args.question))
  let question = asked.title
  let body = [args.body, asked.body, why].map((s) => String(s ?? '').trim())
    .filter(Boolean).join('\n\n')
  let filed = filedIn(args)
  let choices = args.choices as (Choice & { shows?: string })[]
  let made: Bundle = {
    entity: { eid: '$decision' },
    task: {},
    doc: { title: question, ...(body ? { body } : {}) },
    decision: {
      question,
      choices: choices.map(({ label, description }) => ({
        label,
        description,
      })),
      recommended: pick,
    },
    ...(why == null ? {} : { decided: { choice: String(pick).trim() } }),
    ...(filed ? { filed } : {}),
  }
  check(made)
  let steps = args.steps as Step[] | undefined
  return [
    made,
    ...shows('$decision', choices),
    ...linking('$decision', 'cites', froms(args.from)),
    ...(steps?.length
      ? plans({ tasks: chain(steps, args, { after: ['$decision'] }) })
      : []),
  ]
}

// A call with its `request` as one more of the words its tasks come from, so
// every task it writes cites it: `run`'s rows, and the request's own after.
let citing = async (
  call: Bundle,
  graph: Graph,
  host: Lending,
  lent: Requesting,
  run: (call: Bundle) => Bundle[] | Promise<Bundle[]>,
): Promise<Bundle[]> => {
  let { from, rows } = await requested(call, graph, host, lent)
  let { request: _, ...args }: Args = argsOf(call)
  let made = await run({
    ...call,
    call: {
      ...call.call as Comp,
      args: from.length
        ? { ...args, from: [...froms(args.from), ...from] }
        : args,
    },
  })
  return [...made, ...rows]
}

// What a burn-down reads of a task, where the vocabulary has it.
let BURNED = [
  'created.at',
  'completed.at',
  'cancelled.at',
  'filed.assignee',
  'proposed.at',
  'decided.verdict',
  'decision.question',
]
let READ = 5000

type Read = (query: string) => Promise<Bundle[]>

// Every row a query matches, a page at a time.
let every = async (read: Read, query: string): Promise<Bundle[]> => {
  let out: Bundle[] = []
  for (;;) {
    let page = await read(conjoin(
      query,
      out.length ? `.after=${out.at(-1)!.entity.eid}` : '',
      `.limit=${READ}`,
    ))
    out.push(...page)
    if (page.length < READ) return out
  }
}

// The marks of the tasks that moved, read where they live now. What a task was
// filed under and whom it was assigned to are this graph's, as they stayed
// here. `silent` is told of a place that did not answer, and how many of the
// tasks are there.
let away = async (
  gone: Bundle[],
  remotes: Lending['remotes'],
  marks: (read: Read) => Promise<Bundle[]>,
  silent: (error: unknown, at: string, count: number) => void,
): Promise<Bundle[]> => {
  let places = new Map<string, Bundle[]>()
  for (let b of gone) {
    let { host, space, into } = b.moved as Comp
    let at = `${host}/${into ?? space}`
    let held = places.get(at)
    if (held) held.push(b)
    else places.set(at, [b])
  }
  let lists = await sideBySide(
    [...places].map(([at, held]) => ({
      at,
      rows: async () => {
        let { host, space, into } = held[0].moved as Comp
        let open = remotes?.[String(host)]
        if (!open) throw new Error(`no remote is lent for ${host}`)
        // By its entity, so a renamed space is still the one they went to.
        let { member } = await open(String(into ?? space))
        let here = new Map(held.map((b) => [b.entity.eid, b]))
        let rows = await marks(async (q) => await member.read(q) as Bundle[])
        return rows.flatMap((b) => {
          let was = here.get(b.entity.eid)
          return was ? [{ ...b, filed: was.filed ?? null }] : []
        })
      },
    })),
    (error, at) => {
      let held = places.get(at)!
      let { host, space } = held[0].moved as Comp
      silent(error, `${host}/${space}`, held.length)
    },
  )
  return lists.flat()
}

// The burn-down a call asks for: the tasks still open, and those filed or
// settled within its days, read with only the marks it counts. A task that
// moved to another graph is counted from there, so moving one changes no day.
let burned =
  (now: () => number, { remotes, report }: Lending) =>
  async (call: Bundle, graph: Graph): Promise<Bundle[]> => {
    let args = argsOf(call) as Args
    let days = Math.max(1, Math.min(62, Math.round(Number(args.days ?? 30))))
    let person = args.person == null ? undefined : String(args.person)
    let has = (path: string) => {
      let [comp, prop] = path.split('.')
      return !!graph.vocab.prop(comp, prop)
    }
    let projects = (args.projects ?? []) as string[]
    let since = new Date(now() - (days + 1) * 86_400_000).toISOString()
    let moved = ['created.at', 'completed.at', 'cancelled.at'].filter(has)
      .map((path) => `.${path}>"${since}"`).join('|')
    let filing = projects.length && has('filed.project')
      ? `.filed.project=${members(projects)}`
      : ''
    let marks = async (read: Read, filing = ''): Promise<Bundle[]> => {
      let some = (which: string) =>
        every(
          read,
          conjoin(
            '.task',
            filing,
            which,
            `.fields=${BURNED.filter(has).join(',')}`,
          ),
        )
      let [open, touched] = await Promise.all([
        some('.task.status=open,wip,snoozed'),
        moved ? some(moved) : [],
      ])
      return [
        ...new Map([...open, ...touched].map((b) => [b.entity.eid, b]))
          .values(),
      ]
    }
    let here: Read = async (q) => await graph.read(whole(q))
    let missing: string[] = []
    let [stayed, went] = await Promise.all([
      marks(here, filing),
      has('moved.space')
        ? every(
          here,
          conjoin(
            '.moved',
            filing,
            `.fields=moved${has('filed.project') ? ',filed' : ''}`,
          ),
        ).then((gone) =>
          away(gone, remotes, marks, (error, at, count) => {
            missing.push(
              `${at} did not answer, so the ${count} tasks moved there are ` +
                'left out.',
            )
            report?.(error)
          })
        )
        : [],
    ])
    let rows = [...stayed, ...went]
    let [whom] = person ? await graph.get([person]) : []
    let made = burn(rows, now(), {
      days,
      zone: args.zone == null ? undefined : String(args.zone),
      person,
      title: args.title == null ? undefined : String(args.title),
    })
    let name = (whom?.doc as Comp | undefined)?.title
    return [{
      entity: { eid: '$said' },
      content: {
        body: [
          letter(
            made,
            args.door == null ? undefined : String(args.door),
            name ? String(name) : undefined,
          ),
          ...missing,
        ].join('\n\n'),
      },
      output: { source: call.entity.eid, value: { chart: address(made.plot) } },
    }]
  }

// How many rows one read of the destination names.
let ASKED = 200

// How many rows one write to the destination carries. A row there costs about
// 60 with its indexes, stamps and effects, and a store on yaks.app takes
// 100,000 a minute: a whole project sent as one write stopped two spaces'
// stores (bugs 0aa515a1 and 10808600). The remote waits between writes where
// its store asks it to.
let SENT = 200

// Rows sent in order, tasks before the comments and edges that name them. A
// rehearsed page is rolled back before the next, which names its rows by eid
// all the same.
let paged = async (member: Member, rows: Bundle[], check: boolean) => {
  for (let i = 0; i < rows.length; i += SENT) {
    await member.apply(rows.slice(i, i + SENT), check)
  }
}

// The rows of `eids` as `member` holds them, by eid.
let heldBy = async (
  member: Member,
  eids: string[],
): Promise<Map<string, Bundle>> => {
  let found = new Map<string, Bundle>()
  for (let i = 0; i < eids.length; i += ASKED) {
    let asked = eids.slice(i, i + ASKED)
    let rows = await member.read(line`.entity.eid=${asked}&*`)
    for (let b of rows as Bundle[]) found.set(b.entity.eid, b)
  }
  return found
}

// Text as this graph stores prose, so an id typed in it names here what it
// will name there.
let bound = async (graph: Graph, rows: Bundle[]): Promise<Bundle[]> => {
  let spots = rows.flatMap((b) =>
    Object.entries((b.doc ?? {}) as Comp)
      .filter(([p]) => graph.vocab.prop('doc', p)?.prose)
      .map(([p, text]) => ({ doc: b.doc as Comp, p, text: String(text) }))
  )
  let texts = await graph.prose(spots.map((s) => s.text))
  spots.forEach((s, i) => s.doc[s.p] = texts[i])
  return rows
}

// Tasks sent to another graph: written there, read back, and only then marked
// `moved` here (./move.ts says which rows).
let sent = async (
  call: Bundle,
  graph: Graph,
  remotes: Lending['remotes'],
): Promise<Bundle[]> => {
  let { tasks: said, to, check } = argsOf(call)
  let [lent, ...others] = Object.entries(remotes ?? {})
  if (!lent || others.length) {
    throw new Arguments(
      'Moving tasks needs exactly one remote lent to this graph ' +
        `(@yaks/host remotes); it has ${Object.keys(remotes ?? {}).length}`,
    )
  }
  let [host, open] = lent
  let names = (said as unknown[]).map(String)
  let eids: string[]
  if (names.length == 1 && names[0].startsWith('.')) {
    eids = (await graph.read(listing(names[0]))).map((b) => b.entity.eid)
  } else {
    let at = await graph.address(names)
    eids = [...new Set(names.map((id) => at.get(id) ?? id))]
  }
  let tasks = (await graph.get(eids)).filter((b) => b && !b.tombstone)
  if (tasks.length != eids.length) {
    let have = new Set(tasks.map((b) => b.entity.eid))
    throw new Arguments(`No task ${eids.filter((e) => !have.has(e))}`)
  }
  let { member, ...place } = await open(String(to))
  let assigned = tasks.flatMap((b) => {
    let who = (b.filed as Comp | undefined)?.assignee
    return who ? [String(who)] : []
  })
  let [words, comments, out, into, assignees] = await Promise.all([
    member.vocab(),
    eids.length && graph.vocab.comp('comment')
      ? graph.read(line`.comment.target=${eids}&*`)
      : [],
    eids.length ? graph.read(line`.edge.from=${eids}&*`) : [],
    eids.length ? graph.read(line`.edge.to=${eids}&*`) : [],
    assigned.length ? graph.get(assigned) : [],
  ])
  let edges = [...out, ...into]
  let near = new Set(eids)
  let beyond = [
    ...new Set(edges.flatMap((b) => {
      let { from, to } = b.edge as Comp
      return [String(from), String(to)].filter((e) => !near.has(e))
    })),
  ]
  let ends = beyond.length ? await graph.get(beyond) : []
  let people = assigned.length
    ? await member.read('.person&?email') as Bundle[]
    : []
  let id = human(graph.vocab)
  let plan = moving({
    tasks,
    comments,
    edges,
    ends: ends.filter((b) => b && !b.tombstone),
    assignees,
    people,
    words,
    to: { host, ...place },
    name: id,
  })
  let there = await bound(graph, plan.there)
  let wanted = there.map((b) => b.entity.eid)
  let had = await heldBy(member, wanted)
  let fresh = there.filter((b) => unlanded(b, had.get(b.entity.eid)).length)

  let count = (comp: string, word: string) => {
    let n = there.filter((b) => b[comp]).length
    return `${n} ${word}${n == 1 ? '' : 's'}`
  }
  // A row about this call, so a check is not told by the runner that the real
  // move would make other eids: it keeps them.
  let told = (verb: string): Bundle => ({
    entity: { eid: '$said' },
    content: {
      body: [
        `${verb} ${count('task', 'task')}, ${
          count('comment', 'comment')
        } and ` +
        `${count('edge', 'edge')} to ${to} on ${host}.`,
        ...plan.skipped,
      ].join('\n'),
    },
    output: { source: call.entity.eid },
  })
  if (check) {
    await paged(member, fresh, true)
    return [told('Would move')]
  }
  await paged(member, fresh, false)
  let got = await heldBy(member, wanted)
  let off = there.flatMap((b) =>
    unlanded(b, got.get(b.entity.eid)).map((p) => `${b.entity.eid} ${p}`)
  )
  if (off.length) {
    throw new Error(
      `${host} does not read back what was sent, so nothing is marked here: ` +
        off.slice(0, 10).join(', '),
    )
  }
  return [
    ...plan.here.map((b): Bundle => {
      let num = got.get(b.entity.eid)?.entity.num
      return b.moved && num != null
        ? { ...b, moved: { ...b.moved as Comp, num } }
        : b
    }),
    told('Moved'),
  ]
}

/** The implementations behind ./vocab.json. Scalar changes are data; partial
 * text changes read through the graph and keep the shared compiler's guard.
 * `lent` says whose words a `request` is (./request.ts). */
export let runs = (
  host: Lending = {},
  lent: Requesting = {},
  now: () => number = Date.now,
): Runs => ({
  decision_new: (call): Bundle[] => {
    let args = argsOf(call)
    return decision(args, args.recommended)
  },

  decision_record: (call): Bundle[] => {
    let args = argsOf(call)
    return decision(args, args.chose, String(args.why).trim())
  },

  decision_answer: (call): Bundle[] => {
    let args = argsOf(call)
    return answer(
      String(args.decision),
      String(args.choice),
      args.by as string | undefined,
    )
  },

  task_new: (call, graph) =>
    citing(call, graph, host, lent, (call) => plans(argsOf(call))),

  task_list: listed,

  task_move: (call, graph) => sent(call, graph, host.remotes),

  task_decide: (call): Bundle[] => {
    let { tasks, verdict = 'approved', by } = argsOf(call)
    return (tasks as string[]).map((eid) =>
      decide(eid, String(verdict), by as string | undefined)
    )
  },
  task_burn: burned(now, host),

  task_update: (call, graph) =>
    citing(call, graph, host, lent, (call) => updates(call, graph)),
})
