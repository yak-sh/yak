// The owner's copy of a support conversation. An answer `admin_support` sends
// a yaks.app person reaches them as an Update, a note in their Operator
// conversation or their connector's Wire (workers/yak support-reply.ts), and
// nothing of it reached the owner. Letters this box sends are Bcc'd to him
// (@yaks/mail `bcc`) and its texts copied to him (@yaks/phone `copy`); a
// support conversation is copied the same way: letters from the box to the
// first `copy` address from `copyFrom`, unless the person is the owner
// himself, or nobody's (a test account, @yaks/platform/bots `testIs`).
//
// Each conversation is one mail thread under one subject, what they asked. A
// person's words are sent as their feedback letter arrives (./effects.ts), and
// an answer as it is given; each letter opens with the request, then whatever
// of the conversation the owner has not been sent yet, each message quoted
// under who wrote it, and below them what was never part of the conversation:
// what fixed it and whether it is closed. A letter's eid derives from the
// newest turn it carries, so a call tried again finds the letter it already
// wrote.

import type { Bundle, Eid, ReadTx } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import type { SupportThread } from './api.ts'
import type { Options } from './service.ts'

/** One side's turn in a conversation, as its copy says it. */
type Turn = {
  id: string
  from: 'person' | 'platform'
  words: string
  fixes?: {
    eid: string
    title: string | null
    href?: string | null
    where?: string
  }[]
}

/** The letter whose newest turn is `said`: derived, so it is found. */
export let copyEid = (said: string): Eid => identityEid('support_copy', [said])

/// short('One. Two.', 20) -> 'One. Two.'
/// short('The board scrolls sideways on my phone', 20) -> 'The board scrolls…'
/// short('Hi\n\n  there', 20) -> 'Hi there'
/** `words` on one line, cut after the last whole word that fits in `max`. */
export let short = (words: string, max: number): string => {
  let flat = words.trim().replace(/\s+/g, ' ')
  if (flat.length <= max) return flat
  let cut = flat.slice(0, max).replace(/\s+\S*$/, '')
  return `${cut.replace(/[\s,;:–—-]+$/, '')}…`
}

/// about('It scrolls sideways. On my phone, too.') -> 'It scrolls sideways.'
/// about('Gmail mailbox\nI connected it but') -> 'Gmail mailbox'
/** What a conversation is about, from the line its thread is titled with. */
export let about = (title: string): string =>
  short(title.trim().split(/\n|(?<=[.!?])\s/)[0], 70)

/** The person a thread is for, as a reader names them. */
export let named = (t: SupportThread): string =>
  t.who?.name ?? t.who?.email ?? 'Someone'

/** The subject every copy of one conversation carries. */
export let subject = (t: SupportThread) => `${named(t)}: ${about(t.title)}`

/** The conversation as turns, oldest first: its opening words, then its
 * messages. */
let turns = (t: SupportThread): Turn[] => [
  { id: t.eid, from: 'person', words: t.words ?? t.title },
  ...(t.messages ?? []).map((m) => ({ ...m, id: m.eid })),
]

/// quoted('One.\n\nTwo.') -> '> One.\n> \n> Two.'
/** Words as they were sent, set off from the letter's own. */
export let quoted = (words: string): string =>
  words.trim().split('\n').map((line) => `> ${line}`).join('\n')

// What fixed it, said for the owner: a commit by what it changed, linked.
let fixed = (t: SupportThread, turn: Turn): string[] =>
  (turn.fixes ?? []).flatMap((f) => {
    if (!f.title) return []
    let what = f.title.replace(/^T-\d+\s+/, '')
    if (f.where) {
      return [`Fix: ${f.href ? `[${what}](${f.href})` : what} (${f.where})`]
    }
    return f.href
      ? [`Fixed by: [${what}](${f.href})`]
      : [`${t.completed ? 'Fixed by' : 'Tracked as'}: ${what}`]
  })

/** What one letter says: the request, then `fresh`, the turns not sent yet,
 * each under who wrote it, and the owner's notes below them. */
export let letter = (t: SupportThread, fresh: Turn[]) => {
  let all = turns(t)
  let [opening] = all
  let from = all.findIndex((turn) => turn.id == fresh[0].id)
  // The person's latest words before the fresh turns, which they answer.
  let asked = all.slice(1, from).findLast((turn) => turn.from == 'person')
  let shown = [
    opening,
    ...asked ? [asked] : [],
    ...fresh.filter((turn) => turn.id != opening.id),
  ]
  let us = t.page && t.app ? 'App support' : 'yaks.app'
  let messages = shown.flatMap((turn) =>
    turn.words.trim()
      ? [
        `**${turn.from == 'person' ? named(t) : us} wrote:**`,
        quoted(turn.words),
      ]
      : []
  )
  let state = t.completed
    ? 'This conversation is closed.'
    : all.some((turn) => turn.from == 'platform')
    ? 'This conversation is still open.'
    : 'Not answered yet.'
  return [
    ...messages,
    '—',
    ...new Set(fresh.flatMap((turn) => fixed(t, turn))),
    state,
    `[Open the conversation](${t.link})`,
  ].join('\n\n')
}

/** The letter copying `fresh` to the entity `to`, answering `before`. */
export let copyOf = (
  t: SupportThread,
  fresh: Turn[],
  copy: { to: Eid; from: string },
  before?: Eid,
): Bundle => ({
  entity: { eid: copyEid(fresh.at(-1)!.id) },
  doc: { title: subject(t), body: letter(t, fresh) },
  mail: { from: copy.from, ...before ? { reply_to: before } : {} },
  deliver: { to: copy.to },
})

/** The rows copying to the owner what of `t` he has not been sent: none where
 * copying is off, the person is the owner or nobody's, or it is all copied. */
export let copying = async (
  options: Pick<Options, 'copy' | 'copyFrom'>,
  tx: Pick<ReadTx, 'get' | 'read'>,
  t: SupportThread,
): Promise<Bundle[]> => {
  // On only when `copy` lists an address, as an effect's option is.
  let owners = Array.isArray(options.copy) ? options.copy : []
  let [owner] = owners
  let from = options.copyFrom
  if (!owner || !from || !t.person || t.who?.test) return []
  let email = t.who?.email?.toLowerCase()
  if (email && owners.some((o) => o.toLowerCase() == email)) return []
  let all = turns(t)
  let sent = new Set(
    (await tx.get(all.map((s) => copyEid(s.id)))).map((r) => r.entity.eid),
  )
  let last = all.findLastIndex((s) => sent.has(copyEid(s.id)))
  let fresh = all.slice(last + 1)
  if (!fresh.length) return []
  let [known] = await tx.read(line`.email.address=${owner}&.limit=1`)
  let to = known?.entity.eid ?? identityEid('support_copy_owner', [owner])
  let before = last < 0 ? undefined : copyEid(all[last].id)
  return [
    ...known ? [] : [{ entity: { eid: to }, email: { address: owner } }],
    copyOf(t, fresh, { to, from }, before),
  ]
}
