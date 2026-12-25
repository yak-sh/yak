import { createElement as h, type ReactElement, type ReactNode } from 'react'
import {
  Button,
  Card,
  Composer,
  Field,
  Form,
  Group,
  Modal,
  Rows,
  Select,
} from '@yaks/ui/parts'
import {
  type Billing,
  type Contract,
  CONTRACTS,
  hours,
  type TimeEntry,
} from './support-contract.ts'
import { nextRenewal, type Setup } from './support-contract-service.ts'
import { listCard } from '@yaks/dashboard/page-parts'

export type Usage = { used: number; left: number; entries: TimeEntry[] }

let hidden = (name: string, value: string) => h(Form.Hidden, { name, value })

let form = (
  fields: Record<string, string>,
  ...children: ReactNode[]
) =>
  h(Form, { method: 'post', action: CONTRACTS }, [
    hidden('browser', '1'),
    ...Object.entries(fields).map(([name, value]) => hidden(name, value)),
    ...children,
  ])

let field = (
  label: string,
  name: string,
  type: string,
  value?: string,
  required = true,
  step?: string,
) =>
  h(Form.Field, null, [
    h(Form.Label, { for: 'contract-' + name }, label),
    h(Field, {
      id: 'contract-' + name,
      name,
      type,
      value,
      required,
      step,
      placeholder: '',
    }),
  ])

export let supportHours = (usage: Pick<Usage, 'used' | 'left'>) =>
  `${hours(usage.used)} hours used · ${hours(usage.left)} hours left this month`

let logForm = (space: string, provider: boolean, today?: string) =>
  form(
    { op: 'log', space, ...provider ? { provider_log: '1' } : {} },
    field('Work date', 'day', 'date', today, false),
    field('Minutes worked', 'minutes', 'number'),
    field('Work note', 'note', 'text'),
    h(Button, { type: 'submit' }, 'Log time'),
  )

export let contactCard = (
  space: string,
  support: Usage & { contract: Contract; providerName: string },
  at: { id: string; sent?: boolean; log?: boolean },
): ReactElement => {
  let { contract, providerName } = support
  return h(Card, { id: 'contact-support', title: `Contact ${providerName}` }, [
    h('p', null, supportHours(support)),
    h('p', null, [
      contract.phone
        ? h('a', { href: `tel:${contract.phone}` }, `Call ${contract.phone}`)
        : null,
      contract.phone && contract.email ? ' · ' : null,
      contract.email
        ? h(
          'a',
          { href: `mailto:${contract.email}` },
          `Email ${contract.email}`,
        )
        : null,
    ]),
    at.sent
      ? h('p', { role: 'status' }, `Request sent to ${providerName}.`)
      : null,
    at.log ? logForm(space, true) : form(
      { op: 'request', space, id: at.id },
      h(Form.Field, null, [
        h(
          Form.Label,
          { for: 'contract-message' },
          `Send a request to ${providerName}`,
        ),
        h(
          Composer,
          null,
          h(Composer.Field, {
            id: 'contract-message',
            lines: true,
            name: 'message',
            placeholder: 'What you need, and by when',
            required: true,
          }),
          h(Composer.Send, { type: 'submit' }, 'Send request'),
        ),
      ]),
    ),
  ])
}

// The terms form's dialog, and the id its button names.
let TERMS = 'support-contract-terms'

// A dialog over the page holding the terms form, opened by its button with no
// script: a popover, which the backdrop, the close button and Escape put
// away. Put away, it still holds what was typed, for the next open.
let dialog = (title: string, body: ReactNode) => {
  let shut = {
    popovertarget: TERMS,
    popovertargetaction: 'hide',
    type: 'button',
  }
  return h(
    Modal,
    {
      as: 'div',
      popover: '',
      id: TERMS,
      role: 'dialog',
      'aria-labelledby': TERMS + '-title',
    },
    h(Modal.Backdrop, {
      as: 'button',
      ...shut,
      tabIndex: -1,
      'aria-label': 'Close',
    }),
    h(
      Modal.Body,
      null,
      h(Modal.Head, {
        title,
        titleId: TERMS + '-title',
        close: shut,
      }),
      h(Modal.Main, null, body),
    ),
  )
}

export let contractAdmin = (
  space: string,
  contract: Contract | undefined,
  usage: (Usage & { providerName: string; billing?: Billing }) | undefined,
  subscription: string | undefined,
  today: string,
  retry?: Setup,
): ReactNode => {
  let terms = retry?.terms ?? contract
  let submit = retry
    ? 'Retry billing'
    : contract
    ? 'Save terms'
    : 'Set terms and invoice'
  let opens = retry ? 'Retry billing' : contract ? 'Edit terms' : 'Set terms'
  return h('section', { id: 'support-contract' }, [
    h(Group, null, 'Support contract'),
    usage && h('p', null, [usage.providerName, ' · ', supportHours(usage)]),
    usage?.entries.length
      ? listCard(usage.entries.map((e, key) =>
        h(
          Rows.Item,
          { as: 'li', key },
          h(Rows.Main, null, h(Rows.Name, null, e.day)),
          h(Rows.Status, null, `${hours(e.minutes)} h`),
          h(Rows.Detail, { mod: 'plain' }, e.note),
        )
      ))
      : null,
    h(Button, { type: 'button', popovertarget: TERMS }, opens),
    dialog(
      contract ? 'Support contract terms' : 'Set up a support contract',
      form(
        { op: 'set', space },
        field(
          'Annual fee (USD)',
          'annual',
          'number',
          terms && String(terms.annual / 100),
          true,
          '0.01',
        ),
        field(
          'One-time onboarding fee (USD)',
          'onboarding',
          'number',
          terms && String(terms.onboarding / 100),
          true,
          '0.01',
        ),
        field(
          'Included hours per month',
          'hours',
          'number',
          terms && hours(terms.monthly).replaceAll(',', ''),
          true,
          '0.01',
        ),
        field('Direct email', 'email', 'email', terms?.email, false),
        field(
          'Direct phone (with country code)',
          'phone',
          'tel',
          terms?.phone,
          false,
        ),
        field(
          'Provider’s yaks.app account',
          'provider',
          'email',
          undefined,
          false,
        ),
        field('Start date', 'start', 'date', terms?.start ?? today),
        field(
          'Renewal date',
          'renewal',
          'date',
          retry?.terms.renewal ?? (terms && nextRenewal(terms.renewal, today)),
        ),
        !usage?.billing
          ? h(Form.Field, null, [
            h(Form.Label, { for: 'contract-billing' }, 'Billing'),
            h(Select, {
              id: 'contract-billing',
              name: 'billing',
              value: retry?.bill ? 'platform' : 'terms',
            }, [
              h('option', { value: 'terms' }, 'Save terms only'),
              h('option', { value: 'platform' }, 'Bill with the yearly plan'),
            ]),
          ])
          : null,
        ...subscription && !retry?.to ? [] : [
          field(
            'Billing email (to start a yearly plan)',
            'billing_email',
            'email',
            retry?.to?.email,
            false,
          ),
          field('Billing name', 'billing_name', 'text', retry?.to?.name, false),
        ],
        h(Button, { type: 'submit' }, submit),
      ),
    ),
    contract && logForm(space, false, today),
  ])
}
