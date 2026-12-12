import { h } from 'preact'
import {
  Button,
  ErrorNotice,
  Field,
  type FieldProps,
  Form,
} from '@yaks/ui/parts'
import { custom } from '../offer.ts'
import { Reading } from './parts.ts'

export let MAKE = 'make-your-book'
export let PHOTO = 5_000_000, COUNT = 3
export let limit = { recipient: 160, idea: 10000, details: 2000, email: 254 }
export type Words = Partial<Record<keyof typeof limit, string>>

export let Intake = ({ base, words = {}, error }: {
  base: string
  words?: Words
  error?: string
}) => {
  let field = (
    name: keyof typeof limit | 'photos',
    title: string,
    hint: string,
    props: FieldProps,
  ) => {
    let required = name !== 'idea' && name !== 'photos'
    return h(
      Form.Field,
      {},
      h(
        Form.Label,
        { for: name },
        title,
        !required && h(Form.Optional, {}, ' (optional)'),
      ),
      h(Field, {
        name,
        id: name,
        required,
        'aria-describedby': name + '-hint',
        ...name !== 'photos' && { maxlength: limit[name], value: words[name] },
        ...props,
      }),
      h(Form.Hint, { id: name + '-hint' }, hint),
    )
  }
  return h(
    Reading,
    { id: 'main' },
    h('h1', {}, 'Tell us about your book.'),
    h(
      'p',
      {},
      h('strong', {}, '$' + custom.subtotal / 100 + ' plus shipping and tax. '),
      `One ${custom.pages}-page, full-color 9×7 hardcover. We ship to the lower 48 US states.`,
    ),
    h(
      'p',
      {},
      'After you pay, we use AI to write and illustrate your story. You get a preview and one round of small fixes. A person checks every book before printing. No AI account needed.',
    ),
    h(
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
        'A sentence is enough. You can also send a photo below instead.',
        {
          lines: true,
          rows: 4,
          placeholder: 'A mitten goes missing on the walk to see Pops.',
        },
      ),
      field(
        'photos',
        'Photos to draw from',
        `Up to ${COUNT} JPEG or PNG files, ${
          PHOTO / 1e6
        } MB each. Get permission from everyone pictured, including a parent or guardian for each child.`,
        {
          type: 'file',
          accept: 'image/jpeg,image/png',
          multiple: true,
          size: PHOTO,
          'data-count': COUNT,
        },
      ),
      field('email', 'Your email', 'We’ll send the preview here.', {
        type: 'email',
        autocomplete: 'email',
        placeholder: 'you@example.com',
      }),
      h(
        Form.Hint,
        {},
        'PrintBound and OpenAI use your words and photos to make your book. ',
        h('a', { href: base + 'privacy' }, 'How we keep your book private.'),
      ),
      h(
        Form.Actions,
        {},
        h(Button, { type: 'submit', mod: 'go' }, 'Continue to shipping'),
      ),
    ),
  )
}
