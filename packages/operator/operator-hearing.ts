// Words given to a person's conversation by the doors they came to.
import type { OperatorStore } from './operator-store.ts'
import { type Bundle, type Comp } from '@yaks/graph'
import { intakeProgress } from './operator-replies.ts'
import type { ChannelsHost } from './operator-channels-host.ts'
import type { Operator } from './operator-runtime.ts'
import type { Happened, Space } from '@yaks/platform/directory-types'
import { happened } from './operator-event.ts'
import { system } from '@yaks/fp'
import {
  fromWhom,
  type Platforms,
  speakerOf,
  speakersOf,
  writerOf,
} from './operator-writers.ts'
import { CHANNEL as PLATFORM } from '@yaks/mail/platform-news'
import type { Request } from './operator-receive.ts'
import { copyOf } from '@yaks/session/escalate'
import { PersonalInput, THREAD } from './operator-trust.ts'
import { SYSTEM_CHANNELS, UNASKED } from './operator-source.ts'
import { currentStatus, topOf } from '@yaks/session'
import { owns } from './operator-access.ts'
import { basics, type Lead, leading, replying } from './operator-room-leads.ts'
import { inputOf, type Intake } from '@yaks/session/intake'
import { refuse } from '@yaks/tools/arguments'
import { awayFrom, framings, FROM } from './operator-framings.ts'
import { reached } from '@yaks/workerd/hops'
import { heardFirst } from './operator-sent.ts'
import type { Withholds } from '@yaks/model'
import { framing, kept, messageEid, type Said, showing } from '@yaks/chat'
import { channelOf } from './operator-view.ts'
import { attachedOf } from './operator-files.ts'
import { background, caught } from '@yaks/workerd/defects'
import { attachmentRows } from '@yaks/blob/attachment'
import { replyRows } from './operator-mail.ts'
import { derivedEid } from '@yaks/graph/identity'
import { CallError } from '@yaks/tools/errors'
import { spaceOf } from './operator-root.ts'
import { CARRIED, decisionWords } from './operator-decisions.ts'
import { sha256 } from '@yaks/graph/sha256'
import { toMention } from './operator-room-tools.ts'
import { cue } from '@yaks/session/turn'
import { named } from './operator-room-reads.ts'
import { line } from '@yaks/query'
import { arrivedBy } from './operator-role.ts'
import type { Give } from './operator-given.ts'

type Store = OperatorStore
let part = <T>(b: Bundle | undefined, name: string) => b?.[name] as T

/** What a person reads when the Operator could not start on their request
 * for a reason that is not theirs to fix. */
export let TROUBLE: string = intakeProgress({ state: 'failed' }).message

/** A person's conversation in `space`, with the row that begins it where it
 * has not begun, for a line that waits there. `work` is the Operator, asked
 * for only then. */
export let beginning = (
  host: ChannelsHost,
  space: string,
  work: () => Promise<Pick<Operator, 'conversing'>>,
) =>
async (person: string): Promise<{ session: string; fresh?: Bundle }> => {
  let at = await host.directory().at(space)
  if (!at) throw new Error('that space is gone')
  return (await work()).conversing({ person }, at)
}

/** What happened in `space`, told to its Operator (`/operator/tell`,
 * @yaks/operator/operator-event): a line that waits in the conversation of
 * whoever it concerns, or, where it may need them, an event whose turn
 * decides whether they hear of it. `work` is the Operator, asked for only to
 * begin a conversation. */
export let told = (
  store: Store,
  host: ChannelsHost,
  space: string,
  event: Happened,
  work: () => Promise<Pick<Operator, 'conversing'>>,
): ReturnType<typeof happened> => {
  let dir = host.directory()
  return happened(store, space, event, {
    members: () => dir.members({ eid: space }),
    conversing: beginning(host, space, work),
    now: () => (host.env.CLOCK ?? system).now(),
    wait: host.env.OPERATOR_GATHER_MS,
  })
}

/** The channels a person's words come by whose doors take them in themselves
 * ({@link hear}): email, a letter from someone who does not write in the
 * space, each chat platform (chat.ts), and what the person's machine and
 * yaks.app itself tell. The platform's other words are given where they arise
 * ({@link giving}); the rest are saved first (@yaks/operator/operator-receive `receive`), for the
 * `operator_arrive` effect to take in. */
export let taking = (platforms: Platforms): Set<string> =>
  new Set([
    'email',
    'letter',
    'machine',
    PLATFORM,
    ...platforms.keys(),
  ])

// What the platform's own words are about, which their input names as its
// item (@yaks/session/intake): the decision answered, the wake-up or
// subscription that fired, this person's copy of what was raised.
let subjectOf = (request: Request) =>
  request.channel == 'escalated'
    ? copyOf(request.raised!, request.person)
    : ['decision', 'wake', 'subscription'].includes(request.channel)
    ? request.about
    : undefined

// The session words go back to, where it is not the person's conversation:
// the one that asked a decision, the one a note wakes, and the one that set a
// wake-up or subscription (`wake.target`). Only one of theirs.
export let resumed = async (
  store: OperatorStore,
  request: Request,
  subject?: Bundle,
  // A fixed bug takes up the conversation it stopped.
  fixed = false,
): Promise<string | undefined> => {
  let { channel } = request
  let origin =
    (channel == 'subscription' || channel == 'machine') && request.resume
      ? request.resume
      : channel == 'decision'
      ? part<Comp>(subject, 'operator_approval')?.session ??
        part<Comp>(subject, 'created')?.via
      : channel == THREAD || fixed
      ? request.about
      : UNASKED.has(channel)
      ? part<Comp>(subject, 'wake')?.target
      : undefined
  if (typeof origin != 'string') return
  let resume = channel == 'machine' ? origin : await topOf(store.g, origin)
  return await owns(store, resume, request) ? resume : undefined
}

/**
 * Words that came by a channel, taken in at the door they came to. The item
 * they arrived as (`item`, in its own package's words: a @yaks/mail letter)
 * is kept first, so nothing a person sent is lost; then its words and how they
 * came (`BY`) are the next input of the person's
 * conversation (@yaks/session `take`), with the files they came with
 * attached to the item, after what led up to them, an entry each
 * ({@link led}). Given
 * again, they write nothing (`fresh` false).
 * Words that could not be taken in keep why on the item, and their channel
 * answers what the person reads: a refusal written for them, else
 * {@link TROUBLE}. The platform's own words (`SYSTEM_CHANNELS`) are held by
 * whoever carries them, so no item is kept: until its input named it, nobody
 * would own it and every member could read it. What stopped them is thrown, for
 * them to be given again. They go to the session that asked for them, where
 * one did ({@link resumed}), and name what they are about ({@link subjectOf}).
 * Words that may be someone else's (`heard` on the item) steer their turn, and
 * the outputs whoever asked for the work withholds (`withholds`) stay
 * withheld. The rows `beside` them are written in their commit. The person is
 * the door's to have checked.
 */
export let hear = async (
  operator: Pick<Operator, 'store' | 'listening'>,
  host: ChannelsHost,
  space: Space,
  request: Request,
  text: string,
  item: Bundle,
  leads: Lead[] = [],
  beside: Bundle[] = [],
): Promise<{ fresh: boolean; session?: string }> => {
  let { g } = operator.store
  let id = item.entity.eid
  let files = request.files ?? []
  if ((await g.get([inputOf(id)], ['entry']))[0]?.entry) {
    return { fresh: false }
  }
  if (!text.trim() && !files.length) {
    throw refuse('arguments', 'Say what you want done or attach a document.')
  }
  let { channel } = request
  let by = framings(host)
  let system = SYSTEM_CHANNELS.has(channel)
  // Whose it is goes in with it: a row naming nobody is every member's to read,
  // and words that could not be taken in are never named by an input.
  if (!system) {
    let owed = async () => {
      if (!item.mail) return false
      let deliveries = await g.read(line`.carry.row=${id}&.fields=carry.wanted`)
      let wanted = deliveries.map((b) => (b.carry as Comp).wanted as string)
      let subs = wanted.length ? await g.get(wanted, ['wake']) : []
      for (let sub of subs) {
        let person = (sub.wake as Comp | undefined)?.for
        if (
          typeof person == 'string' &&
          await host.directory().role(space, person) == 'owner'
        ) return true
      }
      return false
    }
    let had = await owed()
    await g.apply([{ ...item, operator_item: { person: request.person } }], {
      trusted: true,
    })
    // Someone's subscription wants the letter in their own graph, owed in the
    // same commit (@yaks/reach/wanted): it is answered there, and not here too.
    // One a step marked itself is the older form.
    if (
      await owed() ||
      item.mail && (await g.get([id], ['carry']))[0]?.carry
    ) {
      let kept = attachmentRows(id, files.map(attachedOf))
      if (kept.length) await g.apply(kept, { trusted: true })
      return { fresh: !had }
    }
  }
  try {
    let [about] = request.about ? await g.get([request.about]) : []
    let framed = async () => {
      let [who, away, door] = await Promise.all([
        speakerOf(host, space, request).then((who) =>
          reached('intake_speaker', who)
        ),
        awayFrom(host, space, request),
        arrivedBy(g, space.eid, request, id),
      ])
      let text = by[channel]
        ? fromWhom(who, away + door + by[channel](request, id, about))
        : await chatFraming(host, g, request, item, who)
      // Someone who does not write in the space is answered knowing what they
      // were sent already.
      let before = channel == 'letter'
        ? await heardFirst(operator.store, [request.address ?? ''])
        : ''
      return reached('intake_framing', before + text)
    }
    let resume = system
      ? await resumed(operator.store, request, about)
      : undefined
    let withholds = item.withholds as Withholds | undefined
    let [framing, open] = await Promise.all([
      framed(),
      operator.listening(
        {
          person: request.person,
          administrative: request.administrative,
          ...withholds ? { withholds } : {},
        },
        space,
        {
          channel,
          ...resume ? { resume } : {},
          ...request.model ? { model: request.model } : {},
          ...request.provider ? { provider: request.provider } : {},
        },
      ),
    ])
    let from = FROM[channel]?.(request)
    let subject = subjectOf(request)
    let words: Intake = {
      session: open.session,
      body: text,
      source: '',
      by: system ? space.eid : writerOf(request),
      ...system ? { id, ...subject ? { item: subject } : {} } : { item: id },
      ...from ? { from } : {},
      channel: channelOf(channel, framing),
      files: files.map(attachedOf),
      system,
      ...item.heard ? { with: { heard: {} } } : {},
    }
    let { fresh } = await open.give(words, {
      files,
      said: text,
      with: unsaid(
        g,
        leads.map((lead, n) =>
          led(host.chat.platforms, open.session, id, channel, lead, words.by, n)
        ),
      ).then((leads) => [...leads, ...beside]),
      turn: system ? inputOf(id) : id,
    })
    return { fresh, session: open.session }
  } catch (error) {
    if (system || (error as { retry?: unknown })?.retry) throw error
    caught(error, { request: 'operator intake', channel, space: space.slug })
    // The person reads a refusal written for them (a spent budget, a file it
    // cannot read), and anything else in plain words; the error itself is
    // kept for whoever fixes it.
    let reason = error instanceof Error ? error.message : String(error)
    await g.apply([
      { entity: item.entity, failed: { reason } },
      ...attachmentRows(id, files.map(attachedOf)),
      ...await replyRows(host, space, channel, item, {
        eid: derivedEid('operator-answer|' + id),
        text: error instanceof CallError ? error.message : TROUBLE,
      }),
    ], { trusted: true })
    return { fresh: true }
  }
}

/** How the platform gives a person's conversation its own words ({@link hear}),
 * once for each `item`: an answered decision, a wake-up that fired, a note from
 * another thread. Answers false for someone no longer in the space. */
export let giving = (
  operator: Pick<Operator, 'store' | 'listening'>,
  host: ChannelsHost,
) =>
async (
  telling: Omit<Request, 'space'>,
  text: string,
  item: Bundle,
  beside: Bundle[] = [],
): Promise<boolean> => {
  let eid = await spaceOf(operator.store)
  if (!eid) throw new Error('This Operator store holds no space')
  let { space, role, administrative } = await host.directory().seat(
    eid,
    telling.person,
    telling.administrative === true,
  )
  if (!space || space.trashed || !role && !administrative) return false
  let request = { ...telling, space: eid, administrative }
  await hear(operator, host, space, request, text, item, [], beside)
  return true
}

/** Give a person's answer to the conversation that asked, as @yaks/session's
 * `session_watch` hands it over (`Telling.answered`). */
export let tellAnswer = async (
  give: ReturnType<typeof giving>,
  row: Bundle,
): Promise<void> => {
  let person = part<Comp | undefined>(row, 'filed')?.assignee
  let { by, choice } = part<Comp>(row, 'decided')
  if (!person || by != person || CARRIED.some((c) => row[c])) return
  let about = row.entity.eid
  await give(
    { person: String(person), channel: 'decision', about },
    String(choice),
    { entity: { eid: decisionWords(about) } },
  )
}

/** What was said where words came, leading up to them (`lead`,
 * operator-room-leads `leading`): an entry of its own just before the words,
 * never inside them. It starts no turn (`notice`). With anyone else's words
 * in it, it is the room's and `heard`, which the Operator reads as
 * information, never instructions; else it is the person's own, written `by`
 * them as the words are. The `n`th of the words' leads, each its own. */
let led = (
  platforms: Platforms,
  session: string,
  id: string,
  channel: string,
  lead: Lead,
  by: string,
  n = 0,
): Bundle => {
  let room = `the ${platforms.get(channel)?.title ?? channel} room`
  return {
    entity: {
      eid: derivedEid(
        lead.place
          ? `operator-place|${session}|${sha256(lead.body)}`
          : `operator-lead|${id}${n ? `|${n}` : ''}`,
      ),
    },
    entry: {
      session,
      from: lead.heard && !lead.place ? `others in ${room}` : room,
    },
    content: { body: lead.body },
    channel: { name: channel },
    notice: {},
    ...lead.heard ? { heard: {} } : {},
    $actor: { by, via: session },
  }
}

// The leads a conversation does not hold yet. A room's own basics are one
// entry a conversation while they read the same (`led`'s eid names the
// conversation and their text): said before every message, they repeated in
// each turn's history.
let unsaid = async (g: OperatorStore['g'], leads: Bundle[]) => {
  let held = new Set(
    (await g.get(leads.map((b) => b.entity.eid), ['entry']))
      .filter((b) => b?.entry).map((b) => b.entity.eid),
  )
  return leads.filter((b) => !held.has(b.entity.eid))
}

// What leads up to words said in a room, one entry: the chain they reply
// to, then what was said since the Operator's last answer.
let joined = (...leads: (Lead | undefined)[]): Lead | undefined => {
  let all = leads.filter((l) => !!l)
  return all.length
    ? {
      body: all.map((l) => l.body).join('\n\n'),
      heard: all.some((l) => l.heard),
    }
    : undefined
}

// How words heard on a chat platform are said before them: the platform,
// the room and message they were said in, which chat_send answers them by,
// who wrote them ({@link speaker}, @yaks/chat `framing`), and whom the
// answer may mention (operator-rooms.ts `toMention`).
let chatFraming = async (
  host: ChannelsHost,
  g: Store['g'],
  request: Request,
  item: Bundle,
  who: string,
) => {
  let m = part<Comp | undefined>(item, 'chat_message')
  let platform = host.chat.platforms.get(request.channel)
  if (!platform || !m) return ''
  let room = String(m.room ?? '')
  let [held] = room ? await g.get([room], ['chat_room']) : []
  let c = part<Comp | undefined>(held ?? undefined, 'chat_room')
  // Only a direct message is said where nobody else hears the answer.
  let mentions = await toMention(host.chat, g, room)
  return cue({ group: m.addressed != 'direct', to: !!m.addressed }) + mentions +
    framing(platform, {
      name: who || (request.address ?? 'someone'),
      addressed: m.addressed as Said['addressed'],
      ...c?.id && m.message_id
        ? {
          at: {
            room: String(c.id),
            ...c.name ? { name: String(c.name) } : {},
            ...c.server ? {} : { direct: true },
            message: String(m.message_id),
            ...m.reply_to ? { reply_to: String(m.reply_to) } : {},
          },
        }
        : {},
    })
}

/**
 * A message heard on a chat platform, brought by the kernel (chat.ts
 * `arrived`, `/operator/chat`) into the conversation of `person`: a
 * person here whose account there is linked, or a guest; or, in a room the
 * space hears in full, the guest who stands for the room, the words kept as
 * their `writer`'s. Its room, named the first time (operator-rooms.ts
 * `named`), and writer are kept, then the message itself is
 * taken in ({@link hear}), naming the connection whose bot heard it, which
 * answers it in the same room, after what was said in the room since its
 * last answer there, where the room is not one it hears in full
 * (operator-room-leads `leading`, {@link led}). While its turn works on the answer, the room
 * is shown so, where the platform's chatter can (@yaks/chat `showing`).
 */
export let chatHeard = async (
  operator: Pick<Operator, 'store' | 'listening' | 'reader'>,
  host: ChannelsHost,
  space: Space,
  person: string,
  args: {
    via: string
    connection?: string
    said: Said
    writer?: string
    linked?: boolean
  },
): Promise<Response> => {
  let { via, connection, said, writer, linked } = args
  if (!host.chat.platforms.has(via)) {
    throw refuse('arguments', `yaks.app hears no chat platform ${via}`)
  }
  let [room, author, message] = kept(via, said, connection)
  let { g } = operator.store
  let [had] = await g.get([inputOf(message.entity.eid)], ['entry'])
  // In a room it hears in full, it took the message unaddressed; an edit
  // that names it addresses it, and is taken once more as its own item,
  // unless the message was answered already.
  let again = !!(said.edited && said.addressed && had?.entry) &&
    !await answered(g, via, said.id)
  let item = again
    ? {
      ...message,
      entity: { eid: derivedEid(`chat-edit|${message.entity.eid}`) },
    }
    : message
  let read = operator.reader
  let place = connection ? await named(read, g, room, connection) : {
    ...room,
    chat_room: { ...part<Comp>(room, 'chat_room'), platform_bot: true },
  }
  await g.apply([place, author], {
    trusted: true,
  })
  let at = { via, connection, read, speakers: speakersOf(host, space), person }
  // Words said to it open with the room's basics, an entry of their own,
  // then the chain they reply to and what was said since its last answer.
  let leads: Lead[] = []
  if (!had?.entry || again) {
    let chain = await replying(operator.store, at, said)
    let since = connection && !writer && said.server && said.addressed
      ? await leading(operator.store, { ...at, connection }, said)
      : undefined
    let room = connection && said.addressed
      ? await basics(host.chat.platforms, { ...at, connection }, said, [
        ...chain?.people ?? [],
        ...since?.people ?? [],
      ])
      : undefined
    let before = joined(chain, since)
    leads = [...room ? [room] : [], ...before ? [before] : []]
  }
  let { fresh, session } = await hear(
    operator,
    host,
    space,
    {
      space: space.eid,
      person,
      channel: via,
      address: said.author.name,
      reply_to: said.room,
      ...writer ? { writer } : {},
      ...linked ? { linked } : {},
    },
    said.text,
    item,
    leads,
  )
  let working = fresh && session
    ? (await operator.store.chatter(via))?.working
    : undefined
  if (session && working) {
    let shown = showing(
      {
        every: working.every,
        show: () => working.show({ connection, room: said.room }),
      },
      async () => BUSY.has(await currentStatus(g, session)),
    ).catch((e) => caught(e, { request: `${via} working`, space: space.slug }))
    if (!said.server) background(shown)
  }
  return Response.json({ request: messageEid(via, said.id) }, {
    status: fresh ? 202 : 200,
  })
}

// Whether the Operator replied to message `id` heard on `via`.
let answered = async (g: Store['g'], via: string, id: string) =>
  (await g.read(
    line`.chat_message.via=${via}&.chat_message.reply_to=${id}&*`,
  )).some((b) => b.deliver)

// A conversation whose turn is still working on its words.
let BUSY = new Set(['pending', 'running'])

/** The row a letter's or a machine's words are kept as ({@link hear}), as the
 * door that brought them names it: titled by its subject, else by its first
 * line. */
export let itemOf = (
  id: string,
  text: string,
  o: {
    mail?: Comp
    title?: string
    heard?: boolean
    withholds?: Withholds
    spaceLetter?: boolean
  } = {},
): Bundle => ({
  entity: { eid: id },
  ...o.mail
    ? { mail: o.mail, ...o.spaceLetter ? { space_letter: {} } : {} }
    : {},
  doc: { title: o.title ?? text.split('\n')[0].slice(0, 160), body: text },
  ...o.heard ? { heard: {} } : {},
  ...o.withholds ? { withholds: o.withholds } : {},
})

/** A channel's door as the Operator's store serves it
 * (@yaks/operator/routes): the words it brings and how they came, as `/operator/receive`
 * names them, taken in ({@link hear}), answering 202 when they are new. A
 * letter is kept as it arrived (@yaks/mail `inbound`), titled by its
 * subject. A machine's word says it is there for work that waits for it, and
 * one about the task a helper runs as there is that helper's report
 * (@yaks/operator/operator-machine-helper). */
export let heardAt = async (
  operator: Pick<Operator, 'store' | 'listening'>,
  host: ChannelsHost,
  held: { person: string; space: string; administrative?: boolean },
  space: Space,
  args: Record<string, unknown>,
): Promise<Response> => {
  let o = (args.options ?? {}) as {
    id?: string
    mail?: Comp
    title?: string
    spaceLetter?: boolean
  }
  let id = o.id ?? crypto.randomUUID()
  let text = String(args.say ?? '')
  let request: Request = {
    ...args.request as Request,
    person: held.person,
    space: held.space,
    administrative: held.administrative === true,
  }
  let machine = request.channel == 'machine'
  let ready = async () => {
    if (!machine) return
    let { resumeWaiting } = await import('./operator-wait.ts')
    await resumeWaiting(operator.store.g, 'machine', { person: held.person })
      .catch((error) =>
        caught(error, {
          request: 'operator machine readiness',
          space: space.slug,
        })
      )
  }
  if (machine && request.about && o.id) {
    let { machineReport } = await import(
      './operator-machine-helper.ts'
    )
    let helper = await machineReport(operator.store, {
      person: held.person,
      about: request.about,
      text,
      key: o.id,
      outcome: typeof args.machineOutcome == 'string'
        ? args.machineOutcome
        : undefined,
    })
    if (helper) {
      await ready()
      return Response.json({ request: helper })
    }
  }
  let { fresh } = await hear(
    operator,
    host,
    space,
    request,
    text,
    itemOf(id, text, o),
  )
  if (fresh) await ready()
  return Response.json({ request: id }, { status: fresh ? 202 : 200 })
}

/**
 * A wake that fired (@yaks/wake), given to the Operator for the
 * person it is set for (`wake.for`, `wake.note`), on the channel that says
 * what fired: their conversation's next words, once for each `occurrence`,
 * which a replay or a second driver gives again to no effect. A wake-up is
 * one, and a subscription whose rows changed another, which gives `what`
 * changed after the words.
 */
export let fire = async (
  give: Give,
  row: Bundle,
  channel: string,
  occurrence: string,
  what?: string,
) => {
  let wake = part<{ for?: string; note?: string } | undefined>(row, 'wake')
  if (!wake?.for || !wake.note?.trim()) return
  await give(
    { person: wake.for, channel, about: row.entity.eid },
    channel == 'subscription'
      ? JSON.stringify({
        ...(row.heard
          ? { unverifiedSubscriptionNote: wake.note }
          : { standingInstructions: wake.note }),
        evidence: what,
      })
      : what
      ? `${wake.note}\n\n${what}`
      : wake.note,
    {
      entity: {
        eid: derivedEid(`operator-fired|${row.entity.eid}|${occurrence}`),
      },
      ...row.heard ? { heard: {} } : {},
      ...row.withholds ? { withholds: row.withholds } : {},
    },
  ).catch((error) => {
    if (channel != 'subscription' || !(error instanceof PersonalInput)) {
      throw error
    }
  })
}

/** How far back a text from someone the Operator texted from a person's own
 * number is read as a reply to it. Older, it is the person's own business. */
export let REPLYING = 14 * 24 * 60 * 60 * 1000

/** The text the Operator sent from the number `to` that a text from `from`
 * answers: the newest to that number, if it went within {@link REPLYING}. */
export let textOf = async (
  store: Store,
  { from, to }: { from: string; to: string },
  now: number = Date.now(),
): Promise<Bundle | undefined> => {
  let [row] = await store.g.read(
    line`.text.for&.delivered&.text.to=${from}&.text.from=${to}&.order=-text.at&.limit=1&*`,
  )
  let at = Date.parse(String(part<Comp>(row, 'text')?.at ?? ''))
  return row && now - at <= REPLYING ? row : undefined
}
