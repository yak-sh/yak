/**
 * The cards of Updates only yaks.app has, registered over @yaks/dashboard's: a
 * friend request, a friend's unread messages, an app or domain offered and a
 * proposed app change. `cards` is what yaks.app draws every card with: these
 * kinds, the package's, and where a card leads.
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { More } from '@yaks/ui/More'
import { Transcript } from '@yaks/ui/Transcript'
import { define, type Registry } from '@yaks/render'
import type { Actions } from '@yaks/ux/context-menu'
import {
  answer,
  answering,
  type At,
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
} from '@yaks/dashboard/updates-view'
import { views as shared } from '@yaks/dashboard/views'
import { messageLine } from './friend-message-view.ts'
import { chatPath, talkPath, taskEntityPath } from './routes.ts'
import type { Update } from './update-rows.ts'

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

// A game a message asks them to join, the newest of them.
let gameActions = (_: At, { message }: Update): Actions => {
  let game = message!.said.findLast((m) => m.invite)?.invite
  return { game: game ? { label: 'Join game', href: game } : undefined }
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
    actions: gameActions,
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
export let paths: Required<Paths> = {
  updates: (space) => talkPath('updates', space),
  chat: chatPath,
  entity: taskEntityPath,
}

/** What yaks.app draws its cards with. */
export let cards: Cards = {
  paths,
  kinds: define<UpdateKind>([...views.renderers, ...shared.renderers]),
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
