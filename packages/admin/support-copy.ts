// The owner's copy of a support conversation. An answer `admin_support` sends
// a yaks.app person reaches them as an Update, a note in their Operator
// conversation or their connector's Wire (workers/yak support-reply.ts), and
// nothing of it reached the owner. Letters this box sends are Bcc'd to him
// (@yaks/mail `bcc`) and its texts copied to him (@yaks/phone `copy`); a
// support conversation is copied the same way: letters from the box to the
// first `copy` address from `copyFrom`, unless the person is the owner
// himself, or nobody's (a test account, @yaks/platform/bots `testIs`).
//
// Each conversation is one mail thread under one subject, the person and what
// they asked about, and each side of it is one letter carrying the whole message: "Ann: …" for
// what they said, "We answered: …" for us, the newest saying whether it is
// settled, each ending with the one link to the conversation. An answer copies
// whatever of the conversation the owner has not been sent yet, in order, so
// the thread reads as the conversation. A copy's eid derives from what it
// copies, so a call tried again finds the copy it already wrote.

import type { Bundle, Eid, ReadTx } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import type { SupportThread } from './api.ts'
import type { Options } from './service.ts'

/** What one call answered: words, a fix, a completion. */
export type Answered = { said: boolean; complete: boolean }

/** One side's turn in a conversation, as its copy says it. */
type Turn = {
  id: string
  from: 'person' | 'platform'
  words: string
  fixes?: { eid: string; title: string | null }[]
}

/** The copy of `said`, a message or a completion: derived, so it is found. */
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
/** What a conversation is about: the first sentence of what opened it. */
export let about = (words: string): string =>
  short(words.trim().split(/\n|(?<=[.!?])\s/)[0], 60)

/** The person a thread is for, as a reader names them. */
export let named = (t: SupportThread): string =>
  t.who?.name ?? t.who?.email ?? 'Someone'

/** The subject every copy of one conversation carries. */
export let subject = (t: SupportThread) =>
  `${named(t)}: ${about(t.words ?? t.title)}`

/** The conversation as turns, oldest first: its opening words, its messages,
 * and our completion where this call completed it without a word. */
let turns = (t: SupportThread, a: Answered): Turn[] => [
  { id: t.eid, from: 'person', words: t.words ?? t.title },
  ...(t.messages ?? []).map((m) => ({ ...m, id: m.eid })),
  ...a.complete && !a.said
    ? [{
      id: `${t.eid}|completed|${t.completed?.at ?? ''}`,
      from: 'platform' as const,
      words: '',
    }]
    : [],
]

/** What one turn's copy says, and whether the conversation is settled when
 * it is the newest. */
export let letter = (t: SupportThread, turn: Turn, newest: boolean) => {
  let said = turn.from == 'person'
    ? `${named(t).split(' ')[0]}: ${turn.words.trim()}`
    : turn.words
    ? `We answered: ${turn.words.trim()}`
    : ''
  let fixes = (turn.fixes ?? []).map((f) => `Fix: ${f.title ?? f.eid}`)
  let settled = newest && turn.from == 'platform'
    ? t.completed ? 'Settled.' : 'Still open.'
    : ''
  return [said, ...fixes, settled, `[Open the conversation](${t.link})`]
    .filter(Boolean).join('\n\n')
}

/** The letter copying `turn` to the entity `to`, answering `before`. */
export let copyOf = (
  t: SupportThread,
  turn: Turn,
  newest: boolean,
  copy: { to: Eid; from: string },
  before?: Eid,
): Bundle => ({
  entity: { eid: copyEid(turn.id) },
  doc: { title: subject(t), body: letter(t, turn, newest) },
  mail: { from: copy.from, ...before ? { reply_to: before } : {} },
  deliver: { to: copy.to },
})

/** The rows copying to the owner what of `t` he has not been sent: none where
 * copying is off, the call said nothing new, the person is the owner or
 * nobody's, or it is all copied. */
export let copying = async (
  options: Pick<Options, 'copy' | 'copyFrom'>,
  tx: ReadTx,
  t: SupportThread,
  a: Answered,
): Promise<Bundle[]> => {
  // On only when `copy` lists an address, as an effect's option is.
  let owners = Array.isArray(options.copy) ? options.copy : []
  let [owner] = owners
  let from = options.copyFrom
  if (!owner || !from || !t.person || t.who?.test) return []
  if (!a.said && !a.complete) return []
  if (a.said && !t.messages?.some((m) => m.from == 'platform')) return []
  let email = t.who?.email?.toLowerCase()
  if (email && owners.some((o) => o.toLowerCase() == email)) return []
  let all = turns(t, a)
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
    ...fresh.map((turn, i) =>
      copyOf(
        t,
        turn,
        i == fresh.length - 1,
        { to, from },
        i ? copyEid(fresh[i - 1].id) : before,
      )
    ),
  ]
}
