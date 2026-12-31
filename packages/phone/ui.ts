// The `@yaks/phone/ui` facet: where a person agrees to texts or stops them,
// and finds the numbers to text and call, drawn from the kit's parts. Its
// host puts the card in its form, and so says where the fields are sent and
// what sends a code.
import { createElement as h, type JSX, type ReactNode } from 'react'
// @ts-types="@yaks/ui/lucide"
import MessageSquareOff from 'lucide/dist/esm/icons/message-square-off.mjs'
import { Button, Card, Check, Field, Form, Icon, Time } from '@yaks/ui/parts'

/** A number as a person reads it; one outside +1 stays as it is. */
/// shown('+12695550142') -> '269-555-0142'
/// shown('+442079460018') -> '+442079460018'
export let shown = (number: string): string =>
  number.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3')

/** What the texts card shows: who answers at the numbers (`who`), the number
 * texts come `from` and the one that answers a `call`, the number the person
 * agreed to texts at and when, the words they agree to (`consent`), and
 * whether a code was texted to a new number (`coded`), which asks for it.
 * `children` go last on the card. */
export type Texts = {
  title: string
  about: string
  who: string
  consent: ReactNode
  texting?: { number: string; at: string } | null
  from?: string
  call?: string
  coded?: boolean
  children?: ReactNode
}

// The number to text, the words agreed to with it, and, once one was texted,
// the code that proves the number is theirs.
let agreeing = (label: string, consent: ReactNode, coded?: boolean) => [
  h(
    Form.Field,
    { key: 'number' },
    h(Form.Label, { htmlFor: 'texts-number' }, label),
    h(Field, {
      id: 'texts-number',
      type: 'tel',
      name: 'number',
      autocomplete: 'tel',
      inputmode: 'tel',
      placeholder: '269-555-0142',
    }),
  ),
  h(
    Check,
    { key: 'agreed', style: { alignItems: 'flex-start' } },
    h(Check.Input, { type: 'checkbox', name: 'agreed', value: 'yes' }),
    h('span', null, consent),
  ),
  coded
    ? h(
      Form.Field,
      { key: 'code' },
      h(Form.Label, { htmlFor: 'texts-code' }, 'Verification code'),
      h(Field, {
        id: 'texts-code',
        placeholder: '6 digits from your text',
        name: 'code',
        inputmode: 'numeric',
        autocomplete: 'one-time-code',
        pattern: '[0-9]{6}',
        maxlength: 6,
      }),
    )
    : null,
]

// These actions share one row that wraps on a narrow card.
let actions = (changing?: boolean) =>
  h(
    Card.Actions,
    null,
    h(
      Button,
      {
        type: 'button',
        className: 'DisclosureMark',
        'aria-expanded': String(!!changing),
        hidden: !!changing,
        'aria-controls': 'texts-change',
        'data-reveal': '',
      },
      'Change number',
    ),
    h(
      Button,
      { type: 'button', 'data-stop-texts': '' },
      h(Icon, { of: MessageSquareOff }),
      'Stop texts',
    ),
  )

// The numbers to text and call, said once where one does both.
let numbers = ({ from, call, texting, who }: Texts) =>
  h(
    'p',
    null,
    from && from == call
      ? h('a', { href: `sms:${from}` }, 'Text')
      : from
      ? 'Text '
      : 'Call ',
    from && from != call ? h('a', { href: `sms:${from}` }, shown(from)) : null,
    from && call ? ' or call ' : null,
    call ? h('a', { href: `tel:${call}` }, shown(call)) : null,
    texting
      ? ` to contact ${who}.`
      : ` from the mobile number you agree to texts at below to contact ${who}.`,
  )

/** Where a person agrees to texts, changes their number or stops texts. It
 * holds the fields `number` and `agreed`, and `code` once one was texted;
 * `[data-reveal]` opens them for someone who already agreed, and
 * `[data-stop-texts]` stops texts, both for the page's script. */
export let TextsCard = (texts: Texts): JSX.Element => {
  let { title, about, who, consent, texting, from, call, coded, children } =
    texts
  return h(
    Card,
    { title },
    h('p', null, about),
    from || call ? numbers(texts) : null,
    texting
      ? h(
        'p',
        null,
        'Texts go to ',
        h('b', null, shown(texting.number)),
        from
          ? ''
          : `; to text ${who}, reply to the number your welcome text came from`,
        '. You agreed ',
        h(Time, { at: texting.at }),
        '.',
      )
      : null,
    texting
      ? h(
        Form,
        { as: 'div', id: 'texts-change', hidden: !coded },
        agreeing('Change your mobile number', consent, coded),
      )
      : agreeing('Mobile number', consent, coded),
    texting ? actions(coded) : null,
    children,
  )
}
