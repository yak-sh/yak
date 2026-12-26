// What a bot heard, routed: each message to the apps that use its connection
// and to the conversation it belongs to, each direct message to the space its
// sender means, and each button pressed to whoever answers it.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { system } from '@yaks/fp'
import { line } from '@yaks/query'
import { named } from '@yaks/session/turn'
import { type Bot, serving, signing } from './bots.ts'
import { carryDirect as carry, type DirectMessage } from './direct.ts'
import { receive } from './events.ts'
import { directDeadline, directUntil } from './held.ts'
import type { ChatHost, ChatSpace } from './host.ts'
import {
  type Answer,
  kept,
  messageEid,
  type Platform,
  type Press,
  roomEid,
  type Said,
} from './mod.ts'
import { guestId, guestOf, linked } from './people.ts'
import { calling, comp, CONNECTION, HEARS, speaker } from './speaking.ts'
import { asksIn } from './voice.ts'

/** A platform's HTTPS intake. The provider verifies the envelope; the
 * installation account selects the same connection as socket messages. */
export let events = async (
  host: ChatHost,
  req: Request,
  via: string,
): Promise<Response | null> => {
  let platform = host.platforms.get(via)
  if (!platform?.hook) return null
  let secret = await signing(host, via)
  if (!secret) return new Response(null, { status: 503 })
  return receive(req, platform.hook, secret, async (account, said) => {
    let [held] = await serving(host, via, account)
    if (held) {
      await arrived(host, platform, said, { via, connection: held.entity.eid })
    }
  })
}

// The original DM is held in the directory until a space takes it. The same
// gateway message, including an edit or a replay, opens at most one intake.
let queueDirect = async (host: ChatHost, p: Platform, said: Said) => {
  let eid = messageEid(p.name, said.id)
  await host.apply([{
    entity: { eid },
    chat_dm: { via: p.name, account: said.author.id, said },
    $was: { chat_dm: { via: null } },
  }]).catch((e) => {
    if (!(e instanceof Stale && e.eid == eid)) throw e
  })
}

/** Carry a DM to a linked sender's own conversation, or tell them how to
 * link. The destination sticks across retries, and the Builder takes the
 * message idempotently. The directory drops the words once they're taken. */
export let carryDirect = async (
  host: ChatHost,
  graph: Pick<Graph, 'book'>,
  eid: string,
  replay = false,
): Promise<void> => {
  let [row] = await host.read(line`.entity.eid=${eid}&.chat_dm&*`)
  let dm = comp(row, 'chat_dm') as Partial<DirectMessage> & { via?: string }
  let p = host.platforms.get(dm.via ?? '')
  let { said } = dm
  if (!said || !p?.user) return
  let clock = host.clock ?? system
  let until = directDeadline(row)
  let live = () => until > clock.now()
  if (!live()) return
  let patch = (next: Comp, was?: Record<string, string | null>) =>
    host.apply([{
      entity: { eid },
      chat_dm: next,
      ...was ? { $was: { chat_dm: was } } : {},
    }])
  let result = await carry({ ...dm, said }, {
    person: await linked(host, p, said.author.id),
    seats: (await host.directory()).seats,
    reserve: async (person, space) => {
      try {
        await patch({ person, space: space.eid }, {
          space: null,
          said: token(said),
        })
        return true
      } catch (error) {
        if (error instanceof Stale && error.eid == eid) return false
        throw error
      }
    },
    forward: async (person, space, said) => {
      if (live()) {
        await toOperator(host, space, person, {
          via: p.name,
          said,
          linked: true,
        })
      }
    },
    explain: async (why) => {
      if (!live() || replay && why == 'link') return
      await p.send(await speaker(host, p), {
        room: said.room,
        reply_to: said.id,
        text: dmAnswer(host, p, why),
        key: derivedEid(`chat-answer|${eid}|${why}`),
      }, calling(host))
    },
    done: async () => {
      if (!live()) return
      try {
        await graph.book([{
          entity: { eid },
          chat_dm: { said: null, until: directUntil(clock.now()) },
          $was: { chat_dm: { said: token(said) } },
        }])
      } catch (error) {
        if (!(error instanceof Stale && error.eid == eid)) throw error
      }
    },
  })
  if (result == 'reread') await carryDirect(host, graph, eid, replay)
}

let dmAnswer = (
  host: ChatHost,
  p: Platform,
  why: 'link' | 'empty' | 'usage' | 'access' | 'space',
) =>
  ({
    link:
      `Link your ${p.title} account to ${host.pages.site} to talk to your Operator. I’ll answer this message once you link.\n${
        host.pages.account(p.user!)
      }`,
    empty: 'Send me a written message and I’ll take it to your Operator.',
    usage:
      'Send \`!space <space-slug> <message>\` to talk to that space’s Operator.',
    access:
      `You don’t have access to that space. Check your spaces on ${host.pages.site} or send your message without \`!space\` to reach your default Operator.`,
    space:
      `Choose a space on ${host.pages.site}, then send your message again. ${host.pages.profile}`,
  })[why]

/**
 * The chat account a person's connection `connection` links (`linked`): in
 * each space they sit in, what the guest it spoke as before raised is re-read
 * as theirs, so a request made before linking goes on without waiting for
 * anyone its role does not need.
 */
export let linkedNow = async (
  host: ChatHost,
  graph: Pick<Graph, 'book'>,
  connection: string,
): Promise<void> => {
  let [row] = await host.read(line`.entity.eid=${connection}&*`)
  let c = comp(row ?? undefined, CONNECTION)
  let platform = [...host.platforms.values()].find((p) =>
    p.user && p.user == c.integration
  )
  if (!platform || !host.holds(row ?? undefined) || !c.owner || !c.account) {
    return
  }
  let person = String(c.owner)
  let queued = await host.read(
    line`.chat_dm.via=${platform.name}&.chat_dm.account=${
      String(c.account)
    }&.chat_dm.said&.order=created.at`,
  )
  for (let b of queued) await carryDirect(host, graph, b.entity.eid, true)
  let dir = await host.directory()
  let [seats, known] = await Promise.all([
    dir.seats(person),
    dir.known(person),
  ])
  for (let s of seats) {
    await host.operator.linked(s.space, {
      person,
      role: s.role,
      from: guestId(platform.name, String(c.account)),
      name: known?.name ?? '',
    })
  }
}

/** A message heard through `connection`, kept in each app of its space that
 * `uses` it (@yaks/chat `kept`), for the app's own rules to take up. */
let toApps = async (
  host: ChatHost,
  platform: Platform,
  said: Said,
  connection: Bundle,
) => {
  let users = await host.read(line`.edge.to=${connection.entity.eid}&.uses&*`)
  if (!users.length) return
  let dir = await host.directory()
  let space = await dir.at(String(comp(connection, CONNECTION).owner))
  if (!space || space.trashed) return
  let from = new Set(users.map((l) => String(comp(l, 'edge').from)))
  let rows = kept(platform.name, said, connection.entity.eid)
  await Promise.all(
    (await dir.apps(space)).filter((a) => from.has(a.eid) && !a.trashed).map(
      (app) =>
        host.keep(space, app, rows)
          .catch((e) =>
            host.caught(e, {
              request: `${platform.name} message`,
              space: space.slug,
              app: app.slug,
            })
          ),
    ),
  )
}

/**
 * A message `bot` heard on `platform`: the host's own, whose connection for
 * a server is the one that added the bot there, or one a space brought,
 * whose connection is its own wherever it was said. One said in a server is
 * kept in each app that uses that connection ({@link toApps}). In a server,
 * one said in the room the connection's space chose for its Operator to hear
 * in full (`chat_hears`) goes to that room's one conversation, as a group
 * text goes to its group's: the
 * conversation of a guest who stands for the room, the words kept as their
 * writer's. A turn there acts for a member whose linked account wrote the
 * newest words, with that member's tools, and for anyone else has only what
 * the space lets anyone do. Elsewhere, one addressed to the bot, or
 * naming its Operator in words as a group text does (`calledBy`), goes to its
 * writer's own conversation with that Operator; a direct one to the host's
 * own, from someone linked here, to their own space's. Anything else is not
 * for the Operator. An edit is taken only where it is addressed, as a
 * message said then: one the Operator already took is not answered again, so an
 * edit that adds a mention is answered and any other is not; in a room heard in
 * full, where it took the message unaddressed, one that adds a mention is
 * answered unless it was already. One that asks for nothing but to join voice
 * takes the bot in at once, beside the turn that answers it (@yaks/operator/operator-voice-rooms
 * `joinedEarly`).
 */
export let arrived = async (
  host: ChatHost,
  platform: Platform,
  said: Said,
  bot: Bot = { via: platform.name },
): Promise<void> => {
  if (!bot.connection && !said.server) {
    if (said.edited) return
    if (said.addressed == 'direct' && platform.user) {
      await queueDirect(host, platform, said)
    }
    return
  }
  let heard = bot.connection
    ? await host.read(
      line`.entity.eid=${bot.connection}&.${CONNECTION}&.secret.value&*`,
    )
    : said.server
    ? await serving(host, platform.name, said.server)
    : []
  // An edit is kept where it was said to the bot, as one said then.
  if (said.server && (!said.edited || said.addressed)) {
    await Promise.all(heard.map((c) => toApps(host, platform, said, c)))
  }
  let dir = await host.directory()
  let known: Promise<string | undefined> | undefined
  let author = () => known ??= linked(host, platform, said.author.id)
  let space: ChatSpace | null = null
  let connection: string | undefined
  let room = false
  if (said.server || bot.connection) {
    let [c] = heard
    if (!c) return
    room = !!said.server &&
      comp(c, HEARS).room == roomEid(platform.name, said.room)
    connection = c.entity.eid
    space = await dir.at(String(comp(c, CONNECTION).owner))
  }
  if (!space || space.trashed || !connection) return
  said = calledBy(said, space)
  if (said.edited && !said.addressed) return
  if (!room && !said.addressed) return
  let joining = said.addressed && said.server && !said.edited &&
    asksIn(said.text, [space.operator ?? '', 'operator']) &&
    joinAsked(host, space, {
      via: platform.name,
      connection,
      server: said.server,
    }, said)
  let mine = await author()
  let writer = mine ?? await guestOf(host, platform.name, said.author.id)
  let person = room
    ? await guestOf(host, platform.name, `room:${said.room}`)
    : writer
  await toOperator(host, space, person, {
    via: platform.name,
    connection,
    said,
    ...room ? { writer } : {},
    ...mine ? { linked: true } : {},
  })
  await joining
}

// The join a message plainly asks for. The turn answers the message whatever
// comes of it, so a failure is reported and the turn tries again.
let joinAsked = async (
  host: ChatHost,
  space: ChatSpace,
  at: { via: string; connection: string; server: string },
  said: Said,
) => {
  try {
    await host.operator.joinedEarly(space, at, said.author.id, said.id)
  } catch (error) {
    host.caught(error, {
      request: `${at.via} voice`,
      server: at.server,
      space: space.slug,
    })
  }
}

/** `said` as said to `space`'s Operator where its words name it, as a group
 * text's do (@yaks/session/turn `named`): its name typed without a mention
 * is a mention.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { calledBy } from '@yaks/chat/arrivals'
 * let said = { id: '1', room: 'r', author: { id: 'a', name: 'A' }, at: '' }
 * let space = { operator: 'Ember' }
 * equal(calledBy({ ...said, text: 'ember, you there?' }, space).addressed, 'mention')
 * equal(calledBy({ ...said, text: 'remember this' }, space).addressed, undefined)
 * equal(calledBy({ ...said, text: 'embers are hot' }, space).addressed, undefined)
 * ```
 */
export let calledBy = (said: Said, space: Pick<ChatSpace, 'operator'>): Said =>
  said.addressed || !named(said.text, [space.operator, 'operator'])
    ? said
    : { ...said, addressed: 'mention' }

let toOperator = async (
  host: ChatHost,
  space: ChatSpace,
  person: string,
  message: {
    via: string
    connection?: string
    said: Said
    writer?: string
    linked?: boolean
  },
) => {
  let response = await host.operator.ask(space.eid)('/operator/chat', message, {
    'x-yak-person': person,
  })
  if (!response.ok) {
    throw new Error(
      `${message.via} message intake failed: ${await response.text()}`,
    )
  }
  await response.body?.cancel()
}

/**
 * A button pressed on a message of `bot`'s on `platform`, answered for its
 * presser alone ({@link Platform.presses}): held at once, as the platform
 * waits only moments, then answered by the Operator of the space the press
 * was in, as {@link arrived} finds it, given who the presser's account is
 * linked to here. A press the Operator
 * could not answer is reported and told so, so the presser never waits on
 * nothing.
 */
export let pressedOn = async (
  host: ChatHost,
  platform: Platform,
  press: Press,
  credential: string,
  bot: Bot = { via: platform.name },
): Promise<void> => {
  let { presses } = platform
  if (!presses) return
  await presses.hold(credential, press, calling(host))
  let answer: Answer
  try {
    answer = await answerOf(host, platform, press, bot)
  } catch (error) {
    host.caught(error, {
      request: `${platform.name} press`,
      server: press.server ?? '',
      ...bot.connection ? { connection: bot.connection } : {},
    })
    answer = { text: 'That did not go through. Try again in a moment.' }
  }
  await presses.answer(credential, press, answer, calling(host))
}

// What the Operator of the space `press` was in answers it: the space of
// the connection that heard its server, or for a direct room, the
// presser's own.
let answerOf = async (
  host: ChatHost,
  platform: Platform,
  press: Press,
  bot: Bot,
): Promise<Answer> => {
  let dir = await host.directory()
  let who = await linked(host, platform, press.author.id)
  let space: ChatSpace | null = null
  if (bot.connection || press.server) {
    let [c] = bot.connection
      ? await host.read(
        line`.entity.eid=${bot.connection}&.${CONNECTION}&.secret.value&*`,
      )
      : await serving(host, platform.name, press.server!)
    space = c ? await dir.at(String(comp(c, CONNECTION).owner)) : null
  } else if (who) {
    space = await host.operator.spaceFor(who)
  }
  if (!space || space.trashed) {
    return { text: 'This is not for anyone here any more.' }
  }
  let response = await host.operator.ask(space.eid)('/operator/press', {
    via: platform.name,
    press,
    who: who ?? null,
  })
  if (!response.ok) {
    throw new Error(
      `${platform.title} press failed: ${await response.text()}`,
    )
  }
  return await response.json() as Answer
}
