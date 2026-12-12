/** The page a finished book is sent from: what happens to it, then the form
 * its PDF and cover are uploaded with. The form is the `form` and
 * `question` rows the app is seeded with (seed.json), drawn as plain
 * controls named by their questions and sent to the platform's form door at
 * `api/form/<alias>`; the page's script sends them (../sending.ts). The
 * home page carries the same form, brief (`SendForm`). */
import { type FunctionComponent, h } from 'preact'
import { Body, Button, Field, type FieldProps, Form } from '@yaks/ui/parts'
import { Cover, Reading } from './parts.ts'
import seed from '../seed.json' with { type: 'json' }

type Question = {
  label: string
  kind: 'line' | 'email' | 'file' | 'lines'
  required?: boolean
  hint?: string
  order: number
}
type Row = {
  entity: { eid: string }
  alias?: { name: string }
  doc?: { title: string; body: string }
  form?: { thanks: string }
  question?: Question
}

let rows = seed as Row[]
let form = rows.find((row) => row.form)!
let questions = rows.filter((row) => row.question)
  .sort((a, b) => a.question!.order - b.question!.order)
// The home page asks only what is required, the book first.
let asked = questions.filter((row) => row.question!.required)
  .sort((a, b) =>
    Number(b.question!.kind == 'file') - Number(a.question!.kind == 'file')
  )

/** Where the page is, and the address of the form it sends. */
export let SEND = 'send-your-book'
export let DOOR = `api/form/${form.alias!.name}`

// The book is a PDF; its cover may be a picture as well.
let accepts = (q: Question) =>
  q.required ? 'application/pdf' : 'application/pdf,image/png,image/jpeg'

let control = (eid: string, q: Question) => {
  let id = 'send-' + eid
  let props: FieldProps = q.kind == 'file'
    ? { type: 'file', accept: accepts(q) }
    : q.kind == 'email'
    ? { type: 'email', autocomplete: 'email', placeholder: 'you@example.com' }
    : q.kind == 'lines'
    ? { lines: true, placeholder: 'e.g. Two hardcovers, shipping to Ohio' }
    : { autocomplete: 'name', placeholder: 'e.g. Ana Ruiz' }
  return h(
    Form.Field,
    { key: eid },
    h(
      Form.Label,
      { for: id },
      q.label,
      !q.required && [' ', h(Form.Optional, {}, '(optional)')],
    ),
    h(Field, { id, name: eid, required: q.required, ...props }),
    q.hint && h(Form.Hint, {}, q.hint),
  )
}

let NEXT = [
  'We check every page by hand: its size, its edges and how sharp each picture is. If something would print badly, we fix it or ask you about it.',
  'We email you the price of the book and its shipping, a preview of the printed book and a link to pay. Add extra copies there for much less each; copies in one order share shipping. Delivery dates are estimates. Nothing is charged until you pay.',
  'Once you pay, your book goes to the printer, and we email you when it ships.',
]

/** The form a finished book is sent with. `brief` is the home page's:
 * the book's file first and then only what we need to reply, which shows
 * once a book is chosen (look/site.css). */
export let SendForm: FunctionComponent<{ base: string; brief?: boolean }> = (
  { base, brief },
) =>
  h(
    Form,
    {
      method: 'post',
      action: base + DOOR,
      mod: brief && 'brief',
      'data-send': '',
      'data-thanks': form.form!.thanks,
    },
    (brief ? asked : questions).map((row) =>
      control(row.entity.eid, row.question!)
    ),
    // What a person never sees and a bot fills in; the door holds a
    // sign-up that comes with it filled.
    h(
      Form.Trap,
      { 'aria-hidden': 'true' },
      h(
        'label',
        {},
        'Leave this empty ',
        h(Field, {
          name: 'yak-trap',
          placeholder: 'Leave blank',
          tabindex: '-1',
          autocomplete: 'off',
        }),
      ),
    ),
    h(
      Form.Actions,
      {},
      h(Button, { type: 'submit', mod: 'go' }, 'Send my book'),
    ),
    h('p', { 'data-status': '', role: 'status', 'aria-live': 'polite' }),
  )

/** What the page says, between its bar and its foot. */
export let Send: FunctionComponent<{ base: string }> = ({ base }) =>
  h(
    'div',
    {},
    h(
      Cover,
      {},
      h(
        Cover.Inner,
        {},
        h(Cover.Eyebrow, {}, 'A finished book'),
        h(Cover.Title, {}, 'Send us your book’s PDF'),
        h(Cover.Meta, {}, form.doc!.body),
      ),
    ),
    h(
      Reading,
      { id: 'main' },
      h(
        Body,
        {},
        h('h2', {}, 'What happens next'),
        h('ol', {}, NEXT.map((step) => h('li', { key: step }, step))),
        h(
          'p',
          {},
          'Each file can be up to 1 GB. A large book can take a few minutes to upload, so keep this page open until it says we have it.',
        ),
      ),
      h(SendForm, { base }),
    ),
  )
