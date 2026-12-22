export let actionKinds = [
  'choose',
  'dismiss',
  'snooze',
  'unsnooze',
  'friend',
  'transfer',
  'seen',
  'reply',
  'message',
  'approveProposal',
  'returnProposal',
] as const

export type ActionKind = typeof actionKinds[number]

/** The kinds that send a person's words about a card (to its Operator, or
 * to the friend who wrote it) and leave the card as it was: each send is an
 * action of its own, and the card stays open for another. */
export let sayKinds: readonly ActionKind[] = ['reply', 'message']

/** A card action and the answer its host has committed. `seen` is the
 * person opening a space's Updates where no page was asked for (a view
 * shown in place): what it shows is read, as opening the page reads it. Its
 * target is the space. */
export type InboxAction = {
  space: string
  kind: ActionKind
  target: string
  answer: string
}

/** What the host says it did, and where the conversation the action
 * started goes on (`href`), which the page opens. */
export type InboxReceipt = { label: string; href?: string }

export let actionLabel = ({ kind, answer }: InboxAction): string => {
  switch (kind) {
    case 'friend':
      return answer == 'approved' ? 'Request sent' : 'Dismissed'
    case 'choose':
      return 'Answer sent'
    case 'dismiss':
      return 'Dismissed'
    case 'snooze':
      return 'Snoozed'
    case 'unsnooze':
      return 'Back in Updates'
    case 'transfer':
      return answer == 'decline' ? 'Declining…' : 'Accepting…'
    case 'approveProposal':
      return 'Releasing…'
    case 'returnProposal':
      return 'Returning…'
    case 'seen':
      return 'Read'
    case 'reply':
    case 'message':
      return 'Sending…'
  }
}

/** The answer control a card's form submits. */
export let answerField = (kind: ActionKind): string =>
  kind == 'choose'
    ? 'choice'
    : kind == 'snooze'
    ? 'until'
    : sayKinds.includes(kind)
    ? 'say'
    : 'answer'
