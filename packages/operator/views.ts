/**
 * The `/views` facet: what the Operator's own rows are drawn as wherever a
 * registry is asked for them. An approval (`operator_approval`) is a
 * `Conversation.Part`: a card saying what it would do, with Approve and
 * Decline while it waits for its person, or how it stands once answered here
 * or anywhere else. Approve and Decline are the registry's actions of the
 * row, each writing `approvalPress` (./operator-press.ts) through what the
 * page gives as `Pressing`; a page that gives none draws the card and
 * answers no click.
 *
 * @module
 */
import {
  createContext,
  createElement as h,
  type ReactNode,
  useContext,
  useState,
} from 'react'
import type { Bundle } from '@yaks/graph'
import { parse } from '@yaks/query/core'
import type { ComponentRenderer } from '@yaks/react'
import { actions } from '@yaks/render'
import { Card, ErrorNotice } from '@yaks/ui/parts'
import {
  type Approval,
  approversOf,
  CHOICE,
  digestOf,
  settledWhy,
  WAS,
  type Was,
} from './operator-approval-card.ts'
import { approvalPress, type Pressing as Press } from './operator-press.ts'
import { pressedOf } from './operator-press.ts'

/** Where a press of an approval is written: the Operator store's `/apply`,
 * answered with the row saying where the approval stands. */
export let Pressing: ReturnType<
  typeof createContext<((press: Bundle) => Promise<Bundle[]>) | undefined>
> = createContext<((press: Bundle) => Promise<Bundle[]>) | undefined>(
  undefined,
)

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

// What a press came to, as the card says it at once.
let PRESSED: Record<string, string> = {
  done: 'Approved and done.',
  declined: 'Declined. Nothing was done.',
  failed: 'Approved, but it could not be done.',
  used: 'This was answered already.',
  gone: 'What this was for changed or is gone. Ask again.',
  theirs: 'Only the person it is for can answer this.',
}

/** An action an approval offers: its button's word, and the write a press of
 * it makes. */
export type Act = {
  name: Press['act']
  label: string
  run: (b: Bundle) => Record<string, Record<string, unknown>>
}

let act = (name: Press['act'], label: string): Act => ({
  name,
  label,
  run: (b) => {
    let { entity: _, ...patch } = approvalPress({
      approval: b.entity.eid,
      digest: digestOf(b.operator_approval as Approval),
      act: name,
    })
    return patch as Record<string, Record<string, unknown>>
  },
})

type Said = { status: string; error?: string; busy?: boolean; done?: boolean }

let ApprovalCard = ({ e: b }: { e: Bundle }): ReactNode => {
  let press = useContext(Pressing)
  let [said, say] = useState<Said>()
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
  let waiting = state == 'waiting'
  // once its row says how it was answered, the row is what the card says
  let now = waiting ? said : undefined
  let pressed = async (action: Act) => {
    say({
      status: action.name == 'approve' ? 'Approving…' : 'Declining…',
      busy: true,
    })
    try {
      if (!press) {
        throw new Error('an approval was pressed on a page that answers none')
      }
      let answer = pressedOf(
        await press({ entity: { eid: b.entity.eid }, ...action.run(b) }),
      )
      let refused = answer.state == 'failed' || answer.state == 'forbidden'
      say({
        done: true,
        status: refused ? '' : (answer.state == 'used' &&
          (answer.said || WAS[answer.was as Was])) ||
          PRESSED[answer.state] || '',
        ...refused
          ? {
            error: answer.state == 'failed'
              ? 'The approved action could not finish. Ask the Operator to try again.'
              : 'Only the person assigned to the approval can answer.',
          }
          : {},
      })
    } catch (error) {
      globalThis.reportError?.(error)
      say({
        status: 'Waiting for your answer.',
        error: 'The approval response could not be saved. Try again.',
      })
    }
  }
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
        now?.status ?? ((b.cancelled && settledWhy(b)) || CARD[state]),
      ),
      empty: true,
      actions: waiting && actions(views, b).map((action) =>
        h(Card.Action, {
          key: action.name,
          type: 'button',
          'data-act': action.name,
          disabled: now?.busy,
          hidden: now?.done,
          onClick: () => void pressed(action),
        }, action.label)
      ),
    },
    h(
      ErrorNotice.Slot,
      null,
      h(
        ErrorNotice,
        now?.error
          ? { onDismiss: () => say({ ...now!, error: undefined }) }
          : null,
        now?.error,
      ),
    ),
  )
}

/** The Operator's renderers and the actions its rows offer. */
export let views: {
  renderers: ComponentRenderer[]
  actions: Record<string, Act[]>
} = {
  renderers: [{
    view: 'Conversation.Part',
    match: parse('.operator_approval'),
    description:
      'An approval: what it would do, with Approve and Decline while it waits for its person, or how it was answered.',
    schema: { type: 'string', description: 'An approval’s id.' },
    Render: ApprovalCard,
  }],
  actions: {
    operator_approval: [act('approve', 'Approve'), act('decline', 'Decline')],
  },
}

/** An approval as a line of its person's conversation: its part. */
export let approvalCard = (b: Bundle): ReactNode => h(ApprovalCard, { e: b })
