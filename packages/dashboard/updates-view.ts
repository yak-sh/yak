/**
 * A person's Updates as cards: a notice, a question that needs them with its
 * choices, a task that waits on them, and whatever cards a host adds, each
 * with what acts on it. A card's kind is chosen through @yaks/render's
 * registry (`UpdateKind`): this package's (./views.ts) and a host's own. The
 * host says where a card's conversation, entity and Updates page are
 * (`Paths`).
 *
 * A card's forms are taken by @yaks/inbox's actions through the page graph.
 * What answers an update, puts it away or leads on from it is on its card
 * (`updateActions`); the rest is in its menu (`menuActions`: a right-click, a
 * long press, its ⋯, @yaks/ux/context-menu). Neither repeats the other.
 *
 * @module
 */
import { type Snooze, SNOOZES } from '@yaks/wake/snooze'
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Button } from '@yaks/ui/Button'
import { Composer } from '@yaks/ui/Composer'
import { Card } from '@yaks/ui/Card'
import { Empty } from '@yaks/ui/Empty'
import { Search } from '@yaks/ui/Search'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Modal } from '@yaks/ui/Modal'
import { More } from '@yaks/ui/More'
import { Preview } from '@yaks/ui/Preview'
import { State } from '@yaks/ui/State'
import { Tabs } from '@yaks/ui/Tabs'
import { READY } from '@yaks/ui/navigate'
import { Time } from '@yaks/ui/Time'
import { MessageQuote } from '@yaks/ui/Transcript'
import { markdown } from '@yaks/ui/prose'
import { actionKinds } from '@yaks/inbox/actions'
import type { Choice } from '@yaks/task'
import { entityLink } from '@yaks/ux/entity-popup'
import {
  type Action,
  actionProps,
  type Actions,
  menuOf,
  MoreMenu,
} from '@yaks/ux/context-menu'
import type { Bundle } from '@yaks/graph'
import { parse } from '@yaks/query/core'
import { type Registration, type Registry, resolve } from '@yaks/render'
import { loadVocab, type Vocab } from '@yaks/vocab/runtime'
import {
  newsOrder,
  SHOWN,
  type Shown,
  type Update,
  updateAnchor,
  type UpdateFilter,
  updatesIn,
} from './update-rows.ts'

/** The space a card is drawn in: what links into it, and its Operator's
 * name. */
export type Spot = {
  eid: string
  slug: string
  title?: string
  /** Who a person can ask about an update; a space with none offers no way
   * to. */
  operator?: string
}

/** The apps an update can be about, by eid, where they open. */
export type Apps = { eid: string; slug: string; title: string }[]

/** Where a host's cards lead. */
export type Paths = {
  /** A space's Updates page, where its cards' forms are posted. */
  updates: (space: string) => string
  /** A space's conversation, at `open` where one is named. */
  chat?: (space: string, open?: string) => string
  /** The page of one of a space's entities, opened over the page shown, for
   * a host whose page says more of it than the card does. */
  entity?: (space: string, eid: string) => string
}

/** What a host draws cards with: where they lead, and its kinds of card,
 * this package's (./views.ts) among them. */
export type Cards = { paths: Paths; kinds: Registry<UpdateKind> }

/** One kind of card, a @yaks/render registration of the view `Update`: what
 * its card says and what can be done with it. */
export type UpdateKind = Registration & {
  /** The part of an update this kind is matched by (`cardKind`). */
  word?: string
  /** What its card offers. */
  actions?: (at: At, u: Update, apps: Apps) => Actions
  /** What its card says. */
  body: (at: At, u: Update, actions: Actions) => ReactNode
  /** The action beside its menu, where it has no Dismiss. */
  corner?: (at: At, u: Update) => ReactNode
  /** Its card is titled by its subject even while it needs the person. */
  titled?: boolean
  /** Its card is never marked as needing the person, or as new. */
  unmarked?: boolean
  /** It can't be set aside until later. */
  lasts?: boolean
}

/** A kind of card, for the updates that have `word` (`needs`, `task`, or a
 * host's own part), or for any where there is none. */
export let cardKind = (
  word: string | undefined,
  kind: Omit<UpdateKind, 'view' | 'match' | 'word'>,
): UpdateKind => ({
  view: 'Update',
  match: word ? parse(`.${word}`) : true,
  word,
  ...kind,
})

// The words a registry's kinds match by, as the vocabulary they are read in.
let read = new WeakMap<Registry<UpdateKind>, [string[], Vocab]>()
let vocabOf = (kinds: Registry<UpdateKind>) => {
  let found = read.get(kinds)
  if (!found) {
    let words = kinds.renderers.flatMap((k) => k.word ? [k.word] : [])
    read.set(
      kinds,
      found = [
        words,
        loadVocab([{
          $defs: Object.fromEntries(
            words.map((w) => [w, { component: true, properties: {} }]),
          ),
        }]),
      ],
    )
  }
  return found
}

// The kind of card an update is drawn as.
let kindOf = ({ kinds }: Pick<Cards, 'kinds'>, u: Update): UpdateKind => {
  let [words, vocab] = vocabOf(kinds)
  let has = words.filter((w) => u[w as keyof Update])
  let bundle = {
    entity: { eid: u.eid },
    ...Object.fromEntries(has.map((w) => [w, {}])),
  }
  return resolve(kinds, bundle, 'Update', vocab)!
}

/** Where an update opens its chat: the conversation it came from, at the
 * entry it was written from, drawn from just before that entry so an old
 * one is on the page, and named in the address the page scrolls to and marks
 * (`row-<entry>`). */
export let chatAt = (
  paths: Required<Pick<Paths, 'chat'>>,
  space: Pick<Spot, 'slug'>,
  u: Pick<Update, 'from'>,
): string => {
  let at = paths.chat(space.slug, u.from?.chat)
  let { entry, seq } = u.from ?? {}
  return entry ? `${at}${seq ? `?from=${seq - 1}` : ''}#row-${entry}` : at
}

// The inbox, All updates and a search or archive can share one document.
// Browser commands (popover targets and submit buttons) resolve ids across
// that document, including hidden views. Only the inbox owns the public link.
export let updateIds = (
  { space, scope }: Pick<At, 'space' | 'scope'>,
  u: Pick<Update, 'eid'>,
): {
  card: string
  menu: string
  answer: string
  dismiss: string
  snooze: string
} => {
  let anchor = updateAnchor(u.eid)
  let card = scope ? `${scope}-${space.slug}-${anchor}` : anchor
  return {
    card,
    menu: `menu-${card}`,
    answer: `answer-${card}`,
    dismiss: `dismiss-${card}`,
    snooze: `snooze-${card}`,
  }
}

// A question's choices, the one it recommends first.
let ranked = (u: Update) =>
  [...u.choices ?? []].sort((a, b) =>
    +(b.label == u.recommended) - +(a.label == u.recommended)
  )

/** A button that answers the update at `at`: `value` sent as `field` of the
 * form its card holds. */
export let answer = (
  at: At,
  u: Update,
  field: string,
  value: string,
  label: string,
): Action => ({
  label,
  submits: updateIds(at, u).answer,
  sends: [field, value],
})

/** Where a card that tells of the person's own things leads: the chat it
 * came from, the app it is about and the entity it tells of (`about`). */
export let leading = (
  at: At,
  u: Update,
  apps: Apps,
  about: { eid: string; kind: string } | undefined,
): Actions => {
  let { space, apex, paths } = at
  let app = apps.find((a) => a.eid == u.about)
  return {
    chat: paths.chat
      ? {
        label: 'See the chat',
        href: chatAt({ chat: paths.chat }, space, u),
      }
      : undefined,
    app: app
      ? {
        label: `Open ${app.title || app.slug}`,
        href: `https://${space.slug}.${apex}/${app.slug}/`,
        tab: false,
      }
      : undefined,
    about: about && paths.entity
      ? {
        label: `View ${about.kind}`,
        href: paths.entity(space.slug, about.eid),
      }
      : undefined,
  }
}

/** A notice's actions: where it leads, and putting it away. */
export let noticeActions = (at: At, u: Update, apps: Apps): Actions => ({
  ...leading(
    at,
    u,
    apps,
    u.about && u.aboutKind ? { eid: u.about, kind: u.aboutKind } : undefined,
  ),
  dismiss: u.dismissed
    ? undefined
    : { label: 'Dismiss', submits: updateIds(at, u).dismiss },
})

/** A question's actions: each of its choices, and where it leads. */
export let questionActions = (at: At, u: Update, apps: Apps): Actions => ({
  ...Object.fromEntries(
    ranked(u).map((c) => [
      `choice-${c.label}`,
      answer(at, u, 'choice', c.label, c.label),
    ]),
  ),
  ...leading(at, u, apps, { eid: u.eid, kind: 'decision' }),
})

/** What the card of the update `u` drawn at `at` offers, as its kind says:
 * its buttons and links are drawn from these. */
export let updateActions = (at: At, u: Update, apps: Apps): Actions => {
  let { dismiss, ...own } = kindOf(at, u).actions?.(at, u, apps) ?? {}
  let id = updateIds(at, u)
  if (at.aside == 'archive' && !u.dismissed) {
    dismiss ??= { label: 'Archive', submits: id.dismiss }
  }
  if (at.aside === false) dismiss = undefined
  return { ...own, dismiss }
}

// Whether the update can't be set aside until later.
let lasts = (at: At, u: Update) => kindOf(at, u).lasts || at.aside === false

/** What the menu of the update `u` offers: what few people do with one, and
 * nothing its card does. */
export let menuActions = (at: At, u: Update): Actions => {
  let id = updateIds(at, u)
  return {
    snooze: lasts(at, u)
      ? undefined
      : u.snoozed
      ? { label: 'Unsnooze', submits: id.snooze }
      : { label: 'Snooze', opens: id.snooze },
    copy: {
      label: 'Copy link',
      // A search result or archived item may have left the live inbox.
      link: at.scope == 'history' && at.back
        ? `${at.back}#${id.card}`
        : `${at.paths.updates(at.space.slug)}#${updateAnchor(u.eid)}`,
    },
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

/** An action's own button on its card, filled where it is the one to
 * press. */
export let pressed = (a: Action, go = false): ReactNode =>
  h(Button, { key: a.label, mod: go && 'go', ...actionProps(a) }, a.label)

/** The actions that answer an update: its choices, or a host's answers
 * (named `answer-…`). */
export let answering = (actions: Actions): Action[] =>
  Object.entries(actions).flatMap(([name, a]) =>
    a && /^(answer|choice)-/.test(name) ? [a] : []
  )

// Where an update leads: the chat it came from (the person's own
// conversation where it names none), the app it is about, and the
// Operator's entity it tells of.
let leads = (actions: Actions, ...more: ReactNode[]) => {
  let all = [
    link(actions.chat),
    link(actions.app),
    link(actions.about, true),
    ...more,
  ].filter(Boolean)
  return all.length
    ? h(
      'p',
      { className: 'Update_Meta' },
      ...all.flatMap((a, i) => i ? [' · ', a] : [a]),
    )
    : null
}

/** Where an update's card is drawn: what its host draws cards with, its
 * space, the zone its spaces answer under, and the page it is on where that
 * is not the space's own Updates (`back`), which a choice or a dismissal
 * returns to. */
export type At = Cards & {
  space: Spot
  apex: string
  back?: string
  scope?: 'all' | 'history' | 'part'
  /** Mints the ids a card's actions are sent under, fresh by default. A page
   * whose drawing is kept and compared gives its own. */
  mint?: () => string
  /** The moment and zone a card's times are said in, the reader's own by
   * default. A page whose drawing is kept and compared gives its own. */
  times?: { now: number; timeZone: string }
  /** Whether a card can be put away. A host with nothing to take it says
   * `false`: no card offers to snooze or dismiss. `'archive'` offers it on
   * every card. By default a card offers what its kind does. */
  aside?: false | 'archive'
}

let minted = () => crypto.randomUUID()

// Every form a card holds is one of its actions, which the page sends by
// script (@yaks/inbox `bindActions`) and the server takes as a plain post
// too. A reply carries a request id so sending it twice sends it once.
export let updateForm = (
  { space, back, paths, mint = minted }: At,
  fields: [string, string][],
  id: string | undefined,
  ...inner: ReactNode[]
): ReactNode =>
  h(
    Form,
    {
      id,
      className: 'Update_Form',
      method: 'post',
      action: paths.updates(space.slug),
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
      ['id', mint()],
    ].map(([name, value]) => h(Form.Hidden, { key: name, name, value })),
    ...inner,
  )

/** What an update says, drawn from its Markdown. */
let words = (text: string) =>
  h('div', { className: 'Update_Words' }, markdown(text))

// What a choice does, after its label: a sentence on the label's line, or
// paragraphs of their own, as an approval's terms are. Nothing where the
// choice says no more than its label.
let described = (text?: string): ReactNode =>
  text ? [': ', text.includes('\n\n') ? words(text) : text] : null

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
let shownAt = ({ space, paths }: At, u: Update, s: Shown) =>
  s.artifact
    ? `${paths.updates(space.slug)}?shown=${encodeURIComponent(u.eid)}&eid=${
      encodeURIComponent(s.eid)
    }${bySha(s.artifact)}`
    : draftAt(paths, space, s.eid)

// What a choice shows, drawn by its components: a picture, a file to open,
// prose, or else an app, its draft in a frame.
let showing = (card: At, u: Update, s: Shown) => {
  let at = shownAt(card, u, s)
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
      className: 'Update_Frame',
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
  updateForm(
    at,
    [['choose', u.eid]],
    updateIds(at, u).answer,
    h(
      'ul',
      { className: 'Update_Choices Update_Choices-shown' },
      choices.map((c, i) =>
        h(
          'li',
          { className: 'Update_Choice', key: c.label },
          (u.shown ?? []).filter((s) => s.choice == c.label)
            .map((s) => showing(at, u, s)),
          h('div', null, h('b', null, c.label), described(c.description)),
          pressed(presses[i], !i),
        )
      ),
    ),
  )

// When it is due, and what waits on it.
let stakes = (at: At, { deadline, blocks = [] }: Update): ReactNode =>
  h(
    Fragment,
    null,
    deadline
      ? h(
        'p',
        { className: 'Update_Meta' },
        'Due ',
        h(Time, { ...at.times, at: deadline }),
      )
      : null,
    blocks.length
      ? h(
        'p',
        { className: 'Update_Meta' },
        `Blocks ${blocks.length > 1 ? `${blocks.length}: ` : ''}${
          blocks.join(' · ')
        }`,
      )
      : null,
  )

// What needs a person: the Operator's question, its choices, a button for
// each (the one it recommends first and filled), and one box for an answer in
// their own words or a question about it. Choices that show something are drawn with it.
export let question = (at: At, u: Update, actions: Actions): ReactNode => {
  let choices = ranked(u)
  let presses = answering(actions)
  return h(
    Fragment,
    null,
    words(u.words),
    stakes(at, u),
    leads(actions),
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
              described(c.description),
            )
          ),
        ),
        updateForm(
          at,
          [['choose', u.eid]],
          updateIds(at, u).answer,
          h(Card.Actions, null, presses.map((a, i) => pressed(a, !i))),
        ),
      )
      : null,
    box(at, u),
  )
}

/** A box for a person's words and the button that sends them, on one row. */
export let composer = (
  field: { name: string; placeholder: string; [prop: string]: unknown },
  label = 'Send',
): ReactNode =>
  h(
    Composer,
    null,
    h(Composer.Field, { lines: true, required: true, ...field }),
    h(Composer.Send, { type: 'submit' }, label),
  )

/** A box whose words are the answer. */
export let answerBox = (): ReactNode =>
  composer(
    {
      name: 'choice',
      placeholder: 'Your own answer…',
      'aria-label': 'Your own answer',
    },
    'Answer',
  )

// The card's one box. Where the space has an Operator, the words go to it,
// and it tells an answer from a question: an answer it records as the
// person's (@yaks/operator `decision_relay`), a question it answers in the
// chat. With no Operator, a question's box takes the answer itself.
let box = (at: At, u: Update): ReactNode => {
  let { operator } = at.space
  if (!operator) {
    return u.needs && !u.task
      ? updateForm(at, [['choose', u.eid]], undefined, answerBox())
      : null
  }
  let placeholder = u.needs ? `Answer, or ask ${operator}…` : `Ask ${operator}…`
  return updateForm(
    at,
    [['reply', u.eid]],
    undefined,
    composer({ name: 'say', 'aria-label': placeholder, placeholder }),
  )
}

// What the menu's Snooze opens: the times offered, and a day to pick, each
// its own form, so Enter on the day sends the day. What is snoozed already
// has the form its Unsnooze submits instead.
let snoozing = (at: At, u: Update) => {
  let id = updateIds(at, u).snooze
  if (u.snoozed) {
    return h(
      'div',
      { hidden: true },
      updateForm(at, [['unsnooze', u.eid]], id),
    )
  }
  let shut = { popovertarget: id, popovertargetaction: 'hide' }
  let form = (...inner: ReactNode[]) =>
    updateForm(at, [['snooze', u.eid]], undefined, ...inner)
  let until = (choice: Snooze, label: string) =>
    h(
      Button,
      { key: choice, type: 'submit', name: 'until', value: choice },
      label,
    )
  return h(
    Modal,
    {
      as: 'div',
      id,
      popover: 'auto',
      role: 'dialog',
      'aria-labelledby': `${id}-title`,
    },
    h(Modal.Backdrop, {
      as: 'button',
      type: 'button',
      ...shut,
      'aria-label': 'Close',
      tabIndex: -1,
    }),
    h(
      Modal.Body,
      null,
      h(Modal.Head, {
        title: 'Snooze until',
        titleId: `${id}-title`,
        close: shut,
      }),
      form(
        h(
          Form.Actions,
          null,
          (['later', 'tomorrow', 'week'] as const).map((choice) =>
            until(choice, SNOOZES[choice])
          ),
        ),
      ),
      form(
        h(
          Form.Field,
          null,
          h(Form.Label, { htmlFor: `${id}-date` }, 'Another day'),
          h(
            Form.Line,
            null,
            h(Field, {
              id: `${id}-date`,
              type: 'date',
              name: 'date',
              required: true,
            }),
            until('date', 'Snooze'),
          ),
        ),
      ),
    ),
  )
}

let dismissing = (at: At, u: Update, dismiss: Action) =>
  updateForm(
    at,
    [['dismiss', u.eid]],
    dismiss.submits,
    h(Card.Action, actionProps(dismiss), dismiss.label),
  )

/** A notice and where it leads, with a way to ask about it. */
export let notice = (at: At, u: Update, actions: Actions): ReactNode =>
  h(
    Fragment,
    null,
    u.quote ? h(MessageQuote, { sender: 'You', text: u.quote }) : null,
    words(u.words),
    opened(u),
    leads(
      actions,
      u.unread && h(State, { key: 'new', mod: 'positive' }, 'New'),
    ),
    box(at, u),
  )

/** A task that waits on the person: its words, what is at stake, and where
 * it leads. */
export let taskBody = (at: At, u: Update, actions: Actions): ReactNode =>
  h(
    Fragment,
    null,
    words(u.words),
    stakes(at, u),
    leads(actions),
    box(at, u),
  )

/** A card as a kit names it: `card` over props. */
export let UpdateCard = (
  { at, update, apps = [] }: { at: At; update: Update; apps?: Apps },
): ReactElement => card(at, update, apps)

/** One of the person's Updates as its card, `where` naming where it came
 * from on a page of several spaces'. A card's id for its actions is fresh
 * each time it is drawn, and kept when it is drawn again in place
 * (./updates-list-browser.ts); `data-key` is the update's. */
export let card = (
  at: At,
  u: Update,
  apps: Apps,
  where: ReactNode = null,
): ReactElement => {
  let kind = kindOf(at, u)
  let actions = updateActions(at, u, apps)
  let { card, menu } = updateIds(at, u)
  let asking = !kind.unmarked && u.needs
  let fresh = !kind.unmarked && !u.needs && u.unread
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
      'data-inbox-card': (at.mint ?? minted)(),
      'data-inbox-waits': u.needs ? at.space.slug : undefined,
      ...menuOf(menu),
      title: asking && !kind.titled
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
        h(Time, { ...at.times, at: u.at }),
        u.snoozed
          ? h(
            Fragment,
            null,
            h(State, null, 'Snoozed until'),
            h(Time, { ...at.times, at: u.snoozed }),
          )
          : u.resurfaced
          ? h(State, null, 'Back from snooze')
          : null,
      ),
      actions: h(
        Fragment,
        null,
        actions.dismiss
          ? dismissing(at, u, actions.dismiss)
          : kind.corner?.(at, u),
        h(MoreMenu, {
          as: Card.Action,
          id: menu,
          // Its box asks the Operator, so its menu doesn't.
          entity: null,
          actions: menuActions(at, u),
          label: u.subject || 'This update',
          triggerLabel: 'More for this update',
        }),
      ),
    },
    kind.body(at, u, actions),
    lasts(at, u) ? null : snoozing(at, u),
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
export let bySha = (file: { address: string }): string =>
  `&sha=${encodeURIComponent(file.address)}`
/** Where a draft of one of the space's apps is read in a page's frame: the
 * reader's own preview link of it (`shownAnswer`). */
export let draftAt = (
  paths: Pick<Paths, 'updates'>,
  space: Pick<Spot, 'slug'>,
  draft: string,
): string => `${paths.updates(space.slug)}?draft=${encodeURIComponent(draft)}`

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
  aside?: At['aside']
  /** What a list cut at `SHOWN` says under its cards, for a host that
   * orders them another way. */
  more?: string
}

/** The address of a list, keeping the space its frame is open in. */
export let updatesAt = (
  base: string,
  { q, archived, snoozed }: UpdateFilter = {},
): string => {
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
export let updateResultAt = (
  paths: Pick<Paths, 'updates'>,
  q: string,
  u: Placed,
): string => {
  let { space } = u
  let base = updatesAt(paths.updates(space.slug), { q })
  return `${base}#${updateIds({ space, scope: 'history' }, u).card}`
}

/** Inbox and archive navigation and one search across both. Each view is
 * kept ready (`READY`): every space's reads every Operator, too slow for a
 * press to wait on. */
export let updatesControls = (
  base: string,
  { q, archived, snoozed }: UpdateFilter = {},
): { tabs: ReactNode; search: ReactNode } => {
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
export type Placed<U extends Update = Update> = U & { space: Spot }

/** The part of `space` a view carries. */
export let spotOf = (
  { eid, slug, title, operator }: Spot,
): Spot => ({ eid, slug, title, operator })

/** The updates `rows` hold for each of `spaces`, together in the order the
 * page lists them. `also` names a host's other words holding updates
 * (`updatesIn`). */
export let placedIn = <U extends Update = Update>(
  rows: Bundle[],
  spaces: Spot[],
  ...also: string[]
): Placed<U>[] =>
  spaces.flatMap((space) =>
    updatesIn<U>(rows, space.eid, ...also).map((u) => ({ ...u, space }))
  ).sort(newsOrder)

// Which space and Operator an update came from, leading to that space's own
// Updates.
let whereFrom = (paths: Paths, space: Spot) =>
  h(
    'a',
    { className: 'Update_Where', href: paths.updates(space.slug) },
    `${space.title || space.slug} · ${space.operator}`,
  )

/** The card of one of the person's updates, as the list `view` draws it. */
export let placedCard = (
  cards: Cards & Pick<At, 'mint'>,
  view: UpdatesView,
  u: Placed,
  apps: Apps,
): ReactElement =>
  card(
    {
      ...cards,
      space: u.space,
      apex: view.apex,
      back: view.here ?? view.back,
      aside: view.aside,
      scope: view.filter ? 'history' : view.back ? 'all' : undefined,
    },
    u.dismissed ? { ...u, unread: false } : u,
    apps,
    h(
      Fragment,
      null,
      view.back ? whereFrom(cards.paths, u.space) : null,
      view.filter?.q && u.dismissed ? h(State, null, 'Archived') : null,
    ),
  )

/** The cards of the person's `updates`, the first `SHOWN` of them, each
 * with the apps of its space (`apps`), or that there are none yet. */
export let cardsView = (
  cards: Cards,
  view: UpdatesView,
  updates: Placed[],
  apps: (space: Spot) => Apps,
): ReactNode =>
  updates.length
    ? [
      ...updates.slice(0, SHOWN).map((u) =>
        placedCard(cards, view, u, apps(u.space))
      ),
      updates.length > SHOWN
        ? h(
          'p',
          { key: 'more', className: 'Note' },
          view.more ?? (view.filter?.q
            ? `The top ${SHOWN} matches. A narrower search finds the rest.`
            : `The newest ${SHOWN}. Search finds the rest.`),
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
