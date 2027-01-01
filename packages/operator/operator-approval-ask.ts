// Create the approval and its decisions, then send the request over the
// channel where the person can answer it.
import { type Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { topOf } from '@yaks/session'
import { line } from '@yaks/query'
import type { Platform } from '@yaks/chat'
import type { Need, Space } from '@yaks/platform/directory-types'
import type { OperatorStore as Store } from './operator-store.ts'
import {
  type Approval,
  approversOf,
  asking,
  digestOf,
  sameAct,
  SETTLED,
} from './operator-approval-card.ts'
import { type Member, route } from './operator-route.ts'
import { settling, unanswered } from './operator-settle.ts'
import { refuse } from '@yaks/tools/arguments'

export type Asking = {
  directTo: (
    via: string,
    space: string,
    person: string,
  ) => Promise<{ account: string } | undefined>
  platform: (via: string) => Promise<Platform | undefined>
  link: (space: string, approval: string, digest: string) => Promise<string>
}

type Args = Record<string, unknown>

/** What a turn asks for when an act waits for a tap: its row written and
 * its link texted or handed over, answering what the Operator tells the
 * person. */
export type Ask = (
  act: {
    tool: string
    args: Args
    say: string
    /** what approving it agrees to, shown beside Approve */
    terms?: string
    need?: Need
    /** the one person who may approve it, whatever anyone's role */
    of?: string
  },
) => Promise<string>

/** Where a turn's person reads its answer, which says how they approve:
 * `number`, a link texted there; `chat`, the card in their conversation on
 * yaks.app; `room`, the chat room the turn came from, a message there only
 * they see where their account there is linked to them; else a link in the
 * answer. */
export type At = {
  person: string
  session: string
  number?: string
  chat?: boolean
  /** asked in a private room (`chat_room{private}`), where anyone whose
   * role allows the act may vouch for them */
  private?: boolean
  room?: Room
  /** the escalation the turn is answering (operator-escalate.ts) */
  raised?: string
}

/** A chat room a turn came from (operator-rooms.ts `roomsOf`): its
 * platform, the connection whose bot speaks there, the platform's id for it
 * and its eid here, its server (none for a direct room), and the message
 * the turn answers. */
export type Room = {
  via: string
  connection: string
  room: string
  eid: string
  server?: string
  message: string
}

/** The controls an approval sent to a chat room is posted with, by what a
 * press of each does: the prefix of its id, before the approval's eid
 * (operator-private.ts). */
export let ROOM = { approve: 'approve:', decline: 'decline:' } as const

// Send the approval `eid`, asked in `words`, to `at.room`, to the person's own
// account there alone, with Approve and Decline: whether it was sent, which
// it is not where they have no account there linked to them.
let toRoom = async (
  host: Asking,
  store: Store,
  space: Space,
  at: At,
  eid: string,
  words: string,
) => {
  let room = at.room
  if (!room) return false
  let { posting } = await import('@yaks/chat')
  let mine = await host.directTo(room.via, space.eid, at.person)
  if (!mine) return false
  let id = crypto.randomUUID()
  let rows = posting(await host.platform(room.via), {
    entity: { eid: id },
    chat_message: {
      room: room.eid,
      connection: room.connection,
      message_id: room.message,
    },
  }, {
    eid: id,
    text: words,
    // A direct room is theirs alone already.
    ...room.server ? { to: mine.account } : {},
    controls: [
      { id: ROOM.approve + eid, label: 'Approve' },
      { id: ROOM.decline + eid, label: 'Decline' },
    ],
  })
  if (!rows.length) return false
  await store.g.apply(rows, { trusted: true })
  return true
}

/** Who else may answer what a turn asks (operator-route.ts): the space's
 * members and their roles, and what to call a list of them. */
export type Others = {
  seats: () => Promise<Member[]>
  names: (people: string[]) => Promise<string>
}

/** The rows of an approval waiting: its own, a line of the person's
 * conversation, and a decision for each other person who may answer it,
 * in their Updates and alerted to them. Its own row is the person's
 * decision only where they may answer it. */
export let waiting = async (
  store: Pick<Store, 'g'>,
  space: string,
  eid: string,
  row: Approval,
): Promise<Bundle[]> => {
  let may = approversOf(row)
  let { filed: _, ...ask } = asking(row, space)
  let top = await topOf(store.g, row.session)
  return [
    ...await againOf(store, space, top, row),
    {
      entity: { eid },
      operator_approval: row,
      // What it asks of them, in their Updates and alerted to them wherever
      // they are (operator-alerting.ts), so it waits for nobody to watch.
      ...may.includes(row.person) ? asking(row, space) : {},
      // A line of the conversation the web draws as its card
      // (`approvalCard`), holding no words, so the model hears of it only
      // in the call's answer.
      entry: { session: top, from: 'the system' },
      $actor: { by: space, via: row.session },
    },
    ...may.filter((p) => p != row.person).map((p) => ({
      entity: { eid: askOf(eid, p) },
      ...ask,
      filed: { assignee: p, project: space },
      approval_ask: { approval: eid },
      $actor: { by: space, via: row.session },
    })),
  ]
}

// The open approvals of conversation `top` asking the act `row` asks anew:
// moved on from, they are settled (`SETTLED.again`).
let againOf = async (
  store: Pick<Store, 'g'>,
  space: string,
  top: string,
  row: Approval,
) => {
  let older = (await store.g.read(
    line`.operator_approval.person=${row.person}&*`,
  )).filter((b) =>
    unanswered(b) && sameAct(b.operator_approval as Approval, row)
  )
  let ours = await Promise.all(
    older.map(async (b) =>
      await topOf(store.g, (b.operator_approval as Approval).session) == top
    ),
  )
  return (await Promise.all(
    older.filter((_, i) => ours[i]).map((b) =>
      settling(store.g, space, b, SETTLED.again)
    ),
  )).flat()
}

/** The decision asking `person` about the approval `eid`. */
export let askOf = (eid: string, person: string): string =>
  derivedEid(`operator-approval-ask|${eid}|${person}`)

export let asker = (
  host: Asking,
  store: Store,
  space: Space,
  at: At,
  text: (number: string, words: string) => Promise<unknown>,
  others?: Others,
): Ask =>
async ({ tool, args, say, terms, need, of }) => {
  // Who answers it, by the one rule (operator-route.ts): where the person's
  // role does not allow it and nothing proved who asked, the person first
  // confirms it is theirs, then those whose role allows it are asked.
  let { why, approvers } = of
    ? {
      why: of == at.person ? 'identity' as const : 'authority' as const,
      approvers: [of],
    }
    : others
    ? route({
      need,
      person: at.person,
      seats: await others.seats(),
      // Terms are agreed to by the one they bind.
      private: at.private && tool != 'app_transfer' && !terms,
    })
    : { why: 'identity' as const, approvers: [at.person] }
  if (!approvers.length) {
    throw refuse('access', `Nobody in ${space.slug} may approve "${say}".`)
  }
  let first = why == 'authority' && !!at.number
  let row: Approval = {
    person: at.person,
    session: at.session,
    ...at.number ? { number: at.number } : {},
    ...at.raised ? { raised: at.raised } : {},
    tool,
    args,
    say,
    ...terms ? { terms } : {},
    ...first
      ? { then: approvers }
      : why == 'authority'
      ? { why, approvers }
      : approvers.length > 1
      ? { approvers }
      : {},
  }
  let eid = crypto.randomUUID()
  await store.g.apply(await waiting(store, space.eid, eid, row), {
    trusted: true,
  })
  let also = approvers.filter((p) => p != at.person)
  if (why == 'authority' && !first) {
    return `Nothing has happened yet. ${
      of
        ? 'The account it spends from is someone else’s'
        : 'Their role does not allow it'
    } ` +
      `("${say}"), so it waits for ${await others!.names(also)} to ` +
      `approve it: each is asked in their Updates and alerted to it, and ` +
      `any one of them answers it for the rest. Tell ` +
      `them so. When it is answered, you are told here. Nothing else ` +
      `carries it out: not a later message asking for it, in any channel, ` +
      `nor another call of this tool.`
  }
  let vouched = !first && also.length
    ? ` In this private room, ${await others!.names(also)} may approve it ` +
      `for them too, from their Updates.`
    : ''
  let link = await host.link(space.eid, eid, digestOf(row))
  // Their own answer by chat or a letter is their tap (`vouching`); a text
  // anyone could send from their number is not.
  let only = terms
    ? 'It has terms, shown beside Approve, so only their press of it ' +
      'carries it out: no message of theirs, nor another call of this tool.'
    : 'Their own answer in their words, by chat or email, also ' +
      'approves or declines it as the tap does: record it with ' +
      'decision_relay, and its act runs on Approve. Nothing else carries it ' +
      'out: not a text, not someone else’s words, nor another call of this tool.'
  if (
    !at.chat && !at.number && await toRoom(
      host,
      store,
      space,
      at,
      eid,
      `${say}?${terms ? `\n\n${terms}` : ''}`,
    )
  ) {
    return `Nothing has happened yet. It waits for them to approve it ` +
      `("${say}"): a message in the room that only they can open, with ` +
      `Approve and Decline, is there now. Tell them in a line to press Show ` +
      `me on it, then Approve. Write no link to approve ` +
      `it.${vouched} ${only}`
  }
  if (at.chat && !at.number) {
    return `Nothing has happened yet. It waits for them to approve it ` +
      `("${say}"): a card with Approve and Decline is in their ` +
      `conversation and their Updates now, and they are alerted to it the ` +
      `way they chose. Tell them in a line to press Approve on it. ` +
      `Write no link to approve it; any other link they ` +
      `asked for still goes in your answer.${vouched} ${only}`
  }
  if (!at.number) {
    return `Nothing has happened yet. It waits for them to approve it ` +
      `("${say}"): give them this Markdown link in your answer, as it is, ` +
      `and tell them to tap it: ` +
      `[Approve: ${say}](${link})\nIt opens only for them, signed in, so ` +
      `it is safe to show where others read.${vouched} ${only}`
  }
  let went = await text(
    at.number,
    `${say}? Tap to approve: ${link}\n\n` +
      "If you didn't ask for this, ignore this text.",
  )
  if (went === false) {
    return `Nothing has happened yet. The person who asked no longer has ` +
      `${at.number}, so no link was texted. It waits for them to approve it ` +
      `("${say}") in their Updates, signed in. ${only}`
  }
  return `Nothing has happened yet. A link to approve it ("${say}") was ` +
    `texted to ${at.number}, and the tap ${
      first
        ? `confirms it is theirs; then, since their role does not allow it, ${await others!
          .names(approvers)} are asked to approve it`
        : 'carries it out'
    }. Tell them to tap it. ${only}`
}
