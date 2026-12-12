import { Fragment, h } from 'preact'
import {
  Button,
  ErrorNotice,
  Field,
  type FieldProps,
  Form,
} from '@yaks/ui/parts'
import { custom, extra, money } from '../offer.ts'
import { Reading } from './parts.ts'

export let MAKE = 'make-your-book'
let EXTRA = money(extra(custom.product))
export let limit = { recipient: 160, idea: 10000, details: 2000, email: 254 }
export type Words = Partial<Record<keyof typeof limit, string>>

type Props = {
  base: string
  words?: Words
  error?: string
}

export let Intake = (props: Props) =>
  h(
    Reading,
    { id: 'main' },
    h('h1', {}, 'We make your book.'),
    h(
      'p',
      {},
      h(
        'strong',
        {},
        money(custom.subtotal) + ' plus shipping and any sales tax. ',
      ),
      `One ${custom.pages}-page, full-color 9×7 hardcover: ${
        money(custom.making)
      } to make your book plus ${EXTRA} a copy. Extra copies are ${EXTRA} each, and copies ordered together share shipping. We ship to the lower 48 US states.`,
    ),
    props.error ? h(Brief, props) : h(
      Fragment,
      {},
      h('section', {
        id: 'chat',
        'data-replay-block': '',
        'data-base': props.base,
        'aria-label': 'Your book with Astra',
      }, h('p', { role: 'status' }, 'Opening your conversation with Astra…')),
      h(
        'noscript',
        {},
        h('style', {}, '#chat { display: none }'),
        h(Brief, props),
      ),
    ),
    h(
      'p',
      {},
      props.error
        ? 'We use AI to write and illustrate your book. '
        : 'After you order, we illustrate the story you developed with Astra, our AI assistant. ',
      'You get a preview and one round of small fixes. A person checks every book before printing. No AI account needed.',
    ),
    h(
      Form.Hint,
      {},
      'PrintBound and OpenAI use the details you share to make your book. ',
      h(
        'a',
        { href: props.base + 'privacy' },
        'How we keep your book private.',
      ),
    ),
  )

// A visitor with scripts turned off can still order with a written brief.
let Brief = ({ base, words = {}, error }: Props) => {
  let field = (
    name: keyof typeof limit,
    title: string,
    hint: string,
    props: FieldProps,
  ) => {
    return h(
      Form.Field,
      {},
      h(
        Form.Label,
        { for: name },
        title,
      ),
      h(Field, {
        name,
        id: name,
        required: true,
        'aria-describedby': name + '-hint',
        maxlength: limit[name],
        value: words[name],
        ...props,
      }),
      h(Form.Hint, { id: name + '-hint' }, hint),
    )
  }
  return h(
    Form,
    {
      action: base + MAKE,
      method: 'post',
      enctype: 'multipart/form-data',
      'data-replay-block': '',
    },
    error && h(ErrorNotice, {}, error),
    field(
      'recipient',
      'Who the book is for',
      'A first name or a nickname is enough.',
      {
        placeholder: 'Nell, age five',
      },
    ),
    field(
      'details',
      'One or two details to include',
      'Try a favorite saying, a habit or a place you go together.',
      {
        lines: true,
        rows: 2,
        placeholder: 'Nell wears red mittens and calls her grandpa Pops.',
      },
    ),
    field(
      'idea',
      'Your idea or story',
      'A sentence is enough.',
      {
        lines: true,
        rows: 4,
        placeholder: 'A mitten goes missing on the walk to see Pops.',
      },
    ),
    field('email', 'Your email', 'We’ll send the preview here.', {
      type: 'email',
      autocomplete: 'email',
      placeholder: 'you@example.com',
    }),
    h(
      Form.Actions,
      {},
      h(Button, { type: 'submit', mod: 'go' }, 'Continue to shipping'),
    ),
  )
}
