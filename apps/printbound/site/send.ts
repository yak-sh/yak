/** The page a finished book is sent from: what happens to it, then the form
 * its PDF and cover are uploaded with. The form is the `form` and
 * `question` rows the app is seeded with (seed.json), drawn as plain
 * controls named by their questions and sent to the platform's form door at
 * `api/form/<alias>`; the page's script sends them (../sending.ts). */
import { type FunctionComponent, h } from 'preact'
import { Body, Button, Field, type FieldProps, Form } from '@yaks/ui/parts'
import { Cover, Reading } from './parts.ts'
import { forChristmas } from './home.ts'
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

let next = (today: string) => [
  'We check your PDF page by page: its size, its bleed and the resolution of every picture. Anything that would print badly, we fix or ask you about.',
  'We email you the price of the book, the shipping and the dates it would arrive, with a preview of the printed book and a payment link. Nothing is charged until you pay through that link.',
  'Once you pay, your book goes to the press, and we email you when it ships.' +
  (forChristmas(today)
    ? ' Need it for Christmas? Say so in your note and we quote Express shipping.'
    : ''),
]

/** What the page says, between its bar and its foot, on `today`
 * (YYYY-MM-DD). */
export let Send: FunctionComponent<{ base: string; today: string }> = (
  { base, today },
) =>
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
        h('ol', {}, next(today).map((step) => h('li', { key: step }, step))),
        h(
          'p',
          {},
          'Each file can be up to 1 GB. A photo book can take a few minutes to upload: keep this page open until it says your book is in.',
        ),
      ),
      h(
        Form,
        {
          method: 'post',
          action: base + DOOR,
          'data-send': '',
          'data-thanks': form.form!.thanks,
        },
        questions.map((row) => control(row.entity.eid, row.question!)),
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
      ),
    ),
  )
