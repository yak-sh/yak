/**
 * The cards of Updates only yaks.app has, registered over @yaks/dashboard's: a
 * friend request, a friend's unread messages, an app or domain offered and a
 * proposed app change. `cards` is what yaks.app draws every card with: these
 * kinds, the package's, and where a card leads. `parts` draws the same card
 * as a part of a reply (@yaks/ux `Part`), from the row that holds its update.
 *
 * @module
 */
import {
  createContext,
  createElement as h,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
} from 'react'
import { parse } from '@yaks/query/core'
import type { Bundle } from '@yaks/graph'
import type { ComponentRenderer } from '@yaks/react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { More } from '@yaks/ui/More'
import { Transcript } from '@yaks/ui/Transcript'
import { define, type Registry } from '@yaks/render'
import type { Actions } from '@yaks/ux/context-menu'
import {
  answer,
  answering,
  type Apps,
  type At,
  card,
  cardKind,
  type Cards,
  chatAt as chatOn,
  composer,
  draftAt as draftOn,
  type Paths,
  type Placed,
  pressed,
  type Spot,
  updateForm,
  updateIds,
  type UpdateKind,
  updateResultAt as resultAt,
} from './updates-view.ts'
import { views as shared } from './views.ts'
import { messageLine } from './friend-message-view.ts'
import { chatPath, talkPath } from '@yaks/platform/routes'
import { type Update, updateOffers } from './offer-rows.ts'
import { appsOf, sideApps } from './side-rows.ts'
import type { Lines } from './updates-held.ts'

// What an offer is sent under (an app or domain offered, a friend request),
// and the answers it takes.
let offered = (u: Update): [[string, string], [string, string][]] =>
  u.transfer
    ? [['transfer', u.eid], [
      ['accept', u.transfer.kind == 'domain' ? 'Accept domain' : 'Accept app'],
      ...u.transfer.editor
        ? [
          ['accept-with-editor', 'Accept and keep editor'] as [string, string],
        ]
        : [],
      ['decline', 'Decline'],
    ]]
    : [['friend', u.friend!.person], [
      ['approved', 'Add friend'],
      ['declined', 'Not now'],
    ]]

let offerActions = (at: At, u: Update): Actions =>
  u.needs
    ? Object.fromEntries(
      offered(u)[1].map(([value, label]) => [
        `answer-${value}`,
        answer(at, u, 'answer', value, label),
      ]),
    )
    : {}

// Something the directory holds for a person to answer: its words, and a
// button for each answer while it needs them, the first filled.
let offerBody = (at: At, u: Update, actions: Actions) =>
  h(
    Fragment,
    null,
    h(
      'p',
      { className: 'Update_Words' },
      u.words,
      u.friend?.suggested
        ? h(
          'span',
          { 'data-inbox-pending': '' },
          ' Add them as a friend? They see a request only if you do.',
        )
        : null,
    ),
    u.needs
      ? updateForm(
        at,
        [offered(u)[0]],
        updateIds(at, u).answer,
        h(
          Card.Actions,
          null,
          answering(actions).map((a, i) => pressed(a, !i)),
        ),
      )
      : null,
  )

// A friend's unread messages as a small chat: what they said, and a box to
// answer them while they are still a friend.
let messageBody = (at: At, { message }: Update) => {
  let { friend, name, said, readOnly } = message!
  return h(
    Fragment,
    null,
    h(
      Transcript.Lines,
      null,
      said.map((m) => messageLine(m, m.to, name)),
    ),
    readOnly ? null : updateForm(
      at,
      [['message', friend]],
      undefined,
      composer({
        name: 'say',
        maxlength: 4000,
        'aria-label': `Your reply to ${name}`,
        placeholder: `Reply to ${name}…`,
      }),
    ),
  )
}

// Review a proposal as text. Opening this card never loads the proposed app.
let proposalBody = (at: At, u: Update): ReactNode => {
  let change = u.proposal!
  return h(
    Fragment,
    null,
    h('p', { className: 'Update_Words Update_ProposalWords' }, u.words),
    change.files.map(({ path, content }) =>
      h(
        More,
        { key: path, mod: 'quiet' },
        h(More.Summary, null, path),
        h(
          More.Body,
          { className: 'Update_Prose' },
          h(
            'pre',
            { className: 'Update_ProposalCode' },
            h('code', null, content),
          ),
        ),
      )
    ),
    change.outcome
      ? h('p', { className: 'Update_ProposalWords' }, change.outcome)
      : !change.files.length
      ? h(
        'p',
        { className: 'Update_Meta' },
        'This request needs proposed files before release.',
      )
      : null,
    u.needs && change.canPublish
      ? updateForm(
        at,
        [['approveProposal', u.eid]],
        undefined,
        h(Button, { type: 'submit', mod: 'go' }, 'Approve and release'),
      )
      : null,
    u.needs
      ? h(
        More,
        { mod: 'quiet', 'data-inbox-pending': '' },
        h(More.Summary, null, 'Return for changes'),
        h(
          More.Body,
          null,
          updateForm(
            at,
            [['returnProposal', u.eid]],
            undefined,
            composer({
              name: 'answer',
              placeholder: 'What needs to change?',
              'aria-label': 'Reason for returning the proposal',
            }, 'Return proposal'),
          ),
        ),
      )
      : null,
  )
}

// Something offered is answered, never set aside or marked.
let offer = {
  actions: offerActions,
  body: offerBody,
  unmarked: true,
  lasts: true,
}

/** yaks.app's kinds of card. */
export let views: Registry<UpdateKind> = define<UpdateKind>([
  cardKind('transfer', offer),
  cardKind('friend', offer),
  cardKind('message', {
    body: messageBody,
    corner: (_, u: Update) =>
      h(Card.Action, {
        type: 'button',
        'data-dock-friend': u.message!.friend,
        'data-dock-name': u.message!.name,
      }, 'Open chat'),
    unmarked: true,
    lasts: true,
  }),
  cardKind('proposal', { body: proposalBody, titled: true }),
])

/** Where yaks.app's cards lead. */
export let paths: Required<Omit<Paths, 'entity'>> = {
  updates: (space) => talkPath('updates', space),
  chat: chatPath,
}

/** What yaks.app draws its cards with. */
export let cards: Cards = {
  paths,
  kinds: define<UpdateKind>([...views.renderers, ...shared.renderers]),
}

/** What yaks.app's cards are drawn from beside the Operator's rows: the
 * directory's offers, and the title and address of each of a space's apps. */
export let lines: Lines = {
  also: { updateOffer: updateOffers },
  apps: {
    line: sideApps,
    of: (rows, space) =>
      appsOf(rows, space).map(({ eid, slug, title }) => ({ eid, slug, title })),
  },
}

/** Where an update opens its chat on yaks.app. */
export let chatAt = (
  space: Pick<Spot, 'slug'>,
  u: Pick<Update, 'from'>,
): string => chatOn(paths, space, u)

/** Where a draft of one of a space's apps is read on yaks.app. */
export let draftAt = (space: Pick<Spot, 'slug'>, draft: string): string =>
  draftOn(paths, space, draft)

/** A search's match, at its card on yaks.app. */
export let updateResultAt = (q: string, u: Placed): string =>
  resultAt(paths, q, u)

/** What a page that draws replies' parts gives so an update's card is drawn
 * among them: where the cards of the space `space` are drawn, the apps they
 * can be about, the person they are scoped to, and what takes their actions
 * (@yaks/dashboard/updates-browser), answering what lets go. */
export type Carding = {
  person: string
  at: (space: string) => At | undefined
  apps?: (space: string) => Apps
  bind?: (root: HTMLElement) => (() => void) | void
}

/** What the page gives its parts' cards; a page that gives none draws an
 * update as its words. */
export let Carded: ReturnType<typeof createContext<Carding | undefined>> =
  createContext<Carding | undefined>(undefined)

type Held = { space: string; update: Update }

// The row's update as the card Updates draws for it, its forms taken as they
// are there.
let UpdatePart = ({ e }: { e: Bundle }): ReactNode => {
  let given = useContext(Carded)
  let root = useRef<HTMLDivElement>(null)
  let { space, update } = e.updatePart as Held
  let at = given?.at(space)
  useEffect(() => {
    if (!at || !root.current) return
    return given?.bind?.(root.current) || undefined
  }, [!at, given?.bind])
  if (!given || !at) {
    return h(
      'p',
      { className: 'Update_Words' },
      update.subject || update.words,
    )
  }
  return h(
    'div',
    {
      ref: root,
      'data-inbox-scope': given.person,
      'data-inbox-home': at.space.slug,
    },
    card(at, update, given.apps?.(space) ?? []),
  )
}

/** The word a row holds one of a person's Updates under to be drawn as a
 * part: `updatePart{space, update}`, apart from `updateCard`, so a page whose
 * graph also lists Updates never counts it among them. */
export let updatePart = (space: string, update: Update): Held => ({
  space,
  update,
})

/** A row holding an update (`updatePart`) as a part of a reply: its card. */
export let parts: { renderers: ComponentRenderer[] } = {
  renderers: [{
    view: 'Conversation.Part',
    match: parse('.updatePart'),
    description:
      'One of a person’s Updates as its card: a decision with its choices, an app or domain offered, a friend request or a proposed app change, answered there as in Updates.',
    schema: { type: 'string', description: 'An update’s id.' },
    Render: UpdatePart,
  }],
}
