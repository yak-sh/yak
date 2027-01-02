/**
 * Where a person writes something and sends it: one row, the field and the
 * action that sends it at the row's end. Every input with an action is one:
 * a chat, a reply, a comment, an answer, an email to ask by. A field of
 * several lines (`lines`) is one line tall and grows with what is typed up
 * to a ceiling, where it scrolls.
 *
 * Its field (`Composer.Field`) and, after it, either `Composer.Send` alone
 * or `Composer.Tools` holding it share the row, with a `Composer.Choice` or
 * `Composer.Attach` before the field where one is needed: `[+] [field]
 * [Send]`. Files held to send sit inside the field's edge, along its bottom:
 * the field and what it holds are one `Composer.Well`, drawn as a field is,
 * and the field in it is `Composer.Bare`, a field with no box of its own
 * (`Field-bare`), the well being its box.
 * Anything else before the field (who the words go to) runs the row's width
 * above it, and anything after its action (what came of sending) below it.
 * The field on one line, the choice and each press stand one height, so the
 * row lines up in every skin, and its placeholder stays on one line. Presses
 * besides Send are icons: `Composer.Attach` (a paperclip, a label around its
 * `Composer.File`) and `Composer.Voice`, each naming itself in a
 * `Composer.Name` that only a screen reader reads. Drawn `as='form'`, the
 * composer is the form itself. How it behaves (Enter sends, Shift+Enter
 * starts a line) is @yaks/ux/composer's.
 *
 * It is a gathering `Drop` (`Drop-gather`), lit as one while files are held
 * `over` it (`Drop-over`).
 *
 * @module
 */
import { Form } from './Form.ts'
import type { Sheet } from './sheet.ts'
import { createElement as h, type FunctionComponent } from 'react'
import { block, el, type Part } from './el.ts'
import type { Colors, Native, Specimen } from './theme.ts'
import { Button } from './Button.ts'
import { Drop } from './Drop.ts'
import { Field, type FieldProps } from './Field.ts'
import { Icon } from './Icon.ts'
// @ts-types="./lucide.d.ts"
import paperclip from 'lucide/dist/esm/icons/paperclip.mjs'
// @ts-types="./lucide.d.ts"
import mic from 'lucide/dist/esm/icons/mic.mjs'
// @ts-types="./lucide.d.ts"
import reply from 'lucide/dist/esm/icons/reply.mjs'
import { Pills } from './Pills.ts'
import { Notice } from './Notice.ts'
import { Attachments } from './Attachments.ts'
import { Surface } from './Surface.ts'

let Gather: Part = ({ over, ...p }) =>
  h(Drop, { ...p, mod: ['gather', over ? 'over' : ''] })
let Send: Part = (p) => h(Button, { ...p, mod: p.mod ?? 'go' })
let Choice: Part = ({ as: _as, ...p }) => h(Field, { ...p, choose: true })
let Voice: Part = (p) => h(Button, { ...p, mod: 'quiet' })
// The well is drawn as a field is: Surface's well, a box rather than an input.
let Well: Part = (p) => h(Surface.Well, { ...p, as: 'div' })
let Bare = (p: FieldProps) => h(Field, { ...p, mod: 'bare' })
// A composer's field sends on Enter, and a phone's keyboard says so with its
// Send key (@yaks/ux/composer `SENDS`).
let sending = (F: FunctionComponent<FieldProps>) => (p: FieldProps) =>
  h(F, { enterKeyHint: 'send', ...p })
let Reply: Part = ({ children, elRef, ...p }) =>
  h('div', { ...p, ref: elRef }, h(Icon, { of: reply }), children)
// A label around its file input in a browser; a host with a picker of its own
// draws it `as` a button and hears the press.
let Attach: Part = ({ children, elRef, as = 'label', ...p }) =>
  h(as, { ...p, ref: elRef }, h(Icon, { of: paperclip }), children)

// The form is a sill, its edge visible while messages scroll under it.
let footed: Part = (p) => h(Form, { ...p, class: 'Surface_Foot Surface_Bar' })

/** A message field, attachments and controls for sending it. */
export let Composer:
  & Part
  & Record<
    | 'Form'
    | 'Figure'
    | 'Tools'
    | 'Well'
    | 'Reply'
    | 'Reference'
    | 'Attach'
    | 'File'
    | 'Stop'
    | 'Send'
    | 'Voice'
    | 'Status'
    | 'To'
    | 'Name'
    | 'Choice',
    Part
  >
  & {
    Field: FunctionComponent<FieldProps>
    Bare: FunctionComponent<FieldProps>
    Quote: FunctionComponent<FieldProps>
  } = Object.assign(
    block(Gather, 'Composer', {
      Form: footed,
      Figure: 'img',
      Tools: 'div',
      Well,
      Reply,
      Reference: 'span',
      Attach,
      File: Drop.File,
      Stop: Button,
      Send: Send,
      Voice,
      Status: Notice,
      To: 'p',
      Name: 'span',
      Choice,
    }),
    {
      Field: sending(el(Field, 'Composer_Field')),
      Bare: sending(el(Bare, 'Composer_Field')),
      Quote: el(Bare, 'Composer_Quote'),
    },
  )
/** What this part presents. */
export let description =
  'One row to write and send in: files added at the left, a field that grows from one line, its action at the right.'
/** The same parts in a terminal: one row, the field taking what the
 * tools leave. */
export let sheet = (c: Colors): Sheet => ({
  Composer: { row: true, spaced: true },
  Composer_Field: { grow: true },
  Composer_Tools: { row: true, spaced: true },
  Composer_Well: { grow: true },
  Composer_Reply: { row: true, spaced: true, bg: c.surface },
  Composer_Reference: { grow: true, fg: c.muted, ellipsis: true },
  Composer_Quote: { grow: true, fg: c.muted, ellipsis: true },
  Composer_Figure: { hidden: true },
  Composer_Status: { fg: c.muted },
  Composer_To: { fg: c.muted },
})

/** On a phone: the same row, for a host with no message box of its own. One
 * that has claims `Composer` and draws it its way (@yaks/native `claims`). */
export let native = (_c: Colors): Native => ({
  Composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  Composer_Well: { flex: 1 },
  Composer_Tools: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  Composer_Name: { display: 'none' },
})

let attach = (n = 'Add files') =>
  h(
    Composer.Attach,
    { 'data-tip': n },
    h(Composer.Name, {}, n),
    h(Composer.File, { type: 'file', multiple: true }),
  )
let voice = h(
  Composer.Voice,
  { type: 'button', 'data-tip': 'Start a voice call' },
  h(Icon, { of: mic }),
  h(Composer.Name, {}, 'Voice'),
)
let long =
  'A reply that runs on: the field grows with each line typed\nlike this one,\nand this,\nuntil its ceiling, where it scrolls.'

/** A reply, a chat with its tools, one holding files, one grown, one line,
 * one with a choice, one at work and addressed. */
export let specimens = (): Specimen[] => [
  [
    'Composer',
    h(
      Composer,
      { as: 'form' },
      h(Composer.Field, { lines: true, placeholder: 'Reply to Adrian…' }),
      h(Composer.Send, { type: 'button' }, 'Send'),
    ),
  ],
  [
    'Composer, with files and voice',
    h(
      Composer,
      { as: 'form' },
      attach(),
      h(Composer.Field, { lines: true, placeholder: 'Message Robin' }),
      h(
        Composer.Tools,
        {},
        voice,
        h(Composer.Send, { type: 'button' }, 'Send'),
      ),
    ),
  ],
  [
    'Composer, replying to a message',
    h(
      Composer,
      { as: 'form' },
      h(
        Composer.Reply,
        {},
        h(Composer.Quote, {
          lines: true,
          placeholder: 'Quoted text',
          'aria-label': 'Edit quote',
          defaultValue:
            'Can I save this recipe to find it later when I get to the store?',
        }),
        h(Pills.Remove, { label: 'Remove quote' }),
      ),
      attach(),
      h(Composer.Field, { lines: true, placeholder: 'Write a reply…' }),
      h(Composer.Send, { type: 'button' }, 'Send'),
    ),
  ],
  [
    'Composer, asking about an item',
    h(
      Composer,
      { as: 'form' },
      h(
        Composer.Reply,
        {},
        h(
          Composer.Reference,
          {},
          'When the invitation to edit the family recipe collection has been accepted',
        ),
        h(Pills.Remove, { label: 'Remove reference' }),
      ),
      attach(),
      h(Composer.Field, { lines: true, placeholder: 'Message Robin' }),
      h(Composer.Send, { type: 'button' }, 'Send'),
    ),
  ],
  [
    'Composer, holding files',
    h(
      Composer,
      { as: 'form' },
      attach(),
      h(
        Composer.Well,
        {},
        h(Composer.Bare, {
          lines: true,
          placeholder: 'Message Robin about Hollow Dice…',
        }),
        h(
          Attachments,
          { mod: 'held' },
          h(
            Attachments.File,
            {},
            h(Attachments.Kind, {}, 'PDF'),
            h(Attachments.Name, {}, 'Recipe cards.pdf'),
            h(Attachments.Remove, { label: 'Remove Recipe cards.pdf' }),
          ),
        ),
      ),
      h(Composer.Send, { type: 'button' }, 'Send'),
    ),
  ],
  [
    'Composer, grown',
    h(
      Composer,
      { as: 'form' },
      h(Composer.Field, {
        lines: true,
        value: long,
        placeholder: 'Write a message',
      }),
      h(Composer.Send, { type: 'button' }, 'Send'),
    ),
  ],
  [
    'Composer, one line',
    h(
      Composer,
      { as: 'form' },
      h(Composer.Field, {
        type: 'email',
        placeholder: 'Their yaks.app email',
      }),
      h(Composer.Send, { type: 'button' }, 'Ask'),
    ),
  ],
  [
    'Composer, with a choice',
    h(
      Composer,
      { as: 'form' },
      h(
        Composer.Choice,
        { 'aria-label': 'Edge' },
        h('option', { value: 'requires' }, 'requires'),
      ),
      h(Composer.Field, { placeholder: 'to (an id: T-12)' }),
      h(Composer.Send, { type: 'button', mod: 'add' }, '+ edge'),
    ),
  ],
  [
    'Composer, over scrolling messages',
    h(
      'div',
      {
        style: {
          height: '11rem',
          overflow: 'auto',
          scrollTimeline: '--under block',
          timelineScope: '--under',
        },
      },
      h('p', {}, 'Scroll to the newest message to see the fade disappear.'),
      h('p', {}, long),
      h('p', {}, 'One last message.'),
      h(
        Composer.Form,
        { style: { position: 'sticky', bottom: 0, paddingBlock: '.5rem' } },
        h(
          Composer,
          {},
          attach(),
          h(Composer.Field, { lines: true, placeholder: 'Write a message' }),
          h(Composer.Send, { type: 'button' }, 'Send'),
        ),
      ),
    ),
  ],
  [
    'Composer, at work and addressed',
    h(
      Composer.Form,
      { mod: 'inline' },
      h(
        Composer,
        { 'data-busy': '' },
        h(Composer.To, {}, 'To your conversation, not this one'),
        h(Composer.Figure, {
          alt: '',
          src:
            'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E',
        }),
        attach(),
        h(Composer.Field, { lines: true, placeholder: 'Write a message' }),
        h(
          Composer.Tools,
          {},
          h(Composer.Stop, { type: 'button' }, 'Stop'),
          h(Composer.Send, { type: 'button' }, 'Send'),
        ),
      ),
      h(Composer.Status, {}, 'Your draft is kept.'),
    ),
  ],
]
