// Who an Operator's conversations may raise something with (T-151880,
// T-2079); the raising and the answer coming back are @yaks/session's
// (@yaks/session/escalate). Someone who is not a member of the space (a
// stranger who writes, someone replying to a letter or text the Operator sent
// for a person, a Discord account linked to nobody here) is answered in their own
// conversation, a helper with a guest's tools and only their permissions
// (D-151808), never by the Operator as it works for the space's people. What
// needs more than that conversation can do, it raises (`escalate`): a short
// request in its own words, a decision in the Updates of the person a reply
// was sent for, or else of everyone who may answer it (operator-route.ts
// `route`): the member the writer says they are, or everyone whose role
// allows it. It starts no turn until one of them answers it there (`taken`),
// so a stranger spends nothing of the space's by raising; and a conversation
// has one open at a time, what it raises meanwhile added to it. Taken up, it
// is the Operator's own member-side work, decided with that person's tools,
// a step removed from the writer's words. What comes back is only what the
// first of them to answer chooses to say (`escalation_answer`), a note in the
// writer's conversation that starts no turn, and the rest are told it is
// answered. Each side's words say where they came from (operator-framings.ts
// `framings`, operator-draw.ts `VIA`).
import { owns } from './operator-access.ts'
import { addressed, type Bundle, type Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { short } from '@yaks/id'
import { line as q } from '@yaks/query'
import { type Tool, type ToolContext, topOf } from '@yaks/session'
import type { Give } from './operator-given.ts'
import type { Role, Space } from '@yaks/platform/directory-types'
import type { Request } from './operator-receive.ts'
import type { OperatorStore } from './operator-store.ts'
import { rootAt, whoseOf, writerOf } from './operator-root.ts'
import { type Platform, posting } from '@yaks/chat'
import { privateIn } from './operator-rooms.ts'
import { accountLink } from '@yaks/platform/routes'
import { type Member, needOf, route } from './operator-route.ts'
import { allows } from '@yaks/platform/directory-types'
import { refuse } from '@yaks/tools/arguments'
import type { Directory } from '@yaks/directory/directory'
import {
  answer,
  answered,
  closing,
  copyOf,
  type Escalating,
  escalationOf,
  noteIn,
  openFrom,
  raise,
  raisedWith,
  raisedWords,
  type Recipient,
  takenOf,
} from '@yaks/session/escalate'
import { inputOf, itemAt } from '@yaks/session/intake'
import { escalationsMoved } from './operator-escalation-move.ts'
import { ASKED, askedOf } from './operator-arrival.ts'

type Store = OperatorStore

/** What the host lends a conversation that raises something: the directory,
 * the chat platforms it hears by name, and the site a link opens on. */
export type Raising = {
  dir: Pick<Directory, 'known' | 'roles' | 'persons'>
  platforms: ReadonlyMap<string, Platform>
  home: string
}

let part = <T>(b: Bundle | undefined, name: string) => b?.[name] as T

/** What an outsider's letter or text answers of the Operator's, and the
 * address it came from: a letter by what it replies to, a text by what its
 * item is about, as a letter's request was before its door took it in itself
 * (operator-hearing.ts `taking`). Nothing for a row that answers none. */
let replyOf = (
  row?: Bundle,
): { about: string; address?: string } | undefined => {
  let request = askedOf(row) as Request | undefined
  let mail = part<Comp | undefined>(row, 'mail')
  if (request) {
    let { channel, about } = request
    // A letter's sender is its own to say.
    let address = request.address ??
      (mail?.from ? String(mail.from).trim().toLowerCase() : undefined)
    return (channel == 'letter' || channel == 'texted') && about
      ? { about, address }
      : undefined
  }
  return mail?.reply_to && !row!.deliver
    ? {
      about: String(mail.reply_to),
      address: String(mail.from).trim().toLowerCase(),
    }
    : undefined
}

// The row `id` names, read in full, and its request.
let named = async (store: Store, id: string) => {
  let [row] = await store.g.get(await addressed(store.g, [id]))
  return { row, request: part<Request | undefined>(row, 'operator_request') }
}

// An id for what a call writes, the same each time the call is replayed.
let once = (what: string, context?: ToolContext) =>
  derivedEid(
    `operator-${what}|${context?.call?.entity.eid ?? crypto.randomUUID()}`,
  )

// The refusal of a reply id this conversation has none of, naming where one
// comes from and the conversation's own.
let noReply = async (store: Store, session: string, id: unknown) => {
  let rows = await store.g.read(
    q`.entry.session=${session} .intake.item .channel.name=letter,texted .order=-entry.seq .limit=20 .fields=intake.item`,
  )
  let items = await store.g.get(
    rows.map((r) => String(part<Comp>(r, 'intake').item)),
  )
  let ids = items.filter((r) => replyOf(r)).slice(0, 5)
    .map((r) => `${kindOf(r)} ${short(r.entity.eid)}`)
  return `There is no reply ${id} of yours. A reply's id is the one its ` +
    'words come with in this conversation ("Their reply is letter …, the ' +
    'id to name for it"). ' +
    (ids.length
      ? `Yours, newest first: ${ids.join(', ')}.`
      : 'No reply has reached this conversation yet.')
}

/** What a reply was to: a letter or a text. */
export let kindOf = (reply?: Bundle): 'text' | 'letter' =>
  askedOf(reply)?.channel == 'texted' ? 'text' : 'letter'

// Everyone who may answer what the writer of conversation `from` raises:
// the member they say they are (`claims`, a name or an address), else
// everyone whose role allows it, by the one rule (operator-route.ts).
let answerers = async (
  store: Store,
  { dir, platforms }: Raising,
  space: Space,
  person: string,
  from: string,
  claims?: string,
) => {
  let seats = await dir.roles(space)
  let named = claims?.trim().toLowerCase()
  let people = named ? await dir.persons(seats.map((s) => s.person)) : null
  // By their address, their name, or their first name, where one has it.
  let goes = (s: Member) => {
    let k = people!.get(s.person)
    let name = k?.name?.toLowerCase()
    return [k?.email?.toLowerCase(), name, name?.split(/\s+/)[0]]
      .includes(named)
  }
  let matched = named ? seats.filter(goes) : []
  if (named && matched.length != 1) {
    throw refuse(
      'missing',
      matched.length
        ? `More than one in ${space.slug} goes by ${claims}; name their address.`
        : `Nobody in ${space.slug} goes by ${claims}.`,
    )
  }
  let claimed = matched[0]?.person
  let { approvers } = route({
    person: claimed ?? person,
    seats,
    private: await privateIn(store, platforms, from),
  })
  return approvers.filter((p) => p != person)
}

/**
 * Where the writer of conversation `from` spoke last from a chat account
 * linked to nobody here, a message in that room for them alone with a link
 * that links the account to them (./manage-account.ts `linkFrom`): it opens on the
 * platform's own confirm step, and once it is theirs, what they asked goes
 * on as theirs (`linkedTo`). Sent the moment their identity is needed, so
 * nobody has to go find a setting. The words for the model, or nothing.
 */
let verifying = async (
  store: Store,
  space: Space,
  from: string,
  { home, platforms }: Raising,
  id: string,
) => {
  let [entry] = await store.g.read(
    q`.entry.session=${from}&.intake.item&.order=-entry.seq&.limit=1&.fields=intake.item`,
  )
  let item = part<Comp | undefined>(entry, 'intake')?.item
  let [said] = item ? await store.g.get([String(item)]) : []
  let message = part<Comp | undefined>(said, 'chat_message')
  let [account] = message?.author
    ? await store.g.get([String(message.author)])
    : []
  let who = part<Comp | undefined>(account, 'chat_account')
  let platform = platforms.get(String(message?.via ?? ''))
  let [room] = message?.room ? await store.g.get([String(message.room)]) : []
  if (!platform?.user || !who?.id || !message?.room) return ''
  let link = accountLink(home, platform.user, space.slug)
  // A direct room is one person's already.
  let to = part<Comp | undefined>(room, 'chat_room')?.server
    ? String(who.id)
    : undefined
  await store.g.apply(
    posting(platform, said!, {
      eid: id,
      text:
        `To show it's you, link your ${platform.title} account to yaks.app: [Link my ${platform.title} account](${link.href}). It opens on ${platform.title}'s own confirm step, and then what you asked goes on as yours.`,
      ...to ? { to } : {},
    }),
    { trusted: true },
  )
  return ` A link to link their ${platform.title} account to themselves was sent to them${
    to ? ' privately in the room' : ''
  }; once they do, what they asked comes back to their own conversation if their role allows it. Tell them in a line to tap it.`
}

// The copy a conversation's words name: the copy itself, or the request it
// was taken up with.
let copyNamed = async (store: Store, id: string) => {
  let { row, request } = await named(store, id)
  if (escalationOf(row)) return row
  if (request?.channel != 'escalated' || !request.raised) return undefined
  let [copy] = await store.g.get([copyOf(request.raised, request.person)])
  return copy
}

/** The request a session's conversation is answering: the one its newest words
 * came in, whose page it may ask and whose escalation an approval it asks is
 * part of. Words about their copy of an escalation answer that; words that came
 * by any other channel that keeps no request (operator-hearing.ts `hear`)
 * answer none, though an older request is here. */
export let answeringAt = async (
  store: Store,
  session: string,
): Promise<
  Pick<Request, 'channel' | 'person'> & Partial<Request> | undefined
> => {
  let item = await itemAt(store.g, await topOf(store.g, session))
  if (!item) return
  let [row] = await store.g.get([item], [...ASKED, 'escalation', 'filed'])
  let raised = escalationOf(row)?.raised
  return askedOf(row) as Request | undefined ??
    (raised
      ? { channel: 'escalated', person: raisedWith(row), raised }
      : undefined)
}

// What this host lends @yaks/session's escalation: each person's conversation
// with the Operator, and what they are called. Its words are the space's own.
let hosting = (
  store: Store,
  dir: Pick<Directory, 'known'>,
  space: string,
): Escalating => ({
  by: space,
  at: (person) => rootAt(store, space, person),
  name: async (person) => (await dir.known(person))?.name || 'the person',
  role: (e) =>
    e.about
      ? 'the person you sent it for'
      : "one of the space's people who may answer it",
})

// Whom a reply is raised with: the person the letter or text it answers was
// sent for. Only a reply of `person`'s own conversation.
let repliedTo = async (
  store: Store,
  space: string,
  person: string,
  from: string,
  reply: string,
): Promise<Recipient> => {
  let { row } = await named(store, reply)
  let answers = replyOf(row)
  if (!answers || !await owns(store, row.entity.eid, { person, space })) {
    throw refuse('missing', await noReply(store, from, reply))
  }
  let [sent] = await store.g.get([answers.about])
  let kind = kindOf(row)
  let member = String(
    (kind == 'text'
      ? part<Comp | undefined>(sent, 'text')?.for
      : part<Comp | undefined>(sent, 'operator_letter')?.person) ?? '',
  )
  if (!member || member == person) {
    throw refuse(
      'missing',
      `That ${kind} was sent for nobody else to raise it with.`,
    )
  }
  return {
    person: member,
    about: row.entity.eid,
    ...answers.address ? { address: answers.address } : {},
  }
}

/**
 * The `escalate` tool of a conversation with someone who is not a member of
 * the space: it raises what needs more than their guest's tools with each
 * person who may answer it, as a decision in their Updates, which starts no
 * turn until they answer it ({@link taken}). One conversation has one
 * escalation open at a time: what it raises while one is folds in as space
 * allows.
 */
export let escalate = (
  store: Store,
  host: Raising,
  space: Space,
): Tool => ({
  name: 'escalate',
  title: "Raise it with the space's people",
  step: {
    doing: 'Asking the people of your space…',
    done: 'Asked the people of your space',
    icon: 'ask',
  },
  description:
    "Raise what the person you are talking with needs and you cannot do with their guest's tools: a question only one of the space's people can answer, something that needs their choice, their data or their permissions, or a time a writer proposes. Say it in your own words, in a line or two: who asked and what they want, never their message pasted in. It reaches the Updates of everyone in the space whose role allows it; with `claims`, when the writer says they are one of the space's people, of that person, who confirms it is them; naming the letter or text id a writer's reply came with, of the person you sent it for. Whoever takes it up decides it with their own permissions. What the first of them to answer chooses to tell you comes back here as a note, and starts nothing; tell the writer you have passed it on, and promise nothing for the space's people. This conversation has one escalation open at a time: raising more while it is open adds what fits to it.",
  parameters: {
    type: 'object',
    properties: {
      reply: {
        type: 'string',
        description:
          "The letter or text id of the writer's reply, as their words name it, when they replied to what you sent for someone.",
      },
      claims: {
        type: 'string',
        description:
          'The name or email address of the member of the space the writer says they are, when they say so.',
      },
      say: {
        type: 'string',
        description: 'Who asked and what they want, in a line or two.',
      },
    },
    required: ['say'],
  },
  run: async (args, context) => {
    let say = String(args.say ?? '').trim()
    if (!say) throw refuse('arguments', 'Say what to raise.')
    await escalationsMoved(store)
    let { person } = await whoseOf(store, context)
    // The answer goes to their own conversation, which outlasts a call's.
    let from = await rootAt(store, space.eid, person)
    let here = context?.session ? await topOf(store.g, context.session) : from
    let reply = args.reply == null ? '' : String(args.reply)
    let recipients = async (): Promise<Recipient[]> => {
      if (reply) return [await repliedTo(store, space.eid, person, from, reply)]
      let to = await answerers(
        store,
        host,
        space,
        person,
        from,
        args.claims == null ? undefined : String(args.claims),
      )
      if (!to.length) {
        throw refuse(
          'missing',
          `${space.slug} has nobody else to raise it with.`,
        )
      }
      let address = await writerOf(store, host.dir, person, here)
      return to.map((person) => ({ person, address }))
    }
    let { escalation, folded, full } = await raise(
      store.g,
      hosting(store, host.dir, space.eid),
      { raised: once('escalated', context), from, say, via: context?.session },
      recipients,
    )
    // A conversation apart from that one, as an unvouched caller's is
    // (./operator-root.ts `callAt`), is told nothing of what it raised before.
    if (folded != null && here == from) {
      return JSON.stringify({ escalation, folded }) +
        (full
          ? ' The open escalation is full. It records that more was said. Wait for someone to answer before adding more.'
          : ' It is added to what this conversation raised already, which is still open; it reaches the same people.')
    }
    // A member (a viewer) is who they are already.
    let known = !!reply ||
      (await host.dir.roles(space)).some((s) => s.person == person)
    return JSON.stringify({ escalation }) + (known ? '' : await verifying(
      store,
      space,
      from,
      host,
      derivedEid(`${escalation}|verify`),
    ))
  },
})

/**
 * A copy of an escalation answered in its person's Updates (the
 * `operator_escalation_take` effect): let go, it is closed for everyone
 * (@yaks/session/escalate `answered`); taken up, it starts their turn on it,
 * on the `escalated` channel, with what they answered.
 */
export let taken = async (
  store: Store,
  dir: Pick<Directory, 'known'>,
  eid: string,
  give: Give,
): Promise<void> => {
  await escalationsMoved(store)
  let [row] = await store.g.get([eid], ['filed'])
  let space = String(part<Comp | undefined>(row, 'filed')?.project ?? '')
  let up = await answered(store.g, hosting(store, dir, space), eid)
  if (!up) return
  let { from, raised, about, address } = up.escalation
  let telling = {
    person: up.person,
    channel: 'escalated',
    from,
    raised,
    ...about ? { about } : {},
    ...address ? { address } : {},
    ...up.answer ? { answer: up.answer } : {},
  }
  await give(telling, up.say, { entity: { eid: up.item } })
}

/**
 * The `escalation_answer` tool of a person's conversation: what it chooses to
 * tell the conversation that raised something with it, a note there that
 * starts no turn.
 */
export let escalationAnswer = (
  store: Store,
  ctx: { dir: Pick<Directory, 'known'> },
  space: Space,
): Tool => ({
  name: 'escalation_answer',
  title: 'Answer the conversation that raised it',
  step: {
    doing: 'Answering the conversation that asked…',
    done: 'Answered the conversation that asked',
    icon: 'chat',
  },
  description:
    "Tell the conversation that raised something with you (an escalation, from your conversation with someone who is not a member here) what you choose to say: what was decided, or what to tell its writer when they write again. It was raised with everyone who may answer it, and the first to answer answers it for the rest, who are told so. Only these words cross. That conversation has only the writer's permissions, so send nothing of the person's that the writer should not know. When you act, write back to the writer yourself, on the thread; this only tells the other conversation, and starts no turn there.",
  parameters: {
    type: 'object',
    properties: {
      escalation: {
        type: 'string',
        description: 'The escalation id, as its words name it.',
      },
      say: { type: 'string', description: 'What to tell that conversation.' },
    },
    required: ['escalation', 'say'],
  },
  run: async (args, context) => {
    let say = String(args.say ?? '').trim()
    if (!say) throw refuse('arguments', 'Say what to tell them.')
    await escalationsMoved(store)
    let { person } = await whoseOf(store, context)
    let row = await copyNamed(store, String(args.escalation ?? ''))
    if (!row || raisedWith(row) != person) {
      throw refuse(
        'missing',
        `Nothing was raised with you as ${args.escalation}.`,
      )
    }
    let { from, answered_by: first } = escalationOf(row)!
    if (first && first != person) {
      let who = (await ctx.dir.known(first))?.name || 'someone else'
      throw refuse(
        'conflict',
        `${who} answered escalation ${args.escalation} already; it is theirs.`,
      )
    }
    let host = hosting(store, ctx.dir, space.eid)
    if (first) {
      // Theirs already: only more words for that conversation.
      await store.g.apply([
        noteIn(
          host,
          once('escalation', context),
          from,
          `your conversation with ${await host.name(person)}`,
          say,
          context?.session,
        ),
      ], { trusted: true })
      return JSON.stringify({ told: from })
    }
    await answer(store.g, host, row, { say, via: context?.session })
    return JSON.stringify({ told: from })
  },
})

// The approvals asked while answering escalation `raised` and still open,
// with the decisions asking their other approvers: each cancelled, and each
// of those approvers told it went through as `name`'s.
let withdrawn = async (
  store: Store,
  space: string,
  raised: string,
  name: string,
) => {
  let approvals = (await store.g.read(
    q`.operator_approval.raised=${raised}&*`,
  )).filter((b) => !b.verified && !b.declined && !b.cancelled)
  let rows: Bundle[] = []
  for (let a of approvals) {
    let { say } = part<{ say: string }>(a, 'operator_approval')
    let asks = (await store.g.read(
      q`.approval_ask.approval=${a.entity.eid}&*`,
    )).filter((b) => !b.decided && !b.cancelled)
    rows.push(
      ...[a, ...asks].map((b) => ({
        entity: { eid: b.entity.eid },
        cancelled: {},
        $actor: { by: space },
      })),
      // Told in their conversation, where they have one; the decision
      // leaves their Updates either way.
      ...(await Promise.all(asks.map(async (b) => {
        let session = await rootAt(
          store,
          space,
          String(part<Comp>(b, 'filed').assignee),
        )
        let [there] = await store.g.get([session], ['session'])
        return there?.session
          ? [noteIn(
            { by: space },
            derivedEid(`operator-linked|${b.entity.eid}`),
            session,
            'the system',
            `${name} linked their chat account to themselves, so what you were asked to approve ("${say}") went through as theirs, within their role, and no longer waits on you.`,
          )]
          : []
      }))).flat(),
    )
  }
  return rows
}

/**
 * A chat account the guest `guest` spoke as is linked to `person` now: what
 * that guest raised and nobody answered is re-read as theirs. Within their
 * role (operator-route.ts), it no longer waits on anyone: each copy is
 * closed, any approval asked while answering it is cancelled, its people are
 * told, and it comes back to the person's own conversation to do. Beyond it,
 * it stays with those whose role allows it.
 */
export let linkedTo = async (
  store: Store,
  at: Pick<Space, 'eid'>,
  guest: string,
  { person, role, name }: { person: string; role: Role | null; name: string },
  give: Give,
): Promise<string[]> => {
  let space = at.eid
  let from = await rootAt(store, space, guest)
  await escalationsMoved(store)
  let open = await openFrom(store.g, from)
  if (!open.length) return []
  if (!allows(role, needOf())) return []
  let groups = Map.groupBy(open, (b) => escalationOf(b)!.raised)
  let back: string[] = []
  for (let [raised, copies] of groups) {
    let first = escalationOf(copies[0])!
    let id = derivedEid(`operator-linked|${raised}`)
    // Given first: were it closed first and the words then failed, linking
    // again would find nothing open to give.
    let telling = {
      person,
      channel: 'linked',
      ...first.address ? { address: first.address } : {},
    }
    if (
      !await give(telling, raisedWords(copies[0]), { entity: { eid: id } })
    ) continue
    back.push(inputOf(id))
    await store.g.apply([
      ...closing(copies, person),
      // Those who took it up are told in their conversation.
      ...await Promise.all(
        copies.filter((b) => b.decided).map(async (b) =>
          noteIn(
            { by: space },
            derivedEid(`operator-linked|${b.entity.eid}`),
            await rootAt(store, space, raisedWith(b)),
            'the system',
            `${name} linked ${
              first.address ?? 'their chat account'
            } to themselves, so what was raised with you as escalation ${
              short(takenOf(b.entity.eid))
            } is theirs to decide now, within their role, and no longer yours.`,
          )
        ),
      ),
      ...await withdrawn(store, space, raised, name),
    ], { trusted: true })
  }
  return back
}
