// `session_send`: how one session, or a person, says something to another
// session. The words are its next input. Words about a task it holds are kept
// on that task too (./asks.ts), so a later run on it reads every ask.
//
// Who may be reached is the host's to say. A host whose graph several people
// share lends a `reach`: it names the session of this graph the words enter,
// and how they read there, or delivers them itself where the session is
// someone else's or kept elsewhere, and answers the receipt. With none lent,
// any session of the graph may be reached.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import type { NamedTool } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { loadTools } from '@yaks/graph/tools'
import { edgeEid, linking } from '@yaks/edge'
import { human } from '@yaks/id'
import { quoted } from '@yaks/memory'
import { resolveReferences } from '@yaks/tools'
import { refuse } from '@yaks/tools/arguments'
import { valued } from '@yaks/tools/value'
import { ask, askedOf } from './asks.ts'
import { parentOf } from './children.ts'
import { sessionDoc } from './comp.ts'
import { handoffOf } from './handoff.ts'
import { type Intake, take } from './intake.ts'
import { newestOf, usingOf } from './reach.ts'
import { begun, commanded, elsewhere, settled } from './reply.ts'
import { textOf } from './state.ts'
import { following, selectedUsing } from './using.ts'

/** Words on their way: the session or the `space` they are for, as the caller
 * named it, the session they come `from`, and the call that sent them. */
export type Note = {
  session?: string
  space?: string
  text: string
  from?: Eid
  call: Bundle
}

/** Where a host lets a {@link Note} go: into a `session` of this graph, read
 * there `as` the host words it and written with what it keeps `beside` it; or
 * already delivered, with the `receipt` the caller is answered. */
export type Reached =
  | { receipt: unknown }
  | {
    session: Eid
    as: Omit<Intake, 'session' | 'body'>
    beside?: Bundle[]
  }

/** Who a session may reach, lent by a host whose graph several people share.
 * It refuses, by throwing, a session the caller may not wake. */
export type Reach = (note: Note) => Promise<Reached>

/** What a host lends the tool: whom it may reach, and the signal that ends a
 * wait for a reply. */
export type Lent = { reach?: Reach; stopping?: AbortSignal }

let word = (args: Record<string, unknown>, name: string) => {
  let v = args[name]
  return typeof v == 'string' && v.trim() ? v.trim() : undefined
}

// The words a call says: `text`, or `say`, its other published name.
let saidIn = (args: Record<string, unknown>): string => {
  let text = word(args, 'text') ?? word(args, 'say')
  if (!text) throw refuse('arguments', 'Say what the note says.')
  return text
}

// The session a call names, `parent` as the one that started its caller.
let named = async (
  g: Graph,
  args: Record<string, unknown>,
  from?: Eid,
): Promise<string | undefined> => {
  let said = word(args, 'session')
  if (said != 'parent') return said
  let parent = from && await parentOf(g, from)
  if (!parent) {
    throw refuse(
      'arguments',
      'This session has no parent. Name the session to wake by id.',
    )
  }
  return parent
}

// A session of this graph by any id or name it goes by.
let addressed = async (g: Graph, session: string): Promise<Eid> =>
  String(
    (await resolveReferences(
      {
        inputSchema: {
          type: 'object',
          properties: { session: { type: 'string', ref: 'session' } },
        },
      },
      { session },
      g,
    )).session,
  )

let part = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let through = (session: Eid, by?: Eid) => ({
  ...by ? { by } : {},
  via: session,
})

// The comment that keeps the words on the task they are about, already said
// to the session by its input.
let kept = (
  g: Graph,
  session: Eid,
  task: Eid | undefined,
  text: string,
  call: Bundle,
): Bundle[] => {
  if (!task) return []
  let actor = who(call)
  let { knock, ...comment } = ask(session, task, text, actor?.by)
  return [{
    ...comment,
    ...g.vocab.comp('knock') ? { knock } : {},
    ...g.vocab.comp('notified') ? { notified: {} } : {},
    ...actor ? { $actor: actor } : {},
  } as Bundle]
}

// Words into a session the host let them reach, answered with a receipt.
let entered = async (
  g: Graph,
  note: Note,
  to: Extract<Reached, { session: Eid }>,
  task?: string,
) => {
  let about = await askedOf(g, to.session, task)
  let from = (argsOf(note.call).from ?? []) as string[]
  let words = await quoted(g, from)
  await take(
    g,
    {
      ...to.as,
      session: to.session,
      body: [note.text, words].filter(Boolean).join('\n\n'),
    },
    [
      ...to.beside ?? [],
      ...kept(g, to.session, about, note.text, note.call).flatMap((b) => [
        b,
        ...linking(b.entity.eid, 'cites', from),
      ]),
    ],
    { trusted: true },
  )
  return { session: to.session, status: 'sent' }
}

// Words to any session of a graph whose sessions are all its caller's: a knock
// where its run goes on outside the graph, else its next input, whose reply is
// waited for unless the call says not to.
let asked = async (
  g: Graph,
  call: Bundle,
  s: Eid,
  body: string,
  stopping?: AbortSignal,
): Promise<Bundle[]> => {
  let args = argsOf(call)
  let prior = await usingOf(g, s) ?? await selectedUsing(g, s)
  let actor = who(call)
  let about = await askedOf(g, s, word(args, 'task'))
  let provider = word(args, 'provider')
  let model = word(args, 'model')
  let using = prior
  if (provider || model || !prior) {
    let chosen = await following(g, prior, provider, model)
    using = chosen.provider == prior?.provider && chosen.model == prior?.model
      ? { ...prior, ...chosen }
      : chosen
  }
  // A knock needs no model: the run going on chose its own. One that names
  // a model this graph asks takes the conversation over here, whatever
  // harness ran it so far: that harness may have run out.
  let command = await commanded(g, using)
  let changed = (provider || model) &&
    (using?.provider != prior?.provider || using?.model != prior?.model)
  let over = (provider || model) && !command
  // The words these come from are linked where they were said (`from`):
  // a knock's are rendered when it is delivered (./bus.ts `owing`),
  // and a native session reads its entry as written, so they are in it.
  let from = (args.from ?? []) as string[]
  let cites = (b: Bundle): Bundle[] => [
    b,
    ...linking(b.entity.eid, 'cites', from),
  ]
  if (!over && !changed && await elsewhere(g, s, prior)) {
    return await g.apply(cites({
      ...about ? ask(s, about, body, actor?.by) : {
        entity: { eid: crypto.randomUUID() },
        doc: { body },
        knock: { target: s, ...actor?.by ? { from: actor.by } : {} },
      },
      ...actor ? { $actor: actor } : {},
    }))
  }
  // A transcript whose last turn failed runs again on these words; its
  // sender is told it had failed, and why, so a run that fails the same
  // way again is no surprise and a message is never sent into silence.
  // The store's computed status, one read; the reason only where it failed.
  let [row] = await g.get([s], ['session'])
  let failed = part(row, 'session')?.status == 'failed'
    ? textOf(await newestOf(g, s) ?? { entity: { eid: s } })
    : undefined
  let told = (rows: Bundle[]): Bundle[] =>
    failed == undefined ? rows : [
      {
        entity: { eid: crypto.randomUUID() },
        content: {
          body: `${row ? human(g.vocab)(row) : s}'s last turn failed` +
            (failed ? `: ${failed}` : '') +
            '. These words open its next turn.',
        },
        output: { source: call.entity.eid },
      },
      ...rows,
    ]
  let words = await quoted(g, from)
  // Taking over another harness's conversation, the model is told so.
  let note = over ? await handoffOf(g, s) : undefined
  let request = crypto.randomUUID()
  await g.apply([
    ...note
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session: s },
        content: { body: note },
        notice: {},
        $actor: through(s),
      }]
      : [],
    ...cites({
      entity: { eid: request },
      entry: { session: s },
      content: { body: [body, words].filter(Boolean).join('\n\n') },
      ...using ? { using } : {},
      $actor: through(s, actor?.by),
    }),
    ...kept(g, s, about, body, call).flatMap(cites),
  ])
  if (args.wait === false) return told(await g.get([s]))
  return told(
    command
      ? await begun(g, s, request, stopping)
      : await settled(g, s, stopping),
  )
}

/** Send a session words, as `session_send` declares it (./vocab.json). */
export let send = async (
  call: Bundle,
  g: Graph,
  { reach, stopping }: Lent = {},
): Promise<Bundle[]> => {
  let args = argsOf(call)
  let text = saidIn(args)
  let from = who(call)?.via
  let session = await named(g, args, from)
  if (!reach) {
    if (!session) throw refuse('arguments', 'Name the session to wake.')
    return asked(g, call, await addressed(g, session), text, stopping)
  }
  let note: Note = { session, space: word(args, 'space'), text, from, call }
  let to = await reach(note)
  return [valued(
    call,
    'receipt' in to
      ? to.receipt
      : await entered(g, note, to, word(args, 'task')),
  )]
}

/** `session_send` alone, as ./vocab.json declares it, for a host that makes it
 * for one caller at a time and lends each their own `reach`. It loads none of
 * this package's other tools, which read a machine's files and processes. */
export let sendTool = (lent: Lent = {}): NamedTool =>
  loadTools(
    { $defs: { session_send: sessionDoc.$defs!.session_send } },
    { session_send: (call, g) => send(call, g, lent) },
  )[0]
