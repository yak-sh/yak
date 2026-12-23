// Friends on yaks.app (D-472) at the Worker's doors: the Operator's
// friend_list, friend_add and friend_remove, and the requests and suggestions
// waiting on a person in their Updates. What a friendship is, and who may
// write which side of it, is @yaks/platform/friends.
import type { Bundle } from '@yaks/graph'
import type { Befriended, Seen, Shared } from '@yaks/platform/account-rows'
import { appReads, appStanding } from '@yaks/platform/app-authority'
import { derivedEid } from '@yaks/graph/identity'
import { updateSearch } from '@yaks/dashboard/update-rows'
import { codeIn } from '@yaks/platform/referral'
import {
  type Request as FriendRequest,
  side,
  type Verdict,
} from '@yaks/platform/friends'
import { sendable } from '@yaks/mail'
import {
  lastSeen,
  pageActivity,
  presence,
  type Row,
} from '@yaks/notify/whereabouts'
import { type Built, line, sub } from '@yaks/query'
import { ordered } from '@yaks/platform/presence'
import { friendsOf, friendWhereabouts, standingsOf } from './friend-reads.ts'
import { nameOf } from './names.ts'
import { type Directory, directory, fetch, type Seat } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import { bound, type Env } from './env.ts'
import type { Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { type Ctx } from './tool.ts'
import { asCaller } from '@yaks/platform/caller'
import { EID, flag, refuse, str, text } from '@yaks/tools/arguments'
import type { Update } from '@yaks/platform/operator-updates'
import { accepted, called, invited, namedOf } from '@yaks/platform/owner-news'
import { background, caught } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'
import { hear } from './owner-news.ts'
import { invitation } from './referral.ts'
import type { Row as ToolRow } from './tool-words.ts'

export type { Befriended, Seen, Shared }
export { type Friend, friendsOf } from './friend-reads.ts'

let open = (env: Env) => directory(bound(env.DIRECTORY, fetch, env))

/** What `reader` may see of each of `friends`' presence
 * (@yaks/notify/whereabouts `presence` and `lastSeen`), by person. Showing
 * is mutual: someone who hides their own (`presence{hidden}`) is shown to no
 * friend and sees none of theirs.
 * Call it for confirmed friends alone. */
export let presencesOf = async (
  dir: Directory,
  reader: string,
  friends: string[],
  now: number = Date.now(),
): Promise<Map<string, Seen>> => {
  let visible = await friendWhereabouts(dir, reader, friends)
  let seen = await Promise.all(
    [...visible].map(async ([friend, rows]) =>
      [friend, await presenceOf(dir, reader, rows, now)] as const
    ),
  )
  return new Map(seen)
}

let presenceOf = async (
  dir: Directory,
  reader: string,
  rows: Row[],
  now: number,
): Promise<Seen> => {
  let said = presence(rows, now),
    last = lastSeen(rows),
    activity = pageActivity(rows)
  if (!said) {
    return { state: 'away', activity, last, spaces: [], apps: [] }
  }
  let [spaces, apps] = await Promise.all([
    Promise.all(said.spaces.map(async (eid) => {
      let space = await dir.at(eid)
      return space && await dir.role(space, reader) ? [space] : []
    })),
    Promise.all(said.apps.map(async (eid) => {
      let held = await dir.appAt(eid)
      if (!held || held.app.trashed) return []
      let { app, space } = held
      let opens = appReads(app.access, { role: null }) ||
        appReads(
          app.access,
          appStanding(
            await dir.role(space, reader),
            (await dir.grant(app, reader))?.access,
          ),
        ) ||
        app.access == 'friends' && await dir.friendOfOwner(space.eid, reader)
      return opens ? [{ app, space }] : []
    })),
  ])
  return {
    state: said.state,
    activity,
    last,
    spaces: spaces.flat().map((s) => ({ slug: s.slug, title: s.title })),
    apps: apps.flat().map(({ app, space }) => ({
      slug: app.slug,
      title: app.title || app.slug,
      space: space.slug,
    })),
  }
}

/** `person`'s friends for their Friends page, online first, then
 * the most recently active (@yaks/platform/presence `ordered`), each with
 * the apps of `shared` (everything others let them into) that live in a
 * space the friend owns; and after them, those the person asked, waiting
 * on their yes (`asking`). What is shared is read within the spaces friends
 * own alone: every seat the person holds and every app of those spaces was
 * 4,700 rows a subscription for a person seated in many spaces (T-5716). */
export let friendList = async (
  dir: Directory,
  person: string,
  shared: (within: string[]) => Promise<Shared[]>,
): Promise<Befriended[]> => {
  let all = await friendsOf(dir, person)
  let mine = all.filter((f) => f.standing == 'friend')
  let [seen, owned] = await Promise.all([
    presencesOf(dir, person, mine.map((f) => f.person)),
    Promise.all(mine.map((f) => dir.seats(f.person, 'owner'))),
  ])
  let within = owned.flat().map((s) => s.space.eid)
  let theirs = within.length ? await shared(within) : []
  let listed = mine.map((f, i) => {
    let spaces = new Set(owned[i].map((s) => s.space.slug))
    return {
      person: f.person,
      name: f.name,
      seen: seen.get(f.person),
      shared: theirs.filter((a) => spaces.has(a.space)),
    }
  })
  let asked = all.filter((f) => f.standing == 'asking').map((f) => ({
    person: f.person,
    name: f.name,
    shared: [],
    asking: true as const,
  }))
  return [...ordered(listed, (f) => f.seen), ...asked]
}

/** Whether `space` is its owner's own among `seats`, as `dir.own` chooses it
 * (the one marked theirs, else the first they own), read without the marking
 * or minting it does: where their friends' requests and messages show, once. */
export let isOwn = (seats: Seat[], space: Space): boolean => {
  let owned = seats.filter((s) => s.role == 'owner')
  return (owned.find((s) => s.own) ?? owned[0])?.space.eid == space.eid
}

// Whether `who` owns `space` as their own, asked before anything only that
// space shows is read: every other space answers none.
let atHome = async (dir: Directory, space: Space, who: Who) =>
  !!who.person && who.role == 'owner' &&
  isOwn(await dir.seats(who.person, 'owner'), space)

/** The sign-in email of one of `person`'s confirmed friends, for the tools
 * that take a friend (`FRIEND`) where they would take an address. */
export let friendEmail = async (
  dir: Directory,
  person: string,
  friend: unknown,
): Promise<string> => {
  let other = text(friend, 'friend')
  let standing = EID.test(other)
    ? (await standingsOf(dir, person)).get(other)?.standing
    : undefined
  if (standing != 'friend') {
    throw refuse('arguments', 'Choose someone from your friend list.')
  }
  let email = await dir.emailAt(other)
  if (!email) {
    throw refuse(
      'missing',
      `${
        await dir.nameAt(other) ?? 'Your friend'
      } has no sign-in email on yaks.app yet. Ask them for one.`,
    )
  }
  return email
}

/** The input a tool takes a friend by, in place of an email. */
export let FRIEND = str(
  'a confirmed friend, by the person id friend_list gives them, in place of an email',
)

/** The address a call names: its `friend`'s, else its `email`. */
export let recipientOf = (
  dir: Directory,
  person: string,
  args: Record<string, unknown>,
) =>
  args.friend != null
    ? friendEmail(dir, person, args.friend)
    : args.email != null
    ? text(args.email, 'email')
    : Promise.reject(refuse('arguments', 'Choose a friend or give an email.'))

// A person's answer, and, for a yes, yaks.app's owners told who asked whom
// to be friends, or who accepted (owner-news.ts).
let answer = async (
  env: Env,
  dir: Directory,
  who: Who,
  asked: FriendRequest,
) => {
  await dir.stamp(
    { entities: [{ entity: { eid: '$friend' }, $friend: asked }] },
    vouched(who),
  )
  if (asked.verdict == 'approved') {
    background(apart(() => heard(env, dir, asked)))
  }
}

let heard = async (
  env: Env,
  dir: Directory,
  { person, other }: FriendRequest,
) => {
  let [theirs] = await dir.read(
    line`.entity.eid=${
      side(other, person)
    }&.relationship.role=friend&.decided.verdict=approved`,
  )
  await hear(env, [person, other], (rows) => {
    let me = namedOf(rows.get(person)!), them = namedOf(rows.get(other)!)
    let id = side(person, other)
    return theirs
      ? accepted(id, me, them, 'to be friends')
      : invited(id, me, called(them), 'to be friends')
  })
}

// The other person a call names: by `person`, an eid from friend_list, or by
// their sign-in `email`.
let otherOf = async (dir: Directory, args: Record<string, unknown>) => {
  if (args.person != null) {
    let person = text(args.person, 'person')
    if (!EID.test(person)) {
      throw refuse('arguments', 'Name a person from friend_list.')
    }
    return person
  }
  let { canon } = await import('@yaks/platform/signin')
  let email = canon(text(args.email, 'email'))
  if (!sendable(email)) {
    throw refuse('arguments', 'Give their yaks.app sign-in email.')
  }
  let person = await dir.personAt(email)
  if (!person) {
    throw refuse(
      'missing',
      'Nobody on yaks.app signs in with that email yet. Send them your invite: when they sign up with it, they are asked to be your friend.',
    )
  }
  return person
}

let said = async (
  ctx: Ctx,
  args: Record<string, unknown>,
  verdict: Verdict,
) => {
  let dir = open(ctx.env)
  let other = await otherOf(dir, args)
  if (other == ctx.person) {
    throw refuse('arguments', 'Choose someone other than yourself.')
  }
  await answer(ctx.env, dir, asCaller(ctx, null), {
    person: ctx.person,
    other,
    verdict,
  })
  let name = await dir.nameAt(other) ?? 'They'
  let now = (await friendsOf(dir, ctx.person)).find((f) => f.person == other)
  return { other, name, standing: now?.standing ?? null }
}

let PERSON = str('the person, as friend_list names them')
let EMAIL = str('their yaks.app sign-in email')

/** The Operator's friend tools, each the person's own act. */
export let friendTools: ToolRow[] = [
  {
    name: 'friend_list',
    role: 'self',
    destructive: false,
    idempotent: true,
    input: { type: 'object', properties: {} },
    run: async (ctx) => {
      let dir = open(ctx.env)
      // The person's own invite, as Manage > Account > Invite shows it. A
      // failure to read it is reported and the friends still answer.
      let invite = invitation(ctx.env, dir, ctx.person).then(
        ({ link, said, share, joined, built, through }) => ({
          link,
          code: codeIn(said),
          said,
          share,
          joined,
          built,
          through,
        }),
        (error) => {
          caught(error, { request: 'friend_list invite' })
          return undefined
        },
      )
      let all = await friendsOf(dir, ctx.person)
      let seen = await presencesOf(
        dir,
        ctx.person,
        all.filter((f) => f.standing == 'friend').map((f) => f.person),
      )
      let friends = all.map((f) => {
        let presence = seen.get(f.person)
        return presence && (presence.state != 'away' || presence.last)
          ? { ...f, presence }
          : f
      })
      let held = await invite
      return { text: '', value: { friends, ...held ? { invite: held } : {} } }
    },
  },
  {
    name: 'friend_add',
    role: 'self',
    destructive: false,
    idempotent: true,
    input: { type: 'object', properties: { person: PERSON, email: EMAIL } },
    run: async (ctx, args) => {
      let { other, name, standing } = await said(ctx, args, 'approved')
      return {
        text: standing == 'friend'
          ? `You and ${name} are friends.`
          : `${name} will see your friend request in their Updates.`,
        value: { person: other, standing },
      }
    },
  },
  {
    name: 'friend_remove',
    role: 'self',
    destructive: true,
    idempotent: true,
    input: { type: 'object', properties: { person: PERSON, email: EMAIL } },
    run: async (ctx, args) => {
      let { other, name } = await said(ctx, args, 'declined')
      return {
        text: `${name} is off your friend list. They are not told.`,
        value: { person: other, standing: null },
      }
    },
  },
  {
    name: 'friend_presence',
    role: 'self',
    destructive: false,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        hidden: {
          type: 'boolean',
          description:
            'true hides from friends when they are on yaks.app and what they have open; false shows it again',
        },
      },
      required: ['hidden'],
    },
    run: async (ctx, args) => {
      let hidden = flag(args.hidden, 'hidden')
      await hidePresence(open(ctx.env), asCaller(ctx, null), ctx.person, hidden)
      return {
        text: hidden
          ? 'Your friends no longer see when you are on yaks.app.'
          : 'Your friends see when you are on yaks.app again.',
        value: { hidden },
      }
    },
  },
  {
    name: 'friend_message',
    role: 'self',
    // Words in another person's Updates: no second call takes them back,
    // like mail_send.
    destructive: true,
    input: {
      type: 'object',
      properties: {
        friend: FRIEND,
        words: str('the message, as it should read'),
      },
      required: ['friend', 'words'],
    },
    run: async (ctx, args) => {
      let dir = open(ctx.env)
      let { name } = await sent(dir, asCaller(ctx, null), {
        from: ctx.person,
        to: text(args.friend, 'friend'),
        words: text(args.words, 'words'),
      })
      return { text: `Sent to ${name}. It is in their Updates.`, value: {} }
    },
  },
  {
    name: 'friend_messages',
    role: 'self',
    destructive: false,
    idempotent: true,
    input: { type: 'object', properties: {} },
    run: async (ctx) => ({
      text: '',
      value: { messages: await messagesOf(open(ctx.env), ctx.person) },
    }),
  },
]

/** Keeps a person's presence from their friends (`hidden`), or shows it. */
export let hidePresence = (
  dir: Directory,
  who: Who,
  person: string,
  hidden: boolean,
) =>
  dir.apply({
    entities: [{ entity: { eid: person }, presence: { hidden } }],
  }, vouched(who))

/** One message between friends, as its reader sees it. */
export type Message = {
  eid: string
  /** the friend it is from or to, and whether it is to them */
  friend: string
  name: string
  outgoing: boolean
  /** written by the sender's Operator rather than by them at a page */
  operator: boolean
  words: string
  at: string
  read: boolean
  invite?: string
}

// What a message is: a knock aimed at the person it is for, from the person
// who sent it, with its words, and when it was sent (`knock.at`).
let LIMIT = 40

let MESSAGE = [
  'knock.target',
  'knock.from',
  'knock.at',
  'doc.body',
  'play_invite.url',
  'opened',
  'created.at',
  'created.by',
  'knock.target.doc.title',
  'knock.target.email.address',
  'knock.from.doc.title',
  'knock.from.email.address',
]
let FIELDS = line`.fields=${MESSAGE}`

// A message has a sender and words. The newest are told apart by those after
// the read: asked as filters, `.doc` drove the read from every doc there is.
let message = (r: Bundle) =>
  !!(r.knock as { from?: unknown } | undefined)?.from && !!r.doc

let sentAt = (r: Bundle) => String((r.knock as { at?: string } | undefined)?.at)

// A person's messages, newest first, with the people they name. The newest
// `limit` are read from each end's index on `knock.at`, a seek of `limit` rows
// each, then merged: one read of both ends read every message the person
// ever sent or got, 1,498 rows for each Updates line (T-5735). Every message
// says when it was sent: `sent` writes it, and the mover writes it on those
// from before (mover.ts `yak/store/knock-at/1`).
let messageRows = async (
  dir: Directory,
  person: string,
  limit: number | null,
): Promise<Bundle[]> => {
  if (limit == null) {
    return await dir.read(
      line`(.knock.target=${person}|.knock.from=${person})&.knock.from&.doc&${
        sub(FIELDS)
      }&.order=-created.at`,
    )
  }
  let newest = (end: Built) =>
    dir.read(
      line`${sub(end)}&.knock.at&${
        sub(FIELDS)
      }&.order=-knock.at&.limit=${limit}`,
    )
  let both = (await Promise.all([
    newest(line`.knock.target=${person}`),
    newest(line`.knock.from=${person}`),
  ])).flat()
  let sent = [
    ...new Map(both.filter(message).map((r) => [r.entity.eid, r]))
      .values(),
  ].sort((a, b) => sentAt(b).localeCompare(sentAt(a)))
    .slice(0, limit)
  return [...sent, ...both.filter((r) => !r.knock)]
}

/** A person's conversation history, the newest `limit`,
 * newest first: each sent to them or by them, as `knock{target, from, at}` +
 * `doc{body}` rows. A message to them is read once they open it
 * (`opened`) or answer it: every interface's unread is this one. */
export let messagesOf = async (
  dir: Directory,
  person: string,
  limit: number | null = LIMIT,
): Promise<Message[]> => {
  let rows = await messageRows(dir, person, limit)
  let named = new Map(
    rows.filter((r) => !r.knock).map((r) => [
      r.entity.eid,
      nameOf(
        (r.doc as { title?: string } | undefined)?.title,
        (r.email as { address?: string } | undefined)?.address ?? '',
      ),
    ]),
  )
  // The friends the person has answered: newest first, a reply of theirs
  // reads every message before it from that friend. An app's play
  // invitation answers nothing.
  let answered = new Set<string>()
  return rows.flatMap((r): Message[] => {
    let knock = r.knock as { target?: unknown; from?: unknown } | undefined
    if (!knock) return []
    let from = idOf(knock.from), to = idOf(knock.target)
    let outgoing = from == person
    let friend = outgoing ? to : from
    let created = r.created as { at?: string; by?: unknown } | undefined
    let invite = (r.play_invite as { url?: string } | undefined)?.url
    if (outgoing && !invite) answered.add(friend)
    return [{
      eid: r.entity.eid,
      friend,
      name: named.get(friend) || 'Someone on yaks.app',
      outgoing,
      operator: !!created?.by && idOf(created.by) != from,
      words: String((r.doc as { body?: string }).body ?? ''),
      at: String(created?.at ?? ''),
      read: outgoing || !!r.opened || answered.has(friend),
      ...invite ? { invite } : {},
    }]
  })
}

let idOf = (v: unknown) =>
  typeof v == 'string' ? v : String((v as { eid?: string })?.eid ?? '')

// Sends `words` from one friend to another, as the message `eid` where the
// page chose it: refused unless they are confirmed friends, kept to the
// length of a message, and sent once however often it is asked.
let sent = async (
  dir: Directory,
  who: Who,
  { from, to, words, invite, app, eid = crypto.randomUUID() }: {
    from: string
    to: string
    words: string
    eid?: string
    invite?: string
    app?: string
  },
  check = false,
) => {
  let friend = EID.test(to)
    ? (await friendsOf(dir, from)).find((f) => f.person == to)
    : undefined
  if (friend?.standing != 'friend') {
    throw refuse('arguments', 'Choose someone from your friend list.')
  }
  let body = words.trim()
  if (!body || body.length > 4000) {
    throw refuse('arguments', 'Write a message of up to 4,000 characters.')
  }
  if (!EID.test(eid)) throw refuse('arguments', 'Name the message by a UUID.')
  let [was] = await dir.read(line`.entity.eid=${eid}&?knock&?doc`)
  if (was) {
    let knock = was.knock as { target?: unknown; from?: unknown } | undefined
    if (idOf(knock?.from) == from && idOf(knock?.target) == to) return friend
    throw refuse('arguments', 'Name the message by a UUID of its own.')
  }
  if (check) return friend
  await dir.stamp({
    entities: [{
      entity: { eid },
      knock: {
        target: to,
        from,
        at: new Date().toISOString(),
        ...app ? { about: app } : {},
      },
      doc: { body },
      ...invite ? { play_invite: { url: invite } } : {},
    }],
  }, vouched(who))
  return friend
}

/** A message from the person's page: `words` to the friend `to`, as the
 * message `eid` the page shows it as. */
export let sendFriend = (
  dir: Directory,
  who: Who & { person: string },
  message: {
    eid: string
    to: string
    words: string
    invite?: string
    app?: string
  },
  check = false,
) => sent(dir, who, { from: who.person, ...message }, check)

/** The person's messages from `friend` read: each marked `opened`, for
 * every interface that shows them. One that is not to them is left. */
export let readFriend = async (
  dir: Directory,
  who: Who & { person: string },
  eids: string[],
) => {
  let mine = (await Promise.all(
    eids.filter((e) => EID.test(e)).map((eid) =>
      dir.read(line`.entity.eid=${eid}&.knock.target=${who.person}&?opened`)
    ),
  )).flat().filter((r) => !r.opened)
  if (!mine.length) return
  await dir.stamp({
    entities: mine.map((r) => ({ entity: { eid: r.entity.eid }, opened: {} })),
  }, vouched(who))
}

/** A person's unread messages as Updates in their own space: one for each
 * friend with any, a small chat of them with a box to reply. A search
 * (`q`) finds the friend's messages it matches, read or not. Their read
 * state is the friend chat's (`messagesOf`): opening the friend's
 * conversation or answering it clears the update, and the next message from
 * them brings it back. One who is no longer a friend is read alone. */
export let messageUpdates = async (
  dir: Directory,
  space: Space,
  who: Who,
  q?: string,
): Promise<Update[]> => {
  if (!await atHome(dir, space, who)) return []
  let person = who.person!
  let [messages, standing] = await Promise.all([
    messagesOf(dir, person, q ? null : LIMIT),
    standingsOf(dir, person),
  ])
  let subject = (name: string, n: number) =>
    `${n == 1 ? 'Message' : 'Messages'} from ${name}`
  let search = q ? updateSearch(q) : undefined
  let heard = Map.groupBy(
    messages.filter((m) =>
      !m.outgoing &&
      (search
        ? search({ subject: subject(m.name, 1), words: m.words }) < 3
        : !m.read)
    ).reverse(),
    (m) => m.friend,
  )
  return [...heard].map(([friend, said]): Update => ({
    eid: derivedEid(`friendChat|${person}|${friend}`),
    at: said.at(-1)!.at,
    subject: subject(said[0].name, said.length),
    words: said.map((m) => m.words).join('\n'),
    needs: false,
    unread: said.some((m) => !m.read),
    dismissed: false,
    message: {
      friend,
      name: said[0].name,
      ...standing.get(friend)?.standing == 'friend' ? {} : { readOnly: true },
      said: said.map(({ eid, words, at, read, operator, invite }) => ({
        eid,
        from: friend,
        to: person,
        words,
        at,
        read,
        operator,
        ...invite ? { invite } : {},
      })),
    },
  }))
}

/** A reply from a person's Updates to a friend's message. */
export let replyFriend = async (
  env: Env,
  who: Who,
  friend: string,
  words: string,
) => {
  if (!who.person) throw refuse('access', 'Sign in to reply.')
  await sent(open(env), who, { from: who.person, to: friend, words })
}

/** The friend requests and suggestions waiting on a person, as Updates that
 * need them, in their own space alone so each shows once. */
export let friendUpdates = async (
  dir: Directory,
  space: Space,
  who: Who,
): Promise<Update[]> => {
  if (!await atHome(dir, space, who)) return []
  return (await friendsOf(dir, who.person!)).flatMap((
    { person, name, standing, at },
  ): Update[] =>
    standing == 'asked' || standing == 'suggested'
      ? [{
        eid: person,
        at,
        subject: standing == 'asked' ? 'Friend request' : 'Someone you know?',
        words: standing == 'asked'
          ? `${name} asked to be your friend on yaks.app.`
          : `${name} is on yaks.app too.`,
        needs: true,
        unread: false,
        dismissed: false,
        friend: { person, suggested: standing == 'suggested' },
      }]
      : []
  )
}

/** A person's answer to a friend request or suggestion in Updates. */
export let answerFriend = async (
  env: Env,
  who: Who,
  other: string,
  verdict: string,
  receipt: boolean,
) => {
  if (!who.person) throw refuse('access', 'Sign in to answer this.')
  if (!EID.test(other) || !['approved', 'declined'].includes(verdict)) {
    throw refuse('arguments', 'Choose an answer from the request.')
  }
  let dir = open(env)
  await answer(env, dir, who, {
    person: who.person,
    other,
    verdict: verdict as Verdict,
  })
  if (!receipt || verdict != 'approved') return
  let [theirs] = await dir.read(
    line`.entity.eid=${
      side(other, who.person)
    }&.relationship.role=friend&.decided.verdict=approved`,
  )
  return theirs ? 'friend' : 'asking'
}
