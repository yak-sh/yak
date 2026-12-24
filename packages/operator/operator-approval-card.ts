import type { ReactNode } from 'react'
// An approval as a line of its person's conversation (yaks.app's operator-approvals.ts):
// what its row holds, the digest its link and its card are bound to, and the
// card the web draws of it. Pure, so the browser's conversation draws it too.
import type { Bundle } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { Card, ErrorNotice } from '@yaks/ui/parts'
import { createElement as h } from 'react'

type Args = Record<string, unknown>

/** The choices an approval offers, as a decision's (@yaks/task). */
export let CHOICE = { approve: 'Approve', decline: 'Decline' }

/** An approval as what it asks of its person, a decision assigned to them
 * in the space: Needs you in their Updates and alerted the way they chose
 * (yaks.app's operator-alerts.ts), answered by Approve or Decline from any of them. */
export let asking = (a: Pick<Approval, 'person' | 'say'>, space: string) => ({
  task: {},
  doc: { title: `${a.say}?` },
  decision: {
    question: `${a.say}?`,
    choices: [
      { label: CHOICE.approve, description: 'Do it now.' },
      { label: CHOICE.decline, description: "Don't do it." },
    ],
  },
  filed: { assignee: a.person, project: space },
})

/** How an approval already answered was answered, as a later press of it
 * says: by anyone, on any card, link or message. */
export type Was =
  | 'approved'
  | 'declined'
  | 'withdrawn'
  | 'settled'
  | 'answering'

/** The line a later press of an answered approval says of it. */
export let WAS: Record<Was, string> = {
  approved: 'It was approved already.',
  declined: 'It was declined already. Nothing was done.',
  withdrawn: 'It was withdrawn. Nothing was done.',
  settled: 'It no longer waits. Nothing was done.',
  answering: 'It is being answered now.',
}

/** Why an approval nobody answered no longer waits: what it acts on is
 * settled, so it leaves Updates, and a press of it says this
 * (`cancelled.reason`, yaks.app's operator-approvals.ts `settling`). */
export let SETTLED = {
  /** the Operator asked for the same act again, in a newer approval */
  again: 'It was asked for again, and the newer request is the one to ' +
    'answer. Nothing was done.',
  /** the run that asked for it stopped before it was answered */
  ended: 'The work that asked for it stopped before it was answered. ' +
    'Nothing was done. Ask again if you still want it.',
  /** it lapsed unanswered while approvals still did */
  lapsed: 'It waited too long and lapsed. Nothing was done. Ask again if ' +
    'you still want it.',
}

/** Why `row`, an approval, was settled unanswered, where it was. */
export let settledWhy = (row: Bundle): string | undefined =>
  (row.cancelled as { reason?: string } | undefined)?.reason || undefined

/** How `rows` (an approval's row, then the decisions asking others) were
 * answered. */
export let wasOf = (rows: Bundle[]): Was => {
  let [row] = rows
  if (row.verified) return 'approved'
  if (row.declined) return 'declined'
  if (row.cancelled) return settledWhy(row) ? 'settled' : 'withdrawn'
  let choice = rows.map((b) => (b.decided as { choice?: string })?.choice)
    .find(Boolean)
  return choice == CHOICE.approve
    ? 'approved'
    : choice
    ? 'declined'
    : 'answering'
}

/** An act waiting for a tap, as its row keeps it. */
export type Approval = {
  person: string
  /** the session whose call asked, whose tools run it */
  session: string
  tool: string
  args: Args
  /** what it does, in the person's words */
  say: string
  /** where the link was texted; absent where the person approves on its
   * card in their chat or on a link in the Operator's answer, which only
   * they, signed in, open */
  number?: string
  /** when it would have lapsed, on a row written while approvals did; read
   * now only by its digest, which its link is bound to */
  expires?: string
  /** why it waits (@yaks/operator/operator-route); identity where absent */
  why?: 'identity' | 'authority'
  /** everyone who may answer it; the person alone where absent */
  approvers?: string[]
  /** who approves it once the person confirms it is theirs, where their
   * role does not allow it and nothing proved who asked */
  then?: string[]
  /** the escalation the turn that asked it was answering */
  raised?: string
}

/** Everyone who may answer an approval. */
export let approversOf = (a: Pick<Approval, 'person' | 'approvers'>) =>
  a.approvers ?? [a.person]

// The JSON of `v` with its keys in order, so a row read back from the store
// digests as it did when written.
let sorted = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(sorted).join(',')}]`
    : v && typeof v == 'object'
    ? `{${
      Object.keys(v).sort().map((k) =>
        `${JSON.stringify(k)}:${sorted((v as Args)[k])}`
      ).join(',')
    }}`
    : JSON.stringify(v ?? null)

/** Whether `a` and `b` ask the same act of the same person. */
export let sameAct = (a: Approval, b: Approval): boolean =>
  sorted([a.person, a.tool, a.args]) == sorted([b.person, b.tool, b.args])

/** The act a link is bound to: everything its row says, in 128 bits,
 * which the seal's mac keeps anyone from choosing. */
export let digestOf = (a: Approval): string =>
  sha256(
    sorted([a.person, a.session, a.tool, a.args, a.say, a.number, a.expires]),
  ).slice(0, 32)

// How a card's approval stands, in a line under what it would do.
let CARD = {
  waiting:
    'The request is on hold until you approve the request card in chat or Updates.',
  approved: 'Approved.',
  approving: 'Approved in your Updates. Carrying it out…',
  declined: 'Declined. Nothing was done.',
  withdrawn: WAS.withdrawn,
  others: 'Waiting for someone whose role allows it to approve it.',
}

/** An approval as a line of its person's conversation: a card saying what
 * it would do, with Approve and Decline the page's script presses in place
 * (yaks.app's operator-page.ts), or, once answered here or anywhere else, how it
 * stands. It waits until it is answered. */
export let approvalCard = (b: Bundle): ReactNode => {
  let a = b.operator_approval as Approval
  let choice = (b.decided as { choice?: string } | undefined)?.choice
  let state: keyof typeof CARD = b.verified
    ? 'approved'
    : b.declined || (choice && choice != CHOICE.approve)
    ? 'declined'
    : choice
    ? 'approving'
    : b.cancelled
    ? 'withdrawn'
    : approversOf(a).includes(a.person)
    ? 'waiting'
    : 'others'
  return h(
    Card,
    {
      'data-approval': b.entity.eid,
      'data-digest': digestOf(a),
      'data-state': state,
      title: `${a.say}?`,
      subtitle: h(
        'span',
        { role: 'status', 'data-approval-status': '' },
        (b.cancelled && settledWhy(b)) || CARD[state],
      ),
      empty: true,
      actions: state == 'waiting' && [
        h(Card.Action, {
          key: 'approve',
          type: 'button',
          'data-act': 'approve',
        }, 'Approve'),
        h(Card.Action, {
          key: 'decline',
          type: 'button',
          'data-act': 'decline',
        }, 'Decline'),
      ],
    },
    h(ErrorNotice.Slot, null, h(ErrorNotice, null)),
  )
}
