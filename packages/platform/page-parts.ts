/**
 * The parts yaks.app's signed-in pages are made of, said once (the style
 * guide's One design language): a field under its label, a
 * form's button, an empty list, and a settings form that joins the page's
 * Save bar. The server draws pages with them, and the browser draws the views
 * that moved onto the page graph (D-475) with the same.
 *
 * @module
 */
import { createElement as h, type ReactNode as Kids } from 'react'
import { At } from '@yaks/ui/At'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Copy } from '@yaks/ui/Copy'
import { Empty } from '@yaks/ui/Empty'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Modal } from '@yaks/ui/Modal'
import { Notice } from '@yaks/ui/Notice'
import { Rows } from '@yaks/ui/Rows'
import { State } from '@yaks/ui/State'
import type { El } from '@yaks/ui/parts'

/** One addressable part of a page, for its markup and site search. */
export type PageSection = {
  id: string
  title: string
  keywords: string
  query: string
}
export let section = (
  id: string,
  title: string,
  keywords = '',
  query = '',
): PageSection => ({ id, title, keywords, query })

/** The Connections page's section of services to add. */
export let availableSection: PageSection = section(
  'find',
  'Available connections',
  'integrations API keys MCP servers',
)

/** The Profile page's sections, which site search lists. */
export let profileSections: Record<
  'name' | 'skin' | 'passkeys' | 'browsers',
  PageSection
> = {
  name: section('your-name', 'Your name', 'display name email'),
  skin: section('your-skin', 'Skin', 'appearance theme dark mode'),
  passkeys: section('passkeys', 'Passkeys', 'security sign in fingerprint'),
  browsers: section(
    'signed-in-browsers',
    'Signed-in browsers',
    'sessions devices sign out',
  ),
}
export let openFirst: PageSection = section(
  'your-first',
  'Open first',
  'default starting space',
)

/** The Billing and Selling pages' sections, which site search lists. */
export let billingSections: {
  plan: PageSection
  month: PageSection
} = {
  plan: section(
    'plan',
    'Plan',
    'subscription upgrade invoice receipts overage storage',
  ),
  month: section(
    'this-month',
    'This month',
    'usage budget limits models voice',
  ),
}
export let sellingSections: {
  donations: PageSection
  products: PageSection
} = {
  donations: section('donation-funds', 'Donation funds', 'giving'),
  products: section(
    'what-you-can-sell',
    'What you can sell',
    'products subscriptions payments',
  ),
}

export let heading = ({ id, title }: PageSection) => ({ titleId: id, title })

/** A sentence out of a lowercase line: what a failed seal wrote beside it.
 * An email address that opens it stays as it was typed.
 *
 * ```ts
 * import { sentence } from '@yaks/platform/page-parts'
 * import { equal } from '@yaks/testing'
 *
 * equal(sentence('no app x in y'), 'No app x in y.')
 * equal(sentence('ana@x.test is you'), 'ana@x.test is you.')
 * ```
 */
export let sentence = (text: string): string =>
  (/^\S+@/.test(text) ? text : text.charAt(0).toUpperCase() + text.slice(1)) +
  (/[.!?]$/.test(text) ? '' : '.')

/** A form's hidden field, only when there is something to carry. */
export let held = (name: string, value?: string | null): El | null =>
  value ? h(Form.Hidden, { name, value }) : null

/** A card holding one list. */
export let listCard = (rows: Kids): El =>
  h(Card, null, h(Rows, { as: 'ul' }, rows))

/** A row whose whole surface opens its link. */
export let linkedRow = (
  href: string,
  name: Kids,
  meta: Kids,
  status?: Kids,
): El =>
  h(
    Rows.Item,
    { as: 'li', key: href },
    h(
      Rows.Main,
      null,
      h(Rows.Name, null, h(Rows.Open, { href }, name)),
      h(Rows.Meta, null, meta),
    ),
    status == null ? null : h(Rows.Status, null, status),
  )

/** A row with details to read in full, including prices and instructions. */
export let detailRow = (
  name: string,
  detail: Kids,
  status?: Kids,
  key = name,
): El =>
  h(
    Rows.Item,
    { as: 'li', key },
    h(Rows.Main, null, h(Rows.Name, { mod: 'wrap' }, name)),
    status == null ? null : h(Rows.Status, null, status),
    h(Rows.Detail, { mod: 'plain' }, detail),
  )

/** A field: its label, its control, and what explains it under both. */
export let labeled = (
  id: string,
  label: Kids,
  control: Kids,
  hint: Kids = '',
): El =>
  h(
    Form.Field,
    null,
    h(Form.Label, { htmlFor: id }, label),
    control,
    hint ? h(Form.Hint, null, hint) : null,
  )

/** How something stands, as a word in a pill: good, bad, or neither. */
export let status = (
  word: Kids,
  tone?: 'positive' | 'negative',
): El => h(State, { mod: tone }, word)

/** One thing to say, and a button that puts it on the clipboard. The words
 * are selectable on their own (`.Copy_Text` is `user-select: all`), so a
 * browser that ran no script still takes them in one gesture: the button is
 * all the page's script adds (yaks.app's pages.ts `copying`,
 * ./space-apps-browser.ts), and it stays hidden until that script shows it,
 * because a button that does nothing is worse than no button. `what` names
 * the words to a screen reader. */
export let copyable = (said: Kids, what = ''): El =>
  h(Copy, { what: what || undefined, go: { hidden: true } }, said)

/** What a person asks for their first app. The assistant already knows them,
 * so the ask hands it their own situation rather than a scenario we made up
 * for them (yaks.app's prompts/app-ideas.md). */
export let firstAsk = (): El =>
  copyable(
    "Any yaks.app ideas you think I'd like, based on our chat history?",
    'the first app request',
  )

/** The link a person pastes into their AI agent, `link`, which tells it how
 * to connect to yaks.app (yaks.app's docs.ts `AGENT`, public/agent.md). */
export let pasteLink = (link: string): El =>
  h(
    Form.Field,
    null,
    h(Form.Label, { as: 'p' }, 'Paste this link into your AI agent'),
    copyable(link, 'the link for your agent'),
    h(
      'span',
      { className: 'Note' },
      'Claude, ChatGPT, Claude Code, Cursor or another agent reads from it how to connect to yaks.app, does what it can itself, and tells you the one step that’s yours.',
    ),
  )

/** Shows a part only while an agent is connected, or only while none is, as
 * the count of `agents` says, and neither on a page drawn before they were
 * known, which marks it unsettled until the page learns them. */
export let state = (connected: boolean, agents?: number) => ({
  [`data-${connected ? 'connected' : 'disconnected'}`]: '',
  hidden: agents == undefined || connected != agents > 0,
  ...agents == undefined ? { 'data-unsettled': '' } : {},
})

/** A newcomer's free-build space asks for their email (yaks.app's
 * newcomer.ts): a card that sends them a code, which signs them in and keeps
 * the space as theirs, back at `back`. What they were refused asks for it in
 * these words, where their Operator reads the refusal itself. */
export let keepCard = ({ title, says, back, className }: {
  title: string
  says: string
  back: string
  className?: string
}): El =>
  h(
    Form,
    { className, method: 'post', action: '/login' },
    h(
      Card,
      { title },
      h('p', null, says),
      labeled(
        'keep-email',
        'Email',
        h(Field, {
          id: 'keep-email',
          placeholder: 'you@example.com',
          name: 'address',
          type: 'email',
          required: true,
          autocomplete: 'email',
        }),
      ),
      h(Form.Hidden, { name: 'return', value: back }),
    ),
    h(Form.Actions, null, send('Send me a code')),
  )

/** One button that sends the form it is in. */
export let send = (label: Kids): El =>
  h(Button, { mod: 'go', type: 'submit' }, label)

/** Nothing in a list yet: what will be there, and how it gets there. */
export let empty = (title: string, ...says: Kids[]): El =>
  h(Empty, null, h(Empty.Title, null, title), says)

/** What was counted, a fact a line, on a card. */
export let facts = (all: [string, string][]): El =>
  h(
    Card,
    { as: 'div' },
    h(
      'dl',
      { className: 'Fields Directory_Facts' },
      all.map(([say, n]) =>
        h(
          'div',
          { className: 'Fields_Row', key: say },
          h('dt', { className: 'Fields_Label' }, say),
          h('dd', { className: 'Fields_Value' }, n),
        )
      ),
    ),
  )

/** What came of a write, beside its button (@yaks/identity/account-browser `tell`). */
export let said = (
  words = '',
  refused = false,
  placement?: 'end' | 'reserved' | 'side',
): El[] => [
  h(Notice, { role: 'status', 'data-said': '' }, refused ? '' : words),
  h(
    ErrorNotice.Slot,
    { mod: placement },
    h(ErrorNotice, null, refused ? words : ''),
  ),
]

/** Wrap a standalone control with its feedback. Forms can use `said()`
 * directly beside their submit button. */
export let withFeedback = (control: Kids, end = false): El =>
  h(
    'div',
    { 'data-action-feedback': '' },
    control,
    said('', false, end ? 'end' : undefined),
  )

/** One choice of a select. */
export let option = (
  value: string,
  label: string,
  chosen: boolean,
): El => h('option', { value, selected: chosen }, label)

/** The fields a card holds, one under the other. */
export let fieldsOf = (...kids: Kids[]): El => h(Form, { as: 'div' }, kids)

/** Settings that join the page's Save bar; creation keeps its own action. */
export let saving = (
  action: string,
  card: Kids,
  label = 'Save',
): El =>
  h(
    Form,
    {
      method: 'post',
      action,
      ...label == 'Save' ? { 'data-save': action } : {},
    },
    card,
    label == 'Save' ? null : h(Form.Actions, null, send(label)),
  )

/** What a settings form saves through in place of posting, set on the form by
 * the script that draws its page from the page graph (@yaks/identity/account-browser)
 * and called by the page's Save bar (yaks.app's settings.ts) with what the
 * form holds. What it resolves to is what the bar says, or that and the
 * address the page moves to once saved (`Saved`). */
export let SAVE_THROUGH = Symbol.for('@yaks/platform/save-through')

/** What a save came to: what the bar says, and where the page moves. */
export type Saved = { say?: string; to?: string }

/** A form that may say what it saves through. */
export type SavingForm = HTMLFormElement & {
  [SAVE_THROUGH]?: (body: FormData) => Promise<string | Saved | undefined>
}

/** A space's address: its slug in a field, the platform's apex after it. */
export let addressBox = (
  id: string,
  name: string,
  value: string,
  apex: string,
  more = {},
): El =>
  h(
    At,
    null,
    h(Field, {
      id,
      name,
      maxlength: 63,
      placeholder: 'e.g. oak-street',
      autocomplete: 'off',
      spellcheck: 'false',
      ...more,
      value,
    }),
    h(At.End, null, `.${apex}`),
  )

/** What changing an address does, said on both cards that change it: the
 * apps go along, and the old address redirects only until somebody else
 * takes the name, which is free the moment it is left (D-131924). */
export let MOVES = 'You can change it at any time. Every app moves with it, ' +
  'and the old address sends people to the new one until someone else ' +
  'takes that name.'

/** Deploying by dropping a file (T-34230): the one door on this platform that
 * makes an app with no assistant in the room. A file Field (@yaks/ui/Field) and
 * the name the app lives at, one plain form that posts to `/deploy`
 * (yaks.app's drop.ts) and needs no script at all. A page's script may fill
 * the name in from the file's own (`nameFrom`); nothing it does is required
 * for the form to work.
 *
 * `slug` given is an app's own page, where the name is not a question: the
 * drop goes to that app and nowhere else. `to` is the space's door, whole,
 * on a page that is not at the space's own address (the dashboard's). */
export let dropZone = (slug?: string, to = '/deploy'): El =>
  h(
    Form,
    {
      className: 'Deploy',
      method: 'post',
      action: to,
      enctype: 'multipart/form-data',
    },
    h(Field, {
      type: 'file',
      name: 'file',
      'aria-label': 'Website files',
      hint: 'A .zip of your website files, or a single index.html',
      required: true,
    }),
    slug ? held('slug', slug) : h(Field, {
      name: 'slug',
      maxlength: 63,
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: 'e.g. oak-street-church',
      'aria-label': 'Website name',
    }),
    h(Field, {
      name: 'message',
      lines: true,
      rows: 2,
      required: true,
      placeholder: 'What changed and why?',
      'aria-label': 'Release message',
    }),
    h(
      Button,
      { mod: 'go', type: 'submit' },
      slug ? 'Update app' : 'Upload website',
    ),
  )

/** What a dropped file named `file` says to call its app: recipes.zip is
 * recipes. A bare index.html says nothing, so it is not asked.
 *
 * ```ts
 * import { nameFrom } from '@yaks/platform/page-parts'
 * import { equal } from '@yaks/testing'
 *
 * equal(nameFrom('My Recipes.zip'), 'my-recipes')
 * equal(nameFrom('index.html'), '')
 * ```
 */
export let nameFrom = (file: string): string => {
  let stem = file.replace(/\.[a-z0-9]+$/i, '').toLowerCase()
  return stem == 'index'
    ? ''
    : stem.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63)
}

/** A dialog `id` over the page, a popover opened by whatever names it, asking
 * `title`, saying `said` under it, and holding `body`: a form whose Cancel
 * (`cancel`, a button's props) closes it, as its backdrop and Escape do. */
export let dialog = (
  id: string,
  title: string,
  said: Kids,
  body: (cancel: Record<string, string>) => Kids,
): El => {
  let cancel = {
    type: 'button',
    popovertarget: id,
    popovertargetaction: 'hide',
  }
  return h(
    Modal,
    {
      as: 'div',
      popover: '',
      id,
      role: 'dialog',
      'aria-labelledby': `${id}-title`,
      'aria-describedby': `${id}-description`,
    },
    h(Modal.Backdrop, {
      as: 'button',
      ...cancel,
      tabIndex: -1,
      'aria-label': 'Cancel',
    }),
    h(
      Modal.Body,
      null,
      h(Modal.Head, {
        title,
        titleId: `${id}-title`,
        close: cancel,
      }),
      h('p', { id: `${id}-description` }, said),
      body(cancel),
    ),
  )
}

// Name and voice usually arrive after paint. Load them with the page
// when linked directly, before the browser follows the fragment.
export let operatorSections: {
  name: PageSection
  voice: PageSection
  alerts: PageSection
  texts: PageSection
} = {
  name: section('name', 'Operator name', 'rename', '?settings=full'),
  voice: section('voice', 'Voice', 'speed pace', '?settings=full'),
  alerts: section('alerts', 'Alerts', 'notifications push email'),
  texts: section('texts', 'Texts and calls', 'phone number SMS'),
}

export let connectAgent: PageSection = section(
  'connect-agent',
  'Connect an agent',
  'setup MCP',
)
export let newSections: { ask: PageSection; upload: PageSection } = {
  ask: section('ask-your-operator', 'Ask your Operator', 'build create'),
  upload: section('upload-your-website', 'Upload your website', 'deploy'),
}

/** The People page's section for inviting someone. */
export let inviteSection: PageSection = section(
  'invite-someone',
  'Invite someone',
  'member share access',
)
