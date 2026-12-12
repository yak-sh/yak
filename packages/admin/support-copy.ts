// The owner's copy of a support answer. An answer `admin_support` sends a
// yaks.app person reaches them as an Update, a note in their Operator
// conversation or their connector's Wire (workers/yak support-reply.ts), and
// nothing of it reached the owner. Letters this box sends are Bcc'd to him
// (@yaks/mail `bcc`) and its texts copied to him (@yaks/phone `copy`); an
// answer is copied the same way: a letter from the box to the first `copy`
// address from `copyFrom`, unless the person is the owner himself.
//
// The copies to one person are one thread: each answers the copy before it,
// all under the one subject naming them, so his mail client files them
// together. The copy's eid derives from what it copies, so a call tried again
// finds the copy it already wrote.

import type { Bundle, Eid, ReadTx } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import type { SupportThread } from './api.ts'
import type { Options } from './service.ts'

/** What one call answered: words, a fix, a completion. */
export type Answered = { said: boolean; complete: boolean }

/** The copy of `said`, a message or a completion: derived, so it is found. */
export let copyEid = (said: string): Eid => identityEid('support_copy', [said])

/** The person a thread is for as a mail client names them. */
export let named = (t: SupportThread): string => {
  let { name, email } = t.who ?? {}
  return name && email ? `${name} <${email}>` : email ?? name ?? t.person ?? ''
}

/** The subject every copy to one person carries. */
export let subject = (t: SupportThread) => `Support with ${named(t)}`

/** What the answer told the thread's person, and the id it is copied under:
 * the platform's newest message where the call said something, else the
 * completion. */
export let told = (t: SupportThread, a: Answered) => {
  let m = a.said ? t.messages?.findLast((m) => m.from == 'platform') : undefined
  if (a.said && !m) return undefined
  let done = a.complete ? 'It is completed.' : ''
  if (!m) {
    return done
      ? { id: `${t.eid}|completed|${t.completed?.at ?? ''}`, words: done }
      : undefined
  }
  let fixes = m.fixes.map((f) => `Fix: ${f.title ?? f.eid}`)
  return {
    id: m.eid,
    words: [m.words, ...fixes, done].filter(Boolean).join('\n\n'),
  }
}

/** The letter copying `words` to the entity `to`, answering `before`. */
export let copyOf = (
  t: SupportThread,
  said: { id: string; words: string },
  copy: { to: Eid; from: string },
  before?: Eid,
): Bundle => ({
  entity: { eid: copyEid(said.id) },
  doc: {
    title: subject(t),
    body: `yaks.app answered ${named(t)} in “${t.title}” (${t.eid}):\n\n` +
      `${said.words}\n\n${t.link}`,
  },
  mail: { from: copy.from, ...before ? { reply_to: before } : {} },
  deliver: { to: copy.to },
})

/** The rows copying what the call answered in `t` to the owner: none where
 * copying is off, nobody was told, the person is the owner, or it is copied. */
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
  let said = told(t, a)
  if (!owner || !from || !t.person || !said) return []
  let email = t.who?.email?.toLowerCase()
  if (email && owners.some((o) => o.toLowerCase() == email)) return []
  if ((await tx.get([copyEid(said.id)]))[0]) return []
  let [known] = await tx.read(line`.email.address=${owner}&.limit=1`)
  let to = known?.entity.eid ?? identityEid('support_copy_owner', [owner])
  let [before] = await tx.read(
    line`.mail.from=${from}&.deliver.to=${to}&.doc.title=${
      subject(t)
    }&.order=-created.at&.limit=1`,
  )
  return [
    ...known ? [] : [{ entity: { eid: to }, email: { address: owner } }],
    copyOf(t, said, { to, from }, before?.entity.eid),
  ]
}
