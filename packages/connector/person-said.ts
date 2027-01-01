// What a person says to an assistant outside yaks.app (ChatGPT, Claude.ai,
// any MCP client) about their space reaches yaks.app only as that assistant's
// tool calls: their words stay in its conversation, where nobody here can read
// them, and the next agent they speak to has never heard them. So the
// connector asks the assistant for the request behind its task, verbatim, as
// `request` on task_new and task_update (@yaks/task/tools). A client
// with an older tool list sends `person_said` on any call instead (@yaks/mcp
// `Options.personSaid`). This keeps either in two places:
//
// - the Operator store of the space the call acts in, else the person's own
//   space, as an entry written by the person in a session that stands for that
//   one outside conversation (`relayed`, owned by the person), so the
//   Operator's recall finds it as their words (@yaks/memory/earlier) and
//   nobody else in the space reads it. It is no request and the session has
//   no model, so nothing answers it and no turn starts;
// - the person's own machine, through that space's tunnel where they own one,
//   at `/session/said` (@yaks/session/said), so the box's recall and every
//   agent there find it too. A machine that is off, and a space with no
//   tunnel, are the usual case, not a defect.
//
// A client may repeat one message on every call of a turn, so an entry's eid
// derives from its session and its words, and the same words in one
// conversation are kept once.
import type { Bundle, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { refuse } from '@yaks/tools/arguments'

/** The channel the words came by, as the Operator's page marks it
 * (@yaks/operator/operator-draw `VIA`). */
export let CONNECTOR = 'connector'

/** Where on the person's machine the words go (@yaks/session/said). */
export let SAID_PATH = '/session/said'

/** The most of one message kept; a longer one is cut there. */
export let MOST = 64_000

/** One message: whose, the assistant it was said to, the outside
 * conversation (an opaque reference), and the words. */
export type Said = {
  person: string
  agent: string
  conversation: string
  words: string
  /** the session on the person's own yak.sh that a yak CLI call came from, by
   * its id there */
  run?: string
}

/** A conversation held outside yaks.app: the assistant, and an opaque
 * reference to it. */
export type Outside = Pick<Said, 'agent' | 'conversation' | 'run'>

/** The conversation an agent works in: one held outside yaks.app, by the
 * assistant's name and an opaque reference, or the Operator's own session. */
export type Talk = Outside | { session: string }

/// ranBy('s') -> { yak_run: { id: 's' } }
/// ranBy(undefined) -> {}
/** The mark of the yak.sh session `run` on what its call makes, by which a
 * problem reported about that finds who made it. */
export let ranBy = (run?: string): { yak_run?: { id: string } } =>
  run ? { yak_run: { id: run } } : {}

/// let one = { person: 'p', agent: 'ChatGPT', conversation: 'c' }
/// saidSession(one) == saidSession({ ...one }) ~> true
/// saidSession(one) == saidSession({ ...one, conversation: 'd' }) ~> false
/** The session standing for one outside conversation in an Operator store. */
export let saidSession = (
  { person, agent, conversation }: Omit<Said, 'words'>,
): string =>
  derivedEid(JSON.stringify(['person said', person, agent, conversation]))

/** The entry holding `words` in `session`, the same for the same words. */
export let saidEntry = (session: string, words: string): string =>
  derivedEid(JSON.stringify(['person said', session, words]))

/** The message, as an Operator store keeps it: its session, and the entry
 * by the person, which the assistant passed on through that session. */
export let saidRows = (said: Said): Bundle[] => {
  let { person, agent, conversation, words, run } = said
  let session = saidSession(said)
  return [
    {
      entity: { eid: session },
      session: {},
      relayed: { person, agent, conversation },
      ...ranBy(run),
      $actor: { by: person },
    },
    {
      entity: { eid: saidEntry(session, words) },
      entry: { session },
      content: { body: words },
      channel: {
        name: CONNECTOR,
        framing: `Said to ${agent}, outside yaks.app, which passed it on ` +
          'with a call to the connector.',
      },
      $actor: { by: person, via: session },
    },
  ]
}

/// saidFrom('p', { agent: 'ChatGPT', conversation: 'c', words: ' Hi ' }).words ~> 'Hi'
/// saidFrom('p', { agent: 'ChatGPT', conversation: 'c', words: 'x'.repeat(64_001) }).words.length ~> 64_000
/** The message a request names for `person`, or a refusal. */
export let saidFrom = (person: string, args: Record<string, unknown>): Said => {
  let { agent, conversation, words, run } = args
  let text = typeof words == 'string' ? words.trim().slice(0, MOST) : ''
  if (
    !person || typeof agent != 'string' || !agent ||
    typeof conversation != 'string' || !conversation || !text
  ) {
    throw refuse(
      'arguments',
      "Name the assistant (agent), its conversation and the person's words.",
    )
  }
  return {
    person,
    agent,
    conversation,
    words: text,
    ...typeof run == 'string' ? { run } : {},
  }
}

/** What keeping a message answers: its entry, and whether this wrote it. */
export type Kept = { entry: string; fresh: boolean }

/** The write that passes a message on to the Operator of `space`:
 * `personSaid{agent, conversation, words}` through its store's `/apply`
 * (yaks.app's operator-api.ts), taken from the kernel alone, which heard the
 * assistant say whose words they are.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let said = { agent: 'ChatGPT', conversation: 'c', words: 'Hi' }
 * equal(saidAsked([personSaid('s1', said)]), said)
 * equal(saidAsked([personSaid('s1', { ...said, words: ' ' })]), undefined)
 * equal(saidAsked([{ entity: { eid: 's1' }, doc: {} }]), undefined)
 * ```
 */
export let personSaid = (
  space: string,
  { agent, conversation, words }: Omit<Said, 'person'>,
  told?: true,
): Bundle => ({
  entity: { eid: space },
  personSaid: { agent, conversation, words, ...told && { told } },
})

/** The message `bundles` pass on, when they are one and nothing else. */
export let saidAsked = (
  bundles: Bundle[],
): (Omit<Said, 'person'> & { told?: true }) | undefined => {
  let [b, ...rest] = bundles
  let { agent, conversation, words, told } = (b?.personSaid ?? {}) as
    & Partial<Said>
    & { told?: true }
  return !rest.length &&
      Object.keys(b ?? {}).every((k) => k == 'entity' || k == 'personSaid') &&
      typeof agent == 'string' && agent &&
      typeof conversation == 'string' && conversation &&
      typeof words == 'string' && words.trim() &&
      (told == null || told === true)
    ? { agent, conversation, words, ...told && { told } }
    : undefined
}

/** The row it is answered with. */
export let keptRow = (space: string, kept: Kept): Bundle => ({
  entity: { eid: space },
  personSaid: kept,
})

/** What keeping it answered, off that row. */
export let keptOf = ([row]: Bundle[]): Kept => row.personSaid as Kept

/** Keeps `said` in an Operator store, once: what it holds already is not
 * written again. The entry's eid, and whether this wrote it. */
export let keepSaid = (
  g: Pick<Graph, 'get' | 'apply'>,
  said: Said,
): Promise<Kept> => {
  return keepRows(g, saidRows(said))
}

let keepRows = async (g: Pick<Graph, 'get' | 'apply'>, rows: Bundle[]) => {
  let held = new Set(
    (await g.get(rows.map((b) => b.entity.eid), ['session', 'entry']))
      .filter((b) => b?.session || b?.entry).map((b) => b.entity.eid),
  )
  let owed = rows.filter((b) => !held.has(b.entity.eid))
  if (owed.length) await g.apply(owed, { trusted: true })
  let entry = rows[1].entity.eid
  return { entry, fresh: !held.has(entry) }
}

/** What hearing a person's words needs from its host. */
export type Keeping<S> = {
  person: string
  agent: string
  conversation: string
  /** the space a call with these arguments acts in, else the person's own,
   * where they write; none where they write in neither */
  space: (args: Record<string, unknown>) => Promise<S | undefined>
  /** keeps the message in that space's Operator store ({@link keepSaid}) */
  keep: (space: S, said: Said) => Promise<unknown>
  /** the person's machine behind that space's tunnel, or null where they
   * own no tunnel there */
  machine: (space: S) => Promise<typeof fetch | null>
  /** where a failure goes */
  report: (error: unknown) => void
}

// What a tunnel answers when it reached no machine (@yaks/tunnel/hosted): no
// tunnel, no gateway, a machine that is off.
let AWAY = new Set(['no_tunnel', 'no_gateway', 'unreached'])

/** Hears the words a call passed on, with that call's arguments and when it
 * began: keeps them in the space's Operator store and on the person's
 * machine, each on its own, and reports what failed. It never rejects. */
export let keeping = <S>(h: Keeping<S>) =>
async (
  words: string,
  args: Record<string, unknown>,
  at: number,
): Promise<void> => {
  let said: Said
  try {
    said = saidFrom(h.person, { ...h, words })
  } catch {
    return
  }
  let mirror = async (space: S) => {
    let reach = await h.machine(space)
    if (!reach) return
    let r = await reach(`http://machine${SAID_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: saidEntry(saidSession(said), said.words),
        conversation: said.conversation,
        client: said.agent,
        words: said.words,
        at: new Date(at).toISOString(),
      }),
    })
    let text = await r.text()
    if (r.ok) return
    let code: unknown
    try {
      code = JSON.parse(text)?.error?.code
    } catch { /* the machine's own words, said below */ }
    if (AWAY.has(String(code))) return
    throw new Error(
      `the person's machine did not keep their words (${r.status}): ` +
        text.slice(0, 300),
    )
  }
  try {
    let space = await h.space(args)
    if (!space) return
    for (
      let done of await Promise.allSettled([h.keep(space, said), mirror(space)])
    ) {
      if (done.status == 'rejected') h.report(done.reason)
    }
  } catch (error) {
    h.report(error)
  }
}

/** The entry for words yaks.app told a session (an opening brief, passed-on
 * words, platform news), in the session standing for one outside
 * conversation. Written by the Operator of `space`; its framing says yaks.app
 * told this session, so it is not taken for the person's own words. */
export let toldRows = (said: Said, space: string): Bundle[] => {
  let { agent, words } = said
  let session = saidSession(said)
  return [
    saidRows(said)[0],
    {
      entity: {
        eid: derivedEid(JSON.stringify(['platform told', session, words])),
      },
      entry: { session },
      content: { body: words },
      channel: {
        name: CONNECTOR,
        framing: `Told to ${agent} by yaks.app, which passed it on ` +
          'with the answer to a call.',
      },
      $actor: { by: space, via: session },
    },
  ]
}

/** Keeps words yaks.app told a session in `space`'s Operator store, once. The
 * entry's eid, and whether this wrote it. */
export let keepTold = (
  g: Pick<Graph, 'get' | 'apply'>,
  space: string,
  said: Said,
): Promise<Kept> => keepRows(g, toldRows(said, space))
