/**
 * A person's Updates as cards (D-475 step 4): a notice, a question that needs
 * them with its choices, an offer (an app or domain, a friend request), and a
 * friend's message, each with what acts on it. The server draws a space's
 * Updates page with them from the person's rows (./update-rows.ts), and the
 * browser draws the cards again as the rows move (./updates-list-browser.ts).
 * A card's forms are taken by @yaks/inbox's actions through the page graph.
 * What can be done with an update is declared once (`updateActions`): its
 * card's buttons and links, and its menu (a right-click, a long press, its ⋯:
 * @yaks/ux/context-menu), are drawn from it.
 *
 * @module
 */
import { Snooze } from '@yaks/wake/SnoozeControl'
import { createElement as h, Fragment, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Composer } from '@yaks/ui/Composer'
import { Card } from '@yaks/ui/Card'
import { Empty } from '@yaks/ui/Empty'
import { Search } from '@yaks/ui/Search'
import { Form } from '@yaks/ui/Form'
import { More } from '@yaks/ui/More'
import { Preview } from '@yaks/ui/Preview'
import { State } from '@yaks/ui/State'
import { Tabs } from '@yaks/ui/Tabs'
import { READY } from '@yaks/ui/navigate'
import { Time } from '@yaks/ui/Time'
import { MessageQuote, Transcript } from '@yaks/ui/Transcript'
import { markdown } from '@yaks/ui/prose'
import { actionKinds } from '@yaks/inbox/actions'
import type { Choice } from '@yaks/task'
import { chatPath, talkPath, taskEntityPath } from './routes.ts'
import { entityLink } from '@yaks/ux/entity-popup'
import {
  type Action,
  actionProps,
  type Actions,
  menuOf,
  MoreMenu,
} from '@yaks/ux/context-menu'
import { messageLine } from './friends-dock-view.ts'
import type { Bundle } from '@yaks/graph'
import {
  newsOrder,
  type Shown,
  updateAnchor,
  type UpdateFilter,
} from '@yaks/dashboard/update-rows'
import { SHOWN, spaceUpdates, type Update } from './update-rows.ts'

/** The space a card is drawn in: what links into it, and its Operator's
 * name. */
export type Spot = {
  eid: string
  slug: string
  title?: string
  operator: string
}

/** The apps an update can be about, by eid, where they open. */
export type Apps = { eid: string; slug: string; title: string }[]

/** Where an update opens its chat: the conversation it came from, at the
 * entry it was written from, drawn from just before that entry so an old
 * one is on the page, and named in the address the page scrolls to and marks
 * (`row-<entry>`). */
export let chatAt = (space: Pick<Spot, 'slug'>, u: Pick<Update, 'from'>) => {
  let at = chatPath(space.slug, u.from?.chat)
  let { entry, seq } = u.from ?? {}
  return entry ? `${at}${seq ? `?from=${seq - 1}` : ''}#row-${entry}` : at
}

// The inbox, All updates and a search or archive can share one document.
// Browser commands (popover targets and submit buttons) resolve ids across
// that document, including hidden views. Only the inbox owns the public link.
let ids = ({ space, scope }: Pick<At, 'space' | 'scope'>, u: Update) => {
  let anchor = updateAnchor(u.eid)
  let card = scope ? `${scope}-${space.slug}-${anchor}` : anchor
  return {
    card,
    menu: `menu-${card}`,
    answer: `answer-${card}`,
    dismiss: `dismiss-${card}`,
  }
}

// An answer a card's button sends: its value and its label.
type Answer = [string, string]

// What an offer is sent under (an app or domain offered, a friend request),
// and the answers it takes.
let offered = (u: Update): [[string, string], Answer[]] | undefined =>
  u.transfer
    ? [['transfer', u.eid], [
      ['accept', u.transfer.kind == 'domain' ? 'Accept domain' : 'Accept app'],
      ...u.transfer.editor
        ? [['accept-with-editor', 'Accept and keep editor'] as Answer]
        : [],
      ['decline', 'Decline'],
    ]]
    : u.friend
    ? [['friend', u.friend.person], [
      ['approved', 'Add friend'],
      ['declined', 'Not now'],
    ]]
    : undefined

// A question's choices, the one it recommends first.
let ranked = (u: Update) =>
  [...u.choices ?? []].sort((a, b) =>
    +(b.label == u.recommended) - +(a.label == u.recommended)
  )

/** What can be done with the update `u` drawn at `at`, declared once: its
 * card's buttons and links, and its menu, are drawn from these. A question
 * is answered by one of its choices and an offer by one of its answers,
 * while they need the person; a question or notice leads to the chat it came
 * from, the app it is about and the Operator's entity it tells of; a notice
 * is put away; a friend's messages may carry a game to join, the newest
 * of which the menu offers. */
export let updateActions = (at: At, u: Update, apps: Apps): Actions => {
  let { space, apex } = at
  let id = ids(at, u)
  let offer = offered(u)
  let told = !offer && !u.message && !u.proposal
  let game = u.message?.said.findLast((m) => m.invite)?.invite
  let app = told ? apps.find((a) => a.eid == u.about) : undefined
  let about = !told
    ? undefined
    : u.needs
    ? { eid: u.eid, kind: 'decision' }
    : u.about && u.aboutKind
    ? { eid: u.about, kind: u.aboutKind }
    : undefined
  let answers: [string, Action][] = !u.needs
    ? []
    : offer
    ? offer[1].map(([value, label]) => [
      `answer-${value}`,
      { label, submits: id.answer, sends: ['answer', value] },
    ])
    : ranked(u).map((c) => [
      `choice-${c.label}`,
      { label: c.label, submits: id.answer, sends: ['choice', c.label] },
    ])
  return {
    ...Object.fromEntries(answers),
    chat: told ? { label: 'See the chat', href: chatAt(space, u) } : undefined,
    app: app
      ? {
        label: `Open ${app.title || app.slug}`,
        href: `https://${space.slug}.${apex}/${app.slug}/`,
        tab: false,
      }
      : undefined,
    about: about
      ? {
        label: `View ${about.kind}`,
        href: taskEntityPath(space.slug, about.eid),
      }
      : undefined,
    game: game ? { label: 'Join game', href: game } : undefined,
    copy: {
      label: 'Copy link',
      // A search result or archived item may have left the live inbox.
      link: at.scope == 'history' && at.back
        ? `${at.back}#${id.card}`
        : `${talkPath('updates', space.slug)}#${updateAnchor(u.eid)}`,
    },
    dismiss: told && !u.needs && !u.dismissed
      ? { label: 'Dismiss', submits: id.dismiss }
      : undefined,
  }
}

// An action's own link on its card; an Operator's entity opens over the page.
let link = (a: Action | undefined, over = false) =>
  a?.href
    ? h(
      'a',
      (over ? entityLink(a.href) : {
        href: a.href,
        ...a.tab === false ? { target: '_self' } : {},
        ...a.href.startsWith('http') ? { rel: 'noreferrer' } : {},
      }) as Record<string, string>,
      a.label,
    )
    : null

// An action's own button on its card, filled where it is the one to press.
let press = (a: Action, go = false) =>
  h(Button, { key: a.label, mod: go && 'go', ...actionProps(a) }, a.label)

// The actions that answer an update: its choices or its offer's answers.
let answering = (actions: Actions) =>
  Object.entries(actions).flatMap(([name, a]) =>
    a && /^(answer|choice)-/.test(name) ? [a] : []
  )

// Where an update leads: the chat it came from (the person's own
// conversation where it names none), the app it is about, and the
// Operator's entity it tells of.
let leads = (actions: Actions) =>
  h(
    Fragment,
    null,
    ...[link(actions.chat), link(actions.app), link(actions.about, true)]
      .filter(Boolean).flatMap((a, i) => i ? [' · ', a] : [a]),
  )

/** Where an update's card is drawn: its space, the zone its spaces answer
 * under, and the page it is on where that is not the space's own Updates
 * (`back`), which a choice or a dismissal returns to. */
export type At = {
  space: Spot
  apex: string
  back?: string
  scope?: 'all' | 'history'
}

// Every form a card holds is one of its actions, which the page sends by
// script (@yaks/inbox `bindActions`) and the server takes as a plain post
// too. A reply carries a request id so sending it twice sends it once.
let form = (
  { space, back }: At,
  fields: [string, string][],
  id: string | undefined,
  ...inner: ReactNode[]
) =>
  h(
    Form,
    {
      id,
      className: 'Update_Form',
      method: 'post',
      action: talkPath('updates', space.slug),
      ...actionKinds.some((kind) => kind == fields[0]?.[0])
        ? {
          'data-inbox-action': fields[0][0],
          'data-inbox-space': space.eid,
        }
        : {},
    },
    [
      ...fields,
      ...back ? [['back', back] as [string, string]] : [],
      ['id', crypto.randomUUID()],
    ].map(([name, value]) => h(Form.Hidden, { key: name, name, value })),
    ...inner,
  )

// What an update says, in the Markdown the Operator writes it in.
let words = (text: string) =>
  h('div', { className: 'Update_Words' }, markdown(text))

// A title as it reads mid-sentence: "Read notes of your call".
let lower = (title: string) => title[0].toLowerCase() + title.slice(1)

// The doc an update points to, opened in place.
let opened = (u: Update) =>
  u.doc
    ? h(
      More,
      { mod: 'quiet', className: 'Update_Doc' },
      h(
        More.Summary,
        {},
        u.doc.title ? `Read ${lower(u.doc.title)}` : 'Read the update',
      ),
      h(More.Body, {}, words(u.doc.body)),
    )
    : null

// Where what a choice shows is read: a file kept in the space, through the
// question that shows it, or an app's draft, at the reader's own preview
// link (`shownAnswer`).
let shownAt = (space: Spot, u: Update, s: Shown) =>
  s.artifact
    ? `${talkPath('updates', space.slug)}?shown=${
      encodeURIComponent(u.eid)
    }&eid=${encodeURIComponent(s.eid)}${bySha(s.artifact)}`
    : draftAt(space, s.eid)

// What a choice shows, drawn by its components: a picture, a file to open,
// prose, or else an app, its draft in a frame.
let showing = (space: Spot, u: Update, s: Shown) => {
  let at = shownAt(space, u, s)
  if (s.artifact) {
    return s.artifact.media_type.startsWith('image/')
      ? h('img', { className: 'Update_Picture', src: at, alt: s.choice })
      : h('a', { href: at, target: '_blank', rel: 'noopener' }, 'Open file')
  }
  if (s.doc) {
    return h(
      'div',
      { className: 'Update_Prose' },
      s.doc.title ? h('b', null, s.doc.title) : null,
      s.doc.body ? markdown(s.doc.body) : null,
    )
  }
  return h(
    Preview,
    { className: 'Update_Draft' },
    h(
      Preview.Address,
      { href: at, target: '_blank', rel: 'noopener' },
      'Open the draft',
    ),
    h(Preview.Frame, {
      mod: 'flat',
      src: at,
      loading: 'lazy',
      title: `${s.choice}, the draft`,
    }),
  )
}

// Choices that show something: each a column with what it shows, its words
// and its button under them, side by side where there is room and one above
// the next on a phone.
let shownChoices = (
  at: At,
  u: Update,
  choices: Choice[],
  presses: Action[],
) =>
  form(
    at,
    [['choose', u.eid]],
    ids(at, u).answer,
    h(
      'ul',
      { className: 'Update_Choices Update_Choices-shown' },
      choices.map((c, i) =>
        h(
          'li',
          { className: 'Update_Choice', key: c.label },
          (u.shown ?? []).filter((s) => s.choice == c.label)
            .map((s) => showing(at.space, u, s)),
          h('p', null, h('b', null, c.label), `: ${c.description}`),
          press(presses[i], !i),
        )
      ),
    ),
  )

// What needs a person: the Operator's question, its choices, a button for
// each (the one it recommends first and filled), "Other" for an answer in
// their own words, and below them a way to ask
// about it, opened in place. Choices that show something are drawn with it.
let question = (at: At, u: Update, actions: Actions) => {
  let choices = ranked(u)
  let presses = answering(actions)
  return h(
    Fragment,
    null,
    words(u.words),
    h('p', { className: 'Update_Meta' }, leads(actions)),
    u.shown?.length
      ? shownChoices(at, u, choices, presses)
      : choices.length
      ? h(
        Fragment,
        null,
        h(
          'ul',
          { className: 'Update_Choices' },
          choices.map((c) =>
            h(
              'li',
              { key: c.label },
              h('b', null, c.label),
              `: ${c.description}`,
            )
          ),
        ),
        form(
          at,
          [['choose', u.eid]],
          ids(at, u).answer,
          h(Card.Actions, null, presses.map((a, i) => press(a, !i))),
        ),
      )
      : null,
    other(at, u),
    replying(at, u),
  )
}

// A box for a person's words and the button that sends them, on one row.
let composer = (
  field: { name: string; placeholder: string; [prop: string]: unknown },
  label = 'Send',
) =>
  h(
    Composer,
    null,
    h(Composer.Field, { lines: true, required: true, ...field }),
    h(Composer.Send, { type: 'submit' }, label),
  )

/** A free-form answer, in Updates and beside the conversation. */
export let answerBox = (): ReactNode =>
  composer(
    {
      name: 'choice',
      placeholder: 'Your own answer…',
      'aria-label': 'Your own answer',
    },
    'Answer',
  )

// The last choice, always there: "Other", opened in place, a box for the
// person's own words, which answer the question as theirs and reach the
// Operator as the answer. A question with no choices asks for their words
// alone, so its box is open.
let other = (at: At, u: Update) => {
  let box = form(at, [['choose', u.eid]], undefined, answerBox())
  return u.choices?.length
    ? h(
      More,
      { className: 'Update_Other', 'data-inbox-pending': '' },
      h(More.Summary, {}, 'Other'),
      h(More.Body, {}, box),
    )
    : box
}

// A way to send the Operator words about an update, opened in place.
let replying = (at: At, u: Update) =>
  h(
    More,
    { mod: 'quiet', className: 'Update_Reply' },
    h(More.Summary, {}, `Ask ${at.space.operator} about the update`),
    h(
      More.Body,
      {},
      form(
        at,
        [['reply', u.eid]],
        undefined,
        composer({
          name: 'say',
          'aria-label': `Your words to ${at.space.operator}`,
          placeholder: 'Write a follow-up…',
        }),
      ),
    ),
  )

// Set aside until a time, or brought back from it.
let snoozing = (at: At, u: Update) =>
  u.message || u.transfer || u.friend ? null : form(
    at,
    [[u.snoozed ? 'unsnooze' : 'snooze', u.eid]],
    undefined,
    h(Snooze, { snoozed: !!u.snoozed }),
  )

// The action beside the menu. The menu's Dismiss submits this same form.
let action = (at: At, u: Update, { dismiss }: Actions) => {
  if (dismiss) {
    return form(
      at,
      [['dismiss', u.eid]],
      dismiss.submits,
      h(Card.Action, actionProps(dismiss), dismiss.label),
    )
  }
  if (!u.message) return null
  return h(Card.Action, {
    type: 'button',
    'data-dock-friend': u.message.friend,
    'data-dock-name': u.message.name,
  }, 'Open chat')
}

// Something the directory holds for a person to answer (an app offered to
// them, a friend request): its subject, its words, and a button for each
// answer while it needs them, the first filled.
let offerBody = (
  at: At,
  u: Update,
  actions: Actions,
  field: [string, string],
  prompt?: string,
) =>
  h(
    Fragment,
    null,
    h(
      'p',
      { className: 'Update_Words' },
      u.words,
      prompt ? h('span', { 'data-inbox-pending': '' }, ` ${prompt}`) : null,
    ),
    u.needs
      ? form(
        at,
        [field],
        ids(at, u).answer,
        h(
          Card.Actions,
          null,
          answering(actions).map((a, i) => press(a, !i)),
        ),
      )
      : null,
  )

// A friend's unread messages as a small chat: who they are from, what they
// said, a way into the friend chat, and a box to answer them while they are
// still a friend.
let messages = (
  at: At,
  { friend, name, said, readOnly }: NonNullable<Update['message']>,
) =>
  h(
    Fragment,
    null,
    h(
      Transcript.Lines,
      null,
      said.map((m) => messageLine(m, m.to, name)),
    ),
    readOnly ? null : form(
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

// A notice and where it leads, with a way to ask about it.
let notice = (at: At, u: Update, actions: Actions) =>
  h(
    Fragment,
    null,
    u.quote ? h(MessageQuote, { sender: 'You', text: u.quote }) : null,
    words(u.words),
    opened(u),
    h(
      'p',
      { className: 'Update_Meta' },
      leads(actions),
      u.unread
        ? [' · ', h(State, { key: 'new', mod: 'positive' }, 'New')]
        : null,
    ),
    replying(at, u),
  )

// Review a proposal as text. Opening this card never loads the proposed app.
let proposal = (at: At, u: Update, change: NonNullable<Update['proposal']>) =>
  h(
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
      ? form(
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
          form(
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

/** One of the person's Updates as its card, `where` naming where it came
 * from on a page of several spaces'. A card's id for its actions is fresh
 * each time it is drawn, and kept when it is drawn again in place
 * (./updates-list-browser.ts); `data-key` is the update's. */
export let card = (
  at: At,
  u: Update,
  apps: Apps,
  where: ReactNode = null,
) => {
  let actions = updateActions(at, u, apps)
  let { card, menu } = ids(at, u)
  let offer = offered(u)
  let asking = !offer && !u.message && u.needs
  let fresh = !offer && !u.message && !u.needs && u.unread
  return h(
    Card,
    {
      id: card,
      key: u.eid,
      className: asking
        ? 'Update Update-needs'
        : fresh
        ? 'Update Update-new'
        : 'Update',
      'data-key': u.eid,
      'data-inbox-card': crypto.randomUUID(),
      'data-inbox-waits': u.needs ? at.space.slug : undefined,
      ...menuOf(menu),
      title: asking && !u.proposal
        ? h(State, {
          className: 'Update_Needs',
          mod: 'negative',
          'data-inbox-pending': '',
        }, 'Needs you')
        : u.subject,
      subtitle: h(
        Fragment,
        null,
        where,
        h(Time, { at: u.at }),
        u.snoozed
          ? h(
            Fragment,
            null,
            h(State, null, 'Snoozed until'),
            h(Time, { at: u.snoozed }),
          )
          : u.resurfaced
          ? h(State, null, 'Back from snooze')
          : null,
      ),
      actions: h(
        Fragment,
        null,
        action(at, u, actions),
        h(MoreMenu, {
          as: Card.Action,
          id: menu,
          entity: {
            eid: u.eid,
            title: u.subject || u.words || 'This update',
            space: at.space.slug,
          },
          operator: at.space.operator,
          actions,
          label: u.subject || 'This update',
          triggerLabel: 'More for this update',
        }),
      ),
    },
    u.proposal ? proposal(at, u, u.proposal) : offer
      ? offerBody(
        at,
        u,
        actions,
        offer[0],
        u.friend?.suggested
          ? 'Add them as a friend? They see a request only if you do.'
          : undefined,
      )
      : u.message
      ? messages(at, u.message)
      : u.needs
      ? question(at, u, actions)
      : notice(at, u, actions),
    snoozing(at, u),
    h('output', {
      className: 'Update_Status',
      'data-inbox-status': '',
      tabIndex: -1,
      hidden: true,
    }),
  )
}

/** A kept file's address said by its bytes (`?sha=`, `shownAt`): asked for
 * by it, the browser keeps it for good, since those bytes never change. */
export let bySha = (file: { address: string }) =>
  `&sha=${encodeURIComponent(file.address)}`
/** Where a draft of one of the space's apps is read in a page's frame: the
 * reader's own preview link of it (`shownAnswer`). */
export let draftAt = (space: Pick<Spot, 'slug'>, draft: string) =>
  `${talkPath('updates', space.slug)}?draft=${encodeURIComponent(draft)}`

/** What a list of Updates cards says about itself beside the rows: whose
 * they are, the spaces they come from, and the zone apps answer under. With
 * `back`, it is the page of every space's Updates together, where each card
 * names the space it came from and comes back to `back`. */
export type UpdatesView = {
  person: string
  spaces: Spot[]
  apex: string
  back?: string
  here?: string
  filter?: UpdateFilter
}

/** The address of a list, keeping the space its frame is open in. */
export let updatesAt = (
  base: string,
  { q, archived, snoozed }: UpdateFilter = {},
) => {
  let add = q
    ? `${new URLSearchParams({ q })}`
    : archived
    ? 'dismissed'
    : snoozed
    ? 'snoozed'
    : ''
  return add ? `${base}${base.includes('?') ? '&' : '?'}${add}` : base
}

/** A matching card may be archived or older than the live inbox. Open the
 * same search that found it, at the card in that view. */
export let updateResultAt = (q: string, u: Placed): string => {
  let { space } = u
  let base = updatesAt(talkPath('updates', space.slug), { q })
  return `${base}#${ids({ space, scope: 'history' }, u).card}`
}

/** Inbox and archive navigation and one search across both. Each view is
 * kept ready (`READY`): every space's reads every Operator, too slow for a
 * press to wait on. */
export let updatesControls = (
  base: string,
  { q, archived, snoozed }: UpdateFilter = {},
) => {
  let [action, params] = base.split('?')
  let tab = (href: string, label: string, on: boolean) =>
    h(Tabs.Tab, {
      as: 'a',
      href,
      mod: on && 'on',
      'aria-current': on ? 'page' : undefined,
      [READY]: on ? undefined : '',
    }, label)
  return {
    tabs: h(
      Tabs,
      { as: 'nav', mod: 'page', 'aria-label': 'Updates views' },
      tab(base, 'Inbox', !q && !archived && !snoozed),
      tab(updatesAt(base, { snoozed: true }), 'Snoozed', !!snoozed),
      tab(updatesAt(base, { archived: true }), 'Archived', !!archived),
    ),
    search: h(
      Search,
      {
        label: 'Search updates',
        defaultValue: q,
        action,
        'data-search-get': '',
      },
      [...new URLSearchParams(params)].map(([name, value]) =>
        h(Form.Hidden, { key: name, name, value })
      ),
    ),
  }
}

/** An update, and the space it came from. */
export type Placed = Update & { space: Spot }

/** The part of `space` a view carries. */
export let spotOf = (
  { eid, slug, title, operator }: Spot,
): Spot => ({ eid, slug, title, operator })

/** The updates `rows` hold for each of `spaces`, together in the order the
 * page lists them. */
export let placedIn = (rows: Bundle[], spaces: Spot[]): Placed[] =>
  spaces.flatMap((space) =>
    spaceUpdates(rows, space.eid).map((u) => ({
      ...u,
      space,
    }))
  ).sort(newsOrder)

// Which space and Operator an update came from, leading to that space's own
// Updates.
let whereFrom = (space: Spot) =>
  h(
    'a',
    { className: 'Update_Where', href: talkPath('updates', space.slug) },
    `${space.title || space.slug} · ${space.operator}`,
  )

/** The cards of the person's `updates`, the first `SHOWN` of them, each
 * with the apps of its space (`apps`), or that there are none yet. */
export let cardsView = (
  view: UpdatesView,
  updates: Placed[],
  apps: (space: Spot) => Apps,
): ReactNode =>
  updates.length
    ? [
      ...updates.slice(0, SHOWN).map((u) =>
        card(
          {
            space: u.space,
            apex: view.apex,
            back: view.here ?? view.back,
            scope: view.filter ? 'history' : view.back ? 'all' : undefined,
          },
          u.dismissed ? { ...u, unread: false } : u,
          apps(u.space),
          h(
            Fragment,
            null,
            view.back ? whereFrom(u.space) : null,
            view.filter?.q && u.dismissed ? h(State, null, 'Archived') : null,
          ),
        )
      ),
      updates.length > SHOWN
        ? h(
          'p',
          { key: 'more', className: 'Note' },
          view.filter?.q
            ? `The top ${SHOWN} matches. A narrower search finds the rest.`
            : `The newest ${SHOWN}. Search finds the rest.`,
        )
        : null,
    ]
    : view.filter
    ? h(
      Empty.Title,
      null,
      view.filter.q
        ? 'No matching updates'
        : view.filter.snoozed
        ? 'Nothing snoozed'
        : 'Nothing archived',
    )
    : h(
      'div',
      { className: 'Talk_Hello' },
      h(Empty.Title, { mod: 'welcome' }, 'Nothing yet'),
      h(
        'p',
        null,
        view.back
          ? 'Updates cover finished work, app fixes, and new members across your spaces.'
          : `When ${
            view.spaces[0]?.operator
          } finishes work or fixes an app, Updates records the result. Updates also shows new members.`,
      ),
    )
