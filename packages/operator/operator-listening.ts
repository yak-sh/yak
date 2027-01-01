// How words reach an Operator's conversations: where words for a person, a
// task or an outside agent's chat go, what the newest of them may do there,
// the model chosen for them, and the notes that follow them in. Taking an input
// in is @yaks/session's (`take`); the host lends its directory and personas,
// its embedder, and what it reads of the person elsewhere.
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { type Embedder, sharingText } from '@yaks/embedding'
import type { Clock } from '@yaks/fp'
import { begin } from '@yaks/session/begin'
import type { Conversing } from '@yaks/session/conversations'
import { writes } from '@yaks/member'
import { withheld } from '@yaks/model'
import { onMachine } from '@yaks/model/machine'
import type { Reads } from '@yaks/persona'
import { type Built, line } from '@yaks/query'
import {
  conversationOf,
  heard,
  inputOf,
  type Intake,
  keptBy,
  reach,
  recall,
  reopened,
  type Starting,
  steered,
  take,
  taskSession,
  type Telling,
  unreplied,
} from '@yaks/session'
import type { Fragment } from '@yaks/speech'
import { called } from '@yaks/id/graph'
import { statusOf } from '@yaks/task'
import { taskText } from '@yaks/task/text'
import { refuse } from '@yaks/tools/arguments'
import { background as retain, caught } from '@yaks/workerd/defects'
import { reached } from '@yaks/workerd/hops'
import type { Directory } from '@yaks/directory/directory'
import type { Role, Space } from '@yaks/platform/directory-types'
import { ranBy } from '@yaks/connector/person-said'
import { conversant, type Reader, seenBy } from './operator-access.ts'
import { conversed, workingOf } from './operator-acting.ts'
import { chatFork } from './operator-chat-fork.ts'
import { attachedOf, type File } from './operator-files.ts'
import { HANDOFF, handoffNote } from './operator-handoff.ts'
import type { machinesOf } from './operator-machine.ts'
import { machineOf, onOwnMachine } from './operator-machine-helper.ts'
import { personaFor } from './operator-model.ts'
import type { Models } from './operator-models.ts'
import {
  readsNote,
  SIGNUP_READ,
  signupRead,
  YAK_SH_READ,
} from './operator-reads.ts'
import { RECALL_SOURCE } from './operator-recall.ts'
import { callAt, rootAt, spacedAt, spaceOf } from './operator-root.ts'
import { SYSTEM_CHANNELS, UNASKED } from './operator-source.ts'
import { startingContext } from './operator-start.ts'
import type { OperatorStore } from './operator-store.ts'
import type { Turn } from './operator-timing.ts'
import { CARRIED } from './operator-decisions.ts'
import {
  COMMENT,
  PAGE,
  PersonalInput,
  REPORTED,
  strictness,
  THREAD,
  UNPROVEN,
} from './operator-trust.ts'
import { CALLED, channelOf, HEARD, NOTED } from './operator-view.ts'
import { BROWSER_VOICE } from './operator-voice.ts'
import { type Asker, workingRow } from './operator-working.ts'
import { chatPath, YAK_SH } from '@yaks/platform/routes'
import { writerName } from '@yaks/dashboard/stamps'
import { conversationTask } from './task-rows.ts'

/** Where words for a person go ({@link Listens.listening}). */
export type Listening = {
  session: string
  using: Promise<Comp>
  /** Take `words` in (@yaks/session `take`) with the conversation carried
   * on and the rows `with` adds. For the
   * person's own words, what they said before on the subject (`said`,
   * @yaks/session `recall`), the decisions waiting on them and the Reads
   * the words open follow them in as notes the step that answers them
   * awaits; `turn` names the turn they are timed in. Whoever watches the
   * conversation is woken once they are in. */
  give: (
    words: Intake,
    o?: {
      files?: File[]
      said?: string
      with?: Promise<Bundle[]>
      turn?: string
    },
  ) => Promise<{ input: string; fresh: boolean }>
}

/** How words came, and what their conversation is confined to. */
export type Asking = {
  /** The directory seat already read for the person in this space. */
  seat?: Role | null
  // The existing conversation whose work an answer continues.
  resume?: string
  recordApp?: string
  contentApp?: string
  proposalReview?: string
  files?: File[]
  // The channel the words came by.
  channel?: string
  signup?: string
  // The call the words were said on, where its caller may not be the person:
  // it is a conversation of its own (./operator-root.ts `callAt`), given
  // nothing of what the person said elsewhere.
  apart?: string
  onboarding?: { email: string | null }
  // The number the words came from, by text or call: their turn's
  // privileged acts wait for a tap on a link texted to it
  // (./operator-approval-answer.ts).
  confirm?: string
  // The model that answers these words, where not the Operator's own (a
  // call's, @yaks/speech/choices `setupOf`); one its provider does not serve is
  // answered by the Operator's own.
  model?: string
  provider?: string
  // Whether the words are someone else's than the person their session works
  // for: never taken in by a run on that person's own machine (`onOwnMachine`).
  other?: boolean
  // How much that model reasons before it answers (@yaks/model
  // `Request.effort`); its provider's default where absent.
  effort?: string
}
/** The doors words reach an Operator's conversations by. */
export type Listens = {
  /** Where words that came for `held` in `space` go, for the session bus to
   * take them in (@yaks/session `take`): their one conversation, begun where
   * it has not been, the one signing up by text (`signup`, their number), or
   * that of a call whose caller may not be them (`apart`);
   * what they are answered by (`using`): the model named, on its provider,
   * where that provider serves it, else the Operator's own;
   * and how they are taken in, waking whoever watches it (`give`). */
  listening: (
    held: Asker,
    space: Space,
    o?: Pick<
      Asking,
      | 'model'
      | 'provider'
      | 'effort'
      | 'signup'
      | 'apart'
      | 'onboarding'
      | 'resume'
      | 'recordApp'
      | 'contentApp'
      | 'proposalReview'
      | 'confirm'
      | 'channel'
      | 'seat'
    >,
  ) => Promise<Listening>
  /** Where words worked on as a task go, as {@link Listens.listening} for a
   * conversation: the task's newest session, or `session` begun on it, with
   * the task made where there is none. An app has one repair task, so a new
   * failure (`renews`) retitles it: it says what its session works on now. */
  tasking: (
    held: Asker,
    space: Space,
    o: Pick<Asking, 'channel' | 'model' | 'provider'> & {
      task: string
      session?: string
      renews?: boolean
    },
  ) => Promise<Listening>
  /** `held`'s one conversation in `space`, for a line that starts no turn:
   * where it has not begun, it is, and `fresh` is the row to write with the
   * line. That of a `call` kept apart, where one is named. */
  conversing: (
    held: Asker,
    space: Space,
    call?: string,
  ) => Promise<{ session: string; fresh?: Bundle }>
  /** A line of a call its talking model hears and speaks: the caller's
   * words, its talking model's (`said`), that the call began (`began`), or
   * that notes of it were asked for (`notes`), kept in the person's
   * conversation as passive context, starting no turn. Where it began names
   * the line it came on (`via`).
   * Words that may be someone else's than the turn's person are `heard`,
   * and steer it (@yaks/session `steered`). A call whose turns have a
   * conversation of their own (`apart`) keeps its lines there too. */
  note: (
    held: Asker,
    space: Space,
    text: string,
    o: {
      call: string
      caption?: string
      said?: boolean
      began?: boolean
      via?: string
      app?: string
      notes?: boolean
      heard?: boolean
      apart?: boolean
      /** the pieces its words came in, as the provider sent them */
      parts?: Fragment[]
    },
  ) => Promise<void>
  /** How an outside agent's conversation with the Operator for `held` in
   * `space` goes (@yaks/session `conversations`), with the files `kept` for
   * these words as the chat page keeps them (operator-inputs.ts `attached`). */
  chats: (held: Asker, space: Space, kept?: File[]) => Promise<Conversing>
  /** The model that answers words given naming `model` (and `provider`),
   * else the Operator's own, with the rows any words given need written: one
   * its provider does not list is refused. */
  choose: (
    held: Asker,
    space: Space,
    model?: string,
    provider?: string,
  ) => Promise<{ provider: string; model: string }>
  /** A conversation's session begun, on the space's persona and model. */
  started: (
    session: string,
    person: string,
    space: Space,
    by?: string,
  ) => Promise<unknown>
  /** The model for words given now, with the persona's rows written. */
  readying: (
    held: Asker,
    space: Space,
    model?: string,
    provider?: string,
    background?: boolean,
  ) => Promise<{ provider: string; model: string }>
  /** The notes following the words a step answers, once, as far as they are
   * in by the time it may wait. */
  arriving: (session: string, entries: Bundle[]) => Promise<Bundle[]>
  /** What a session started on a comment works with, and how one already
   * there takes a comment in (@yaks/session `starting`). */
  starts: Pick<Starting, 'opening' | 'admits' | 'away'>
  /** how a task's watchers hear it change (@yaks/session `watch`) */
  telling: Omit<Telling, 'answered'>
}

// A task's words as news of it quotes them: whole, unless they run long.
let brief = (text: string, max = 1500) => {
  let words = text.trim()
  return words.length > max ? words.slice(0, max - 1) + '…' : words
}

// What the Operator is told before news of a task: its id, its title where the
// news leaves it out, why this conversation hears it, where it stands, what it
// says and the request it came from. Its turn reads no transcript
// (./operator-source.ts `UNASKED`), so what is left out here is looked up.
let newsOf = (
  id: string,
  why: string,
  status: string,
  { title = '', body = '', asked = '' },
) =>
  `News of ${id}${title && ` (“${title}”)`}, a task ${why}. ` +
  `It is now ${status}. ` +
  (body && `The task says: “${body}” `) +
  (asked && `It was filed for this request: “${asked}” `) +
  'Answer from this, and open the task only for its history. ' +
  'Go on with work of yours that waited ' +
  `for it, ${title && 'answer on the task what it asks of you, '}and tell ` +
  'your person with notification_send only what they would want to know. ' +
  'When there is nothing to do, answer (listening): '

/** What the host lends for words to be taken in. */
export type Lent = {
  store: OperatorStore
  dir: () => Pick<Directory, 'at' | 'seat' | 'seats' | 'live' | 'role'>
  /** what the platform's directory store answers */
  platform: (q: Built) => Promise<Bundle[]>
  models: Pick<Models, 'current' | 'chosen' | 'unknown' | 'listed'>
  machines: ReturnType<typeof machinesOf>
  /** the base persona, kept in the directory */
  base: () => Promise<void>
  bases: () => Reads
  /** the rows a space's own persona still needs */
  persona: (space: Space) => Promise<Bundle[]>
  /** the space's embedder, holding the vector of `text` */
  textEmbedding: (space: Space, text: string) => {
    embed: Embedder | null
    share: ReturnType<typeof sharingText>
  }
  floors: NonNullable<Parameters<typeof recall>[0]['floors']> & {
    floor: number
  }
  clock?: Clock
  /** the decisions waiting on a person, as a note, or nothing */
  waitsOn: (person: string, space: Space) => Promise<string>
  /** files of the person's that an outside agent names */
  attached: (
    held: Asker,
    space: Space,
    ids: unknown,
    kept?: File[],
  ) => Promise<File[]>
  /** who an outside agent's words are framed as from */
  agentSpeaks: (held: Asker, space: Space) => Promise<string>
  /** whether any of these rows of the store is hearsay, as a tool's answer
   * holding it would be */
  hearsay: (rows: Bundle[]) => Promise<boolean>
  /** a session moved */
  tell?: (session: string, caption?: string) => void
  /** a turn's notes, begun at a time, are in */
  noted: (turn: Turn, begun: number) => void
}

// How long after the person's words go in the notes that follow them (the
// runner's `arriving`) may still hold a step's context back: about as long as
// the context takes to read. The wait runs from when the notes began, beside
// the context, never after it: in turn 85aa35e4 a wait begun only once the
// instructions were read added 675 ms to a context already at 1982 ms
// (bug 52444713).
let NOTES_WAIT = 800

// What a promise settles to within `ms`, else `otherwise`.
let within = <T>(work: Promise<T>, ms: number, otherwise: T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    work,
    new Promise<T>((ok) => timer = setTimeout(() => ok(otherwise), ms)),
  ]).finally(() => clearTimeout(timer))
}

/** The model an input asks for, once its provider lists it (`chosen`). Both
 * are named by their names, so the store gives one it has not met a row as
 * it writes the input (@yaks/model `requesting`), and the provider's answer
 * records the window, output limit and price its catalogue lists for the
 * model (@yaks/session `providerResolver`). */
export let usingOf = (
  model: string,
  provider: string,
  effort?: string,
): Comp => ({ provider, model, ...effort ? { effort } : {} })

// An admitted report remains hearsay even when a later turn reads it.
let reported = (words: Intake): Intake =>
  REPORTED.has(words.channel?.name ?? '')
    ? { ...words, with: { ...words.with, heard: {} } }
    : words

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** How words are taken in by the Operator whose store is lent. */
export let listeningOf = ({
  store,
  dir,
  platform,
  models,
  machines,
  base,
  bases,
  persona,
  textEmbedding,
  floors,
  clock,
  waitsOn,
  attached,
  agentSpeaks,
  hearsay,
  tell,
  noted,
}: Lent): Listens => {
  let { g } = store
  let { current, chosen, unknown, listed } = models
  // Whether words are someone else's than `held`'s: another member's thread, an
  // app page's code, or a writer who is neither them nor their own agent. A
  // handoff is their own ask, carried by the space they made it in.
  let others = (held: Asker, words: Intake): boolean => {
    let channel = words.channel?.name
    return channel == THREAD || channel == PAGE ||
      !words.system && channel != HANDOFF && words.by != held.person &&
        words.by != held.actor
  }
  // Whoever carries a session on, the newest words' reach applies. A person's
  // one conversation says so.
  let carrying = async (
    session: string,
    held: Asker,
    space: Space,
    o: Asking,
    conversation = false,
  ) => {
    let was = await workingOf(store, session)
    // Every way in carries the session on before its words are written, so this
    // is where a run spending a person's own plan takes words from them alone.
    let other = o.other || REPORTED.has(o.channel ?? '') ||
      !!was && was.person != held.person
    if (
      other && onMachine(o.provider) ||
      other && await onOwnMachine(g, session)
    ) {
      throw new PersonalInput()
    }
    spacedAt(store, space.eid)
    // A fixed bug's words carry on the stopped ones (operator-rerun.ts), so
    // the session keeps how those came and the number their taps go to.
    let came = o.channel == 'fixed' && was ? was : o
    // Words given while others wait for a reply join their turn. The
    // platform's keep the number its taps go to and the stricter channel. So
    // do the person's own, where a number alone vouches for those that wait:
    // anyone could have sent them, and answering both must not free their acts.
    let joins = came == o && was &&
      (SYSTEM_CHANNELS.has(o.channel ?? '') || !!was.confirm ||
        UNPROVEN.has(was.channel ?? '')) &&
      await unreplied(g, session)
    if (joins) {
      came = {
        channel: strictness(was!.channel) > strictness(o.channel)
          ? was!.channel
          : o.channel,
        confirm: o.confirm ?? was!.confirm,
      }
    }
    return {
      entity: { eid: session },
      completed: null,
      ...workingRow({
        // One its store has yet to move keeps what it was begun with.
        ...was,
        person: held.person,
        channel: came.channel,
        confirm: came.confirm,
        administrative: held.administrative,
        withholds: came == was
          ? was.withholds
          : held.withholds ?? (joins ? was!.withholds : undefined),
        ...conversation ? { conversation } : {},
        ...o.signup ? { signup: o.signup } : {},
        ...o.recordApp ? { record_app: o.recordApp } : {},
        ...o.contentApp ? { content_app: o.contentApp } : {},
        ...o.proposalReview ? { proposal_review: o.proposalReview } : {},
      }),
    }
  }
  // What the person said before on the subject of the words they now give
  // their conversation, as a note beside those words: what its model no
  // longer has in front of it (@yaks/session `recall`). The hosted embedder
  // reserves and settles spend around an inference call. Give that path
  // more time than the box's deadline, while bounding how long intake waits.
  let recalling = (reader: Reader, share: ReturnType<typeof sharingText>) =>
    recall(
      {
        graph: seenBy(store, reader),
        meaning: store.meaningFor?.(reader, share),
        floors,
        report: (e, context) =>
          caught(e, {
            request: 'operator recall',
            session: context?.during?.session,
          }),
      },
      2_500,
      'operator recall',
    )
  let before = async (
    session: string,
    text: string,
    held: Asker,
    space: Space,
    share: ReturnType<typeof sharingText>,
    role?: Role | null,
  ): Promise<Bundle[]> => {
    // Read as the person reads the store: someone outside the space recalls
    // only what is theirs (operator-access.ts `sight`).
    let member = role === undefined
      ? await dir().seat(space.eid, held.person, held.administrative).then(
        (seat) => !!seat.administrative || writes(seat.role ?? null),
      )
      : writes(role)
    let body = await recalling({ person: held.person, member }, share).said(
      text,
      new Date().toISOString(),
      {
        by: held.person,
        session,
      },
    )
    return body
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session },
        prompt: { scope: 'turn', source: RECALL_SOURCE },
        content: { body },
        $actor: { by: space.eid, via: session },
      }]
      : []
  }
  // The Reads the person's words open, as a note beside them, held to the
  // space's budget like recall (operator-reads.ts). A failure to embed opens
  // none and is reported; the turn goes on, and read_open still opens them.
  let readsBeside = async (
    session: string,
    text: string,
    space: Space,
    signup = false,
    embed = textEmbedding(space, text).embed,
    opening?: { text: string; empty: boolean },
  ): Promise<Bundle[]> => {
    let held = bases()
    let body =
      await (opening != null
        ? signupRead(store.g, held, opening.text)
        : readsNote(store.g, held, session, text, embed, floors.floor, signup))
        .catch(
          (e) => {
            caught(e, { request: 'operator reads' })
            return undefined
          },
        )
    return body
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session },
        prompt: {
          scope: 'turn',
          source: opening == null
            ? 'operator:reads'
            : opening.empty
            ? SIGNUP_READ
            : YAK_SH_READ,
        },
        content: { body },
        $actor: { by: space.eid, via: session },
      }]
      : []
  }
  // The decisions waiting on the person, as a note beside their words, so a
  // message that answers one is recorded as its answer (operator-relay.ts
  // `decisionRelay`).
  let waiting = async (
    session: string,
    held: Asker,
    space: Space,
  ): Promise<Bundle[]> => {
    let body = await waitsOn(held.person, space)
    return body
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session },
        prompt: { scope: 'turn', source: 'operator:decisions' },
        content: { body },
        $actor: { by: space.eid, via: session },
      }]
      : []
  }
  // `by` wrote the words it begins with, where that is not its person.
  let started: Listens['started'] = async (
    session,
    person,
    space,
    by = person,
  ) => {
    let own = await current(space.eid)
    return begin(g, undefined, {
      eid: session,
      persona: personaFor(space.eid),
      by,
      person,
      project: space.eid,
      using: usingOf(own.model, own.provider),
    })
  }

  let selecting = async (
    held: Asker,
    space: Space,
    asked?: string,
    from?: string,
    background = false,
    channel?: string,
  ) =>
    chosen(
      await current(space.eid),
      asked,
      from,
      machines.serves(space, held.person),
      REPORTED.has(channel ?? '')
        ? undefined
        : machines.first(space, held.person, background),
    )

  let preparing = async (held: Asker, space: Space) => {
    await base()
    let [rows, [person]] = await Promise.all([
      persona(space),
      g.get([held.person], ['person']),
    ])
    if (!person?.person) {
      rows.push({
        entity: { eid: held.person },
        person: {},
      })
    }
    if (rows.length) await g.apply(rows, { trusted: true })
  }

  let readying = async (
    held: Asker,
    space: Space,
    asked?: string,
    from?: string,
    background = false,
    channel?: string,
  ) => {
    let selected = await selecting(
      held,
      space,
      asked,
      from,
      background,
      channel,
    )
    await preparing(held, space)
    return selected
  }

  let firstIn = async (session: string, held: Asker) => {
    let [earlier] = await g.read(
      line`.entry.session=${session} .created.by=${held.person} .intake !system !notice !heard .limit=1 .fields=entity.eid`,
    )
    return !earlier
  }
  let signupSource = async (person: string, space: Space) => {
    let [source] = await platform(
      line`.entity.eid=${person} .person .signup_source.source=${YAK_SH}`,
    )
    if (!source) return
    let seats = await dir().seats(person, 'owner')
    if (seats.some((seat) => seat.own && seat.space.eid == space.eid)) {
      return YAK_SH
    }
  }

  // Where words for a person go, ready for the session bus to take them in
  // (@yaks/session `take`): their one conversation, begun where it has not
  // been, or the one a sign-up by text has; the model chosen for them; and
  // what is written beside them.
  let listening: Listens['listening'] = async (held, space, o = {}) => {
    let prepared = preparing(held, space).then(() =>
      reached('admit_persona', null)
    )
    let using = Promise.all([
      selecting(
        held,
        space,
        o.model,
        o.provider,
        UNASKED.has(o.channel ?? ''),
        o.channel,
      ).then((model) => reached('admit_model', model)),
      prepared,
    ]).then(([selected]) =>
      reached(
        'admit_ready',
        usingOf(selected.model, selected.provider, o.effort),
      )
    )
    using.catch(() => {})
    let session = o.resume ??
      (o.signup
        ? derivedEid(`operator-signup|${space.eid}|${held.person}`)
        : o.apart
        ? callAt(space.eid, held.person, o.apart)
        : await rootAt(store, space.eid, held.person))
    if (!await conversed(store, session)) {
      await using
      await started(session, held.person, space)
    }
    reached('admit_session', null)
    return {
      session,
      using,
      give: async (words, { files = [], said = '', with: more, turn } = {}) => {
        let channel = words.channel?.name
        let other = others(held, words)
        let theirs = words.by == held.person && !o.signup && !words.system &&
          !UNASKED.has(channel ?? '')
        let first = theirs && !words.with?.heard && !o.resume && !o.apart &&
          await firstIn(session, held).catch((error) => {
            caught(error, { request: 'operator first conversation' })
            return false
          })
        let [empty, source] = first
          ? await Promise.all([
            o.onboarding
              ? dir().live(space).then(
                (apps) => !apps.length,
                (error) => {
                  caught(error, { request: 'operator first conversation apps' })
                  return false
                },
              )
              : false,
            signupSource(held.person, space).catch((error) => {
              caught(error, { request: 'operator signup source' })
              return undefined
            }),
          ])
          : [false, undefined]
        let opening = empty || source
          ? { text: startingContext(o.onboarding?.email ?? null, empty), empty }
          : undefined
        let exploring = theirs && !o.contentApp && opening == null
        // Their earlier words, and what waits on them, are for them alone.
        let recalls = exploring && !o.apart
        let { embed, share } = exploring || o.signup
          ? textEmbedding(space, said)
          : { embed: null, share: sharingText(said, clock) }
        // The notes beside the words (recall, decisions, Reads) wait on
        // their embedding and the directory, so they follow the words in:
        // begun at once, and awaited by the step beside its context
        // (`arrivals`), not by the words.
        let begun = Date.now()
        let none = Promise.resolve<Bundle[]>([])
        let notes = Promise.all([
          recalls
            ? before(session, said, held, space, share, o.seat).then((b) =>
              reached('admit_recalled', b)
            )
            : none,
          recalls
            ? waiting(session, held, space).then((b) =>
              reached('admit_waiting', b)
            )
            : none,
          exploring || o.signup
            ? prepared.then(() =>
              readsBeside(session, said, space, !!o.signup, embed)
            )
              .then((b) => reached('admit_reads', b))
            : none,
        ]).then((n) => n.flat())
        notes.catch(() => {})
        let [selected, carried, inherited = [], opened] = await Promise.all([
          using,
          using.then((selected) =>
            carrying(
              session,
              held,
              space,
              {
                files,
                channel,
                other,
                provider: String(selected.provider),
                confirm: o.confirm,
                recordApp: o.recordApp,
                contentApp: o.contentApp,
                proposalReview: o.proposalReview,
                ...o.signup ? { signup: o.signup } : {},
              },
              !o.signup && !o.resume && !o.apart,
            )
          ).then((b) => reached('admit_carried', b)),
          more,
          opening
            ? prepared.then(() =>
              readsBeside(session, said, space, false, null, opening)
            )
            : [],
        ])
        let framed = source
          ? channelOf(
            channel ?? 'chat',
            `Signed up from ${source}. ${words.channel?.framing ?? ''}`,
          )
          : words.channel
        let taking = take(
          g,
          { ...reported(words), channel: framed, using: selected },
          [carried, ...inherited, ...opened.map((b) => ({ ...b, notice: {} }))],
          { trusted: true },
        )
        arrive(session, taking, notes, { turn, space: space.eid, begun })
        let taken = await taking
        tell?.(session)
        return taken
      },
    }
  }

  // The notes that follow a person's words into their conversation, by
  // session, until the step answering those words takes them up (the
  // runner's `arriving`), held before the words are in so that step always
  // finds them. Each is written as passive context (`notice`), after words
  // taken in fresh: it asks the model for nothing itself, and a step that
  // read the words before it landed sends it all the same.
  let arrivals = new Map<
    string,
    { input: Promise<string>; rows: Promise<Bundle[]>; until: number }
  >()
  let arrive = (
    session: string,
    taking: Promise<{ input: string; fresh: boolean }>,
    notes: Promise<Bundle[]>,
    at: { turn?: string; space: string; begun: number },
  ) => {
    let rows = (async () => {
      // Words that failed to go in are the intake's to report.
      if (!(await taking.catch(() => undefined))?.fresh) return []
      let written = (await notes).map((b) => ({ ...b, notice: {} }))
      if (!written.length) return []
      await g.apply(written, { trusted: true })
      return (await g.get(written.map((b) => b.entity.eid))).filter(
        (b): b is Bundle => !!b,
      )
    })().then((value) => {
      if (at.turn) {
        noted({ turn: at.turn, space: at.space, session }, at.begun)
      }
      return value
    }, (error) => {
      caught(error, { request: 'operator turn notes', session })
      return [] as Bundle[]
    })
    arrivals.set(session, {
      input: taking.then(({ input }) => input, () => ''),
      rows,
      until: at.begun + NOTES_WAIT,
    })
    retain(rows.then(() => {}))
  }

  let tasking: Listens['tasking'] = async (held, space, o) => {
    let { task } = o
    let [old] = await g.get([task])
    let newest = old ? await taskSession(g, task) : undefined
    let session = newest ?? o.session ?? crypto.randomUUID()
    let using = readying(held, space, o.model, o.provider, false, o.channel)
      .then((m) => usingOf(m.model, m.provider))
    using.catch(() => {})
    return {
      session,
      using,
      give: async (words, { files = [], with: more } = {}) => {
        let { by, body, channel } = words
        let id = words.id ?? words.item ?? crypto.randomUUID()
        let input = inputOf(id)
        if ((await g.get([input]))[0]) return { input, fresh: false }
        let selected = await using
        if (!newest) await started(session, held.person, space, by)
        let carried = await carrying(session, held, space, {
          files,
          channel: channel?.name,
          other: others(held, words),
          provider: String(selected.provider),
        })
        // The task, its link and its session's channel are one commit, so the
        // task review never reads a repair as open work. A repair's task is
        // open while its app has an unresolved error (operator-repairs.ts
        // `repairStands`), whatever is said in it.
        await g.apply([
          ...old
            ? o.renews
              ? [{
                entity: { eid: task },
                doc: taskText(body),
                $actor: { by },
              }]
              : channel?.name == 'error'
              ? []
              : [reopened(task)]
            : [{
              entity: { eid: task },
              task: {},
              doc: taskText(body),
              ...REPORTED.has(channel?.name ?? '') ? { heard: {} } : {},
              filed: { project: space.eid },
              $actor: { by },
            }],
          ...newest ? [] : [{
            entity: { eid: crypto.randomUUID() },
            edge: { from: task, to: session },
            contains: {},
          }],
          carried,
        ], { trusted: true })
        let [row] = await g.get([task])
        let handoff = channel?.name == HANDOFF
        let root = handoff ? await rootAt(store, space.eid, held.person) : ''
        if (root && !await conversed(store, root)) {
          await started(root, held.person, space)
          await g.apply([await carrying(root, held, space, {}, true)], {
            trusted: true,
          })
        }
        let taken = await take(
          g,
          {
            ...reported(words),
            id,
            body: newest || handoff ? body : JSON.stringify({ task: row }),
            using: selected,
          },
          [
            carried,
            ...await more ?? [],
            ...root
              ? [handoffNote(
                root,
                id,
                by,
                `[Handoff from ${words.from}](${
                  chatPath(space.slug, task)
                }).\n\n${body}`,
              )]
              : [],
            ...old ? heard(g, session, task, body, { by }) : [],
          ],
          { trusted: true },
        )
        tell?.(session)
        return taken
      },
    }
  }

  // A call its talking model hears and speaks goes to the person's
  // conversation as passive context, starting no turn of the Operator's own
  // model: where it began, then each line as it was said, the caller's as
  // their words by phone and the talking model's as the Operator's own
  // (`notice.own`), so its next turn reads what it said as said by itself.
  // That notes of it were asked for is the system's line, as where it began
  // is.
  let note: Listens['note'] = async (held, space, text, o) => {
    if (o.apart) {
      let { apart: _, caption: __, ...line } = o
      await noting(held, space, text, line, o.call)
    }
    await noting(held, space, text, o)
  }
  let noting = async (
    held: Asker,
    space: Space,
    text: string,
    o: Parameters<Listens['note']>[3],
    call?: string,
  ) => {
    let { session, fresh } = await conversing(held, space, call)
    let marked = o.began || o.notes
    let browser = o.via == BROWSER_VOICE
    let framing = browser ? 'By voice in chat: ' : HEARD
    let began = browser ? 'They began a voice call in chat.' : CALLED
    let line = o.said ? { content: { body: text }, notice: { own: true } } : {
      content: { body: o.began ? began : o.notes ? NOTED : text },
      intake: { source: '' },
      notice: {},
      channel: channelOf(
        browser ? BROWSER_VOICE : 'voice',
        marked ? '' : framing,
      ),
      ...o.heard ? { heard: {} } : {},
    }
    await g.apply([
      ...fresh ? [fresh] : [],
      {
        entity: { eid: o.caption ?? crypto.randomUUID() },
        entry: {
          session,
          from: o.said
            ? 'your voice on the call'
            : marked
            ? 'the system'
            : browser
            ? 'the person on the voice call'
            : 'the person on the phone',
        },
        ...line,
        voice_call: {
          call: o.call,
          ...o.began ? { began: true } : {},
          ...o.via ? { via: o.via } : {},
          ...o.app ? { app: o.app } : {},
          ...o.notes ? { notes: true } : {},
          ...o.parts?.length ? { parts: o.parts } : {},
        },
        $actor: { by: o.said ? space.eid : held.person, via: session },
      },
    ], { trusted: true })
    tell?.(session, o.caption)
  }

  // The person's one conversation, begun where it has not been: `fresh` is
  // then what it carries on with, for the caller's write to apply.
  let conversing: Listens['conversing'] = async (held, space, call) => {
    let session = call
      ? callAt(space.eid, held.person, call)
      : await rootAt(store, space.eid, held.person)
    if (await conversed(store, session)) return { session }
    await readying(held, space)
    await started(session, held.person, space)
    return { session, fresh: await carrying(session, held, space, {}, !call) }
  }

  // A conversation an outside agent has with the Operator for the person
  // (@yaks/session `conversations`): theirs, in the model chosen for it,
  // with the files of theirs it names. Each begins as a fork of the
  // person's own conversation under a private task, which only its closing
  // notice reaches.
  let chats: Listens['chats'] = async (held, space, kept) => {
    // The space is the project it talks in, and the person its owner.
    await readying(held, space)
    return {
      ...conversant(store, { ...held, space: space.eid }),
      given: async (_, words) => {
        let asked = (words.using ?? {}) as Record<string, string | undefined>
        let selected = await chosen(
          await current(space.eid),
          asked.model,
          asked.provider,
          machines.serves(space, held.person),
          machines.first(space, held.person),
        )
        if (asked.model && selected.model != asked.model) {
          throw await unknown(asked.model, selected.provider)
        }
        let why = asked.model && held.withholds && withheld(
          held.withholds,
          (await listed(selected.model, selected.provider))?.modalities,
        )
        if (why) throw refuse('withheld', why)
        let files = await attached(
          held,
          space,
          words.files?.map((f) => f.address),
          kept,
        )
        // The agent's words are its own, said for the person (M-31958).
        let said = { ...words, by: held.actor ?? words.by }
        // Carried on, its own reads are looked up again; a chat being begun
        // looks its own up below.
        let carries = !!await keptBy(g, words.session)
        let { embed, share } = textEmbedding(space, words.body)
        return {
          words: {
            ...said,
            source: '',
            from: 'an outside agent',
            channel: channelOf(
              'connector',
              await agentSpeaks(held, space),
            ),
            using: usingOf(selected.model, selected.provider, asked.effort),
            files: files.map(attachedOf),
            with: { ...words.with, ...ranBy(held.run) },
          },
          beside: [
            await carrying(words.session, held, space, {}),
            ...await before(words.session, words.body, held, space, share),
            ...carries
              ? await readsBeside(
                words.session,
                words.body,
                space,
                false,
                embed,
              )
              : [],
          ],
        }
      },
      start: async (_, { words: { session }, said: body }) => {
        let task = conversationTask(session)
        // Begun already where a start was cut off before its words.
        if (!await conversed(store, session)) {
          await started(session, held.person, space)
        }
        let parent = await rootAt(store, space.eid, held.person)
        if (!await conversed(store, parent)) {
          await started(parent, held.person, space)
          let theirs = { ...held, withholds: undefined }
          await g.apply([await carrying(parent, theirs, space, {}, true)], {
            trusted: true,
          })
        }
        return [
          ...await chatFork(g, parent, session),
          ...await readsBeside(session, body, space, false),
          // The task and its link are one commit: unlinked, it reads as open
          // work, and the task review took it up beside this conversation.
          {
            entity: { eid: task },
            task: {},
            doc: taskText(body),
            filed: { project: space.eid },
            $actor: { by: held.actor ?? held.person },
          },
          {
            entity: { eid: derivedEid('operator-chat-task|' + session) },
            edge: { from: task, to: session },
            contains: {},
          },
        ]
      },
    }
  }

  // The model that answers words given naming `model` (and `from`, its
  // provider), else the Operator's own, with what any words given need
  // first: one its provider does not list is refused.
  let choose: Listens['choose'] = async (held, space, model, from) => {
    let selected = await readying(held, space, model, from)
    if (model && selected.model != model) {
      throw await unknown(model, selected.provider)
    }
    return selected
  }

  let arriving: Listens['arriving'] = async (session, entries) => {
    let held = arrivals.get(session)
    let input = await held?.input
    if (!held || !entries.some((b) => b.entity.eid == input)) return []
    if (arrivals.get(session) == held) arrivals.delete(session)
    let left = Math.max(0, held.until - Date.now())
    return reached('notes_arrived', await within(held.rows, left, []))
  }
  // The space a comment was written in and its writer, where they may write
  // there now.
  let commenter = async (comment: Bundle) => {
    let by = String(comp(comment, 'created')?.by ?? '')
    let eid = by && await spaceOf(store)
    let space = eid ? await dir().at(eid) : null
    if (!space || space.trashed) return
    return writes(await dir().role(space, by)) ? { by, space } : undefined
  }
  // The person a comment speaks for: its writer, or whoever the agent that
  // wrote it works for, by the session it was written through or by the row
  // the directory keeps of an outside agent.
  let speaker = async (comment: Bundle) => {
    let { by, via } = comp(comment, 'created') ?? {}
    // News the store itself wrote speaks for nobody.
    let here = comment.knock && !via ? await spaceOf(store) : undefined
    if (here && (!by || by == here)) {
      let space = await dir().at(here)
      return space && !space.trashed
        ? {
          by: undefined,
          space,
          agent: true,
          withholds: undefined,
          heard: false,
        }
        : undefined
    }
    let work = via ? await workingOf(store, String(via)) : undefined
    let [agent] = !work && by
      ? await platform(
        line`.entity.eid=${String(by)}&.acts_for&.fields=acts_for.person`,
      )
      : []
    let person = work?.person ?? comp(agent, 'acts_for')?.person
    let from = await commenter(
      person ? { ...comment, created: { by: person } } : comment,
    )
    return from && {
      ...from,
      agent: !!person,
      withholds: work?.withholds,
      // An outside agent's client reads what it likes before it writes.
      heard: !!comment.heard || !!agent ||
        !!work &&
          steered(await reach(store.g, String(via), { call: true }), undefined),
    }
  }
  // A task and the person's words it was filed for, as `person` may read them:
  // the entry they were said in, or the memory that keeps words found in none
  // (@yaks/task `requested`).
  let quoted = async (task: string, person: string, space: Space) => {
    let [role, cited] = await Promise.all([
      dir().role(space, person),
      g.read(line`.cites&.edge.from=${task}&.fields=edge.to&.limit=10`),
    ])
    let rows = await seenBy(store, { person, member: writes(role) }).get(
      [task, ...cited.map((b) => String(comp(b, 'edge')?.to))],
      ['doc', 'task_request', 'content', 'memory', 'feedback'],
    )
    return {
      task: rows.find((b) => b.entity.eid == task),
      request: rows.find((b) =>
        b.entity.eid != task &&
        (b.task_request && b.content || b.memory && b.feedback)
      ),
    }
  }
  // The framing of what `item` tells `session` of a task, and whether what it
  // quotes is hearsay, as reading the same rows with a tool would be.
  let framed = async (
    session: string,
    item: Bundle,
    person: string,
    space: Space,
  ) => {
    let on = comp(item, 'comment')?.target ?? comp(item, 'knock')?.about
    let [task] = on ? await g.get([String(on)]) : []
    let made = String(comp(task, 'created')?.via ?? '')
    let why = made && await conversationOf(g, made) == session
      ? 'this conversation filed'
      : comp(task, 'filed')?.assignee == person
      ? 'assigned to your person'
      : 'this conversation follows or spoke of'
    let id = task && (await called(g, [task.entity.eid])).get(task.entity.eid)
    let title = String(comp(task, 'doc')?.title ?? '')
    let quotes = task && await quoted(task.entity.eid, person, space)
    let says = String(comp(quotes?.task, 'doc')?.body ?? '')
    let body = says.trim() == title.trim() ? '' : brief(says)
    let asked = brief(String(
      comp(quotes?.request, 'content')?.body ??
        comp(quotes?.request, 'doc')?.body ?? '',
    ))
    let framing = newsOf(
      id ?? 'work',
      why,
      task && statusOf(g.vocab, task) || 'open',
      {
        title: item.comment ? title : '',
        body,
        asked,
      },
    )
    let sources = [
      ...body ? [quotes!.task!] : [],
      ...asked ? [quotes!.request!] : [],
    ]
    return { framing, heard: await hearsay(sources) }
  }
  // Whether `session` holds the task `comment` is on.
  let holds = async (session: string, comment: Bundle) => {
    let on = comp(comment, 'comment')?.target
    let [task] = on ? await g.get([String(on)], ['claim']) : []
    return comp(task, 'claim')?.session == session
  }
  // A session started on a comment works for whoever wrote it, with their
  // permissions. One already there works for its own person, so another
  // member's comment is hearsay to it, as a note from their thread is.
  let starts: Listens['starts'] = {
    // A helper on a machine is told there (`operator_machine_tell`).
    away: async (session) => !!await machineOf(g, session),
    opening: async (_task, comment) => {
      let from = await commenter(comment)
      if (!from) return
      let { by, space } = from
      let selected = await readying({ person: by }, space)
      return {
        persona: personaFor(space.eid),
        using: usingOf(selected.model, selected.provider),
        session: workingRow({ person: by, channel: COMMENT }),
        entry: { channel: channelOf(COMMENT) },
      }
    },
    admits: async (session, comment) => {
      let [from, o] = await Promise.all([
        speaker(comment),
        workingOf(store, session),
      ])
      if (!from || !o) return
      let own = !from.by || o.person == from.by
      // A knock is for someone who writes here now.
      if (
        comment.knock && !writes(await dir().role(from.space, o.person))
      ) return
      // Words `carrying` would refuse stay on the task, unsaid.
      if (!own && await onOwnMachine(g, session)) return
      // What moved on a task is the platform's word, whoever moved it.
      let news = !comment.comment
      // An agent's comment is work for whoever holds the task, and news to
      // anyone else: it comes as news does, so its turn reads the standing
      // brief and not the whole conversation (./operator-source.ts `UNASKED`).
      let told = news ||
        own && from.agent && !await holds(session, comment)
      let channel = !own
        ? THREAD
        : told
        ? 'tasks'
        : from.agent
        ? 'session'
        : COMMENT
      let quoting = told
        ? await framed(session, comment, o.person, from.space)
        : undefined
      return {
        entry: {
          channel: channelOf(
            channel,
            quoting
              ? quoting.framing
              : !own
              ? 'Another member of the space commented: '
              : from.agent
              ? 'An agent working for the same person commented on your task. Take it up as part of your work here: '
              : '',
          ),
          ...own && (news || from.agent) ? { system: {} } : {},
          ...!own || from.heard || quoting?.heard ? { heard: {} } : {},
        },
        beside: [
          await carrying(
            session,
            {
              person: o.person,
              // An agent's comment never frees what either withholds.
              ...from.agent ? { withholds: from.withholds ?? o.withholds } : {},
            },
            from.space,
            { channel, other: !own },
          ),
        ],
      }
    },
  }
  // The person's one conversation, where they write in the space and have
  // begun it.
  let mainOf = async (person: string) => {
    let eid = await spaceOf(store)
    let space = eid ? await dir().at(eid) : null
    if (!space || space.trashed) return
    if (!writes(await dir().role(space, person))) return
    let root = await rootAt(store, space.eid, person)
    return (await g.get([root], ['native']))[0]?.native ? root : undefined
  }
  let telling: Listens['telling'] = {
    bus: false,
    // A question put to a person is in their Updates.
    stands: (person, task) =>
      task.decision && !task.decided && !task.cancelled
        ? undefined
        : mainOf(person),
    heir: async (watcher) => {
      let person = (await workingOf(store, watcher))?.person
      return person ? mainOf(person) : undefined
    },
    apart: (task) => CARRIED.some((c) => !!task[c]),
    // An outside agent, and most people, are named in the directory alone.
    called: async (actor) => {
      let [row] = await platform(
        line`.entity.eid=${actor}&?acts_for&?doc&?space&?operator`,
      )
      return row &&
          writerName(row, (r) => String(comp(r, 'doc')?.title ?? '')) ||
        undefined
    },
  }
  return {
    starts,
    telling,
    listening,
    tasking,
    conversing,
    note,
    chats,
    choose,
    started,
    readying,
    arriving,
  }
}
