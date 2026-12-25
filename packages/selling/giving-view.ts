import { createElement as h, type ReactElement } from 'react'
import {
  Button,
  Card,
  Check,
  ErrorNotice,
  Field,
  Form,
  More,
  Notice,
  Rows,
} from '@yaks/ui/parts'
import { type Choice, type Fund, money, type Rates, totalOf } from './giving.ts'
import { labeled, said } from '@yaks/dashboard/page-parts'
import { perUnit } from '@yaks/text/money'
import type { PaymentSession } from '@yaks/host/payments'

export type Tally = { gifts: number; cents: number }

let radio = (value: string, label: string, checked: boolean): ReactElement =>
  h(
    Check,
    null,
    h(Check.Input, {
      type: 'radio',
      name: 'frequency',
      value,
      defaultChecked: checked,
    }),
    label,
  )

export let donorForm = (
  fund: Fund,
  eid: string,
  route: string,
  choice: Choice,
  rates: Rates,
  provider: string,
  available: boolean,
  error?: string,
): ReactElement =>
  h(
    Card,
    null,
    error ? h(Notice, { role: 'alert' }, error) : null,
    h(
      Form,
      {
        method: 'post',
        action: route,
        'data-giving': JSON.stringify(rates),
      },
      h(Form.Hidden, { name: 'key', value: choice.key }),
      h(Form.Hidden, { name: 'fund', value: eid }),
      h(
        Form.Field,
        { as: 'fieldset' },
        h(Form.Label, { as: 'legend' }, 'Gift frequency'),
        h(
          Form.Line,
          null,
          radio('once', 'One time', !choice.monthly),
          radio('month', 'Monthly', choice.monthly),
        ),
      ),
      labeled(
        'gift-amount',
        'Amount (USD)',
        h(Field, {
          id: 'gift-amount',
          name: 'amount',
          placeholder: '0.00',
          defaultValue: choice.amount,
          inputMode: 'decimal',
          required: true,
          autoComplete: 'off',
        }),
      ),
      h(
        'div',
        { hidden: true, 'data-amounts': '' },
        fund.amounts.map((amount) =>
          h(Button, {
            type: 'button',
            'data-amount': (amount / 100).toFixed(2),
          }, money(amount))
        ),
      ),
      h(
        Form.Field,
        null,
        h(
          Check,
          null,
          h(Check.Input, {
            type: 'checkbox',
            name: 'cover',
            defaultChecked: choice.cover,
          }),
          'Cover estimated payment fees',
        ),
      ),
      h(
        'output',
        { 'aria-live': 'polite', 'data-gift-total': '' },
        totalOf(choice, rates),
      ),
      h(
        Form.Actions,
        null,
        h(Button, {
          type: 'submit',
          name: 'act',
          value: 'review',
          disabled: !available,
          'aria-describedby': 'gift-payment-hint',
        }, 'Review gift'),
      ),
      h(
        Form.Hint,
        { id: 'gift-payment-hint' },
        `Pay through ${provider} with a card, Apple Pay, or Google Pay where available.`,
      ),
    ),
  )

export let reviewForm = (
  route: string,
  eid: string,
  choice: Choice,
  total: number,
  covered: number,
  provider: string,
  embedded: boolean,
): ReactElement =>
  h(
    Card,
    null,
    h(
      'p',
      null,
      h(
        'strong',
        null,
        choice.monthly ? perUnit(money(total), 'month') : money(total),
      ),
      covered ? ` including ${money(covered)} to cover estimated fees.` : null,
    ),
    h(
      Form,
      { method: 'post', action: route },
      h(Form.Hidden, { name: 'fund', value: eid }),
      h(Form.Hidden, { name: 'key', value: choice.key }),
      h(Form.Hidden, { name: 'amount', value: choice.amount }),
      h(Form.Hidden, {
        name: 'frequency',
        value: choice.monthly ? 'month' : 'once',
      }),
      h(Form.Hidden, { name: 'priced', value: total }),
      choice.cover ? h(Form.Hidden, { name: 'cover', value: 'on' }) : null,
      h(
        Form.Actions,
        null,
        h(
          Button,
          { type: 'submit', value: 'checkout', name: 'act' },
          embedded ? 'Continue to payment' : `Continue to ${provider}`,
        ),
        h('a', { href: `${route}?fund=${eid}` }, 'Edit gift'),
      ),
    ),
  )

export let paymentForm = (
  edit: string,
  done: string,
  choice: Choice,
  total: number,
  checkout: PaymentSession,
): ReactElement =>
  h(
    Card,
    null,
    h(
      'p',
      null,
      h(
        'strong',
        null,
        choice.monthly ? perUnit(money(total), 'month') : money(total),
      ),
    ),
    h(
      Form,
      {
        method: 'post',
        'data-payment': JSON.stringify(checkout),
        'data-payment-done': done,
      },
      h('div', { 'data-wallets': '', hidden: true }),
      labeled(
        'gift-name',
        'Name',
        h(Field, {
          id: 'gift-name',
          name: 'name',
          placeholder: '',
          autoComplete: 'name',
          required: true,
        }),
      ),
      labeled(
        'gift-email',
        'Email for your receipt',
        h(Field, {
          id: 'gift-email',
          name: 'email',
          type: 'email',
          placeholder: '',
          autoComplete: 'email',
          required: true,
        }),
      ),
      h('div', { 'data-payment-element': '' }),
      h(
        Notice,
        { role: 'status', 'data-payment-status': '' },
        'Loading payment details…',
      ),
      h(
        Form.Actions,
        null,
        h(
          Button,
          { type: 'submit', mod: 'go', disabled: true },
          choice.monthly ? 'Start monthly gift' : 'Donate',
        ),
        h('a', { href: edit }, 'Edit gift'),
      ),
      h(
        'noscript',
        null,
        'Enable JavaScript to enter payment details securely.',
      ),
    ),
  )

let fundForm = (
  fund: Fund | null,
  eid: string,
  app: string,
  manage: string,
  issue?: FundIssue,
): ReactElement => {
  let id = (name: string) => `fund-${app}-${eid || 'new'}-${name}`
  let draft = issue?.body
  return h(
    Form,
    { method: 'post', action: manage },
    h(Form.Hidden, { name: 'fund', value: eid }),
    app ? h(Form.Hidden, { name: 'app', value: app }) : null,
    labeled(
      id('title'),
      'Fund name',
      h(Field, {
        id: id('title'),
        name: 'title',
        placeholder: '',
        defaultValue: draft?.get('title') ?? fund?.title ?? '',
        required: true,
        maxLength: 120,
      }),
    ),
    labeled(
      id('holder'),
      'Recipient’s legal name',
      h(Field, {
        id: id('holder'),
        name: 'holder',
        placeholder: '',
        defaultValue: draft?.get('holder') ?? fund?.holder ?? '',
        required: true,
        maxLength: 120,
      }),
    ),
    h(
      Form.Field,
      null,
      h(Form.Label, { htmlFor: id('amounts') }, 'Suggested amounts'),
      h(Field, {
        id: id('amounts'),
        'aria-describedby': id('amounts-hint'),
        name: 'amounts',
        placeholder: '25, 50, 100',
        defaultValue: draft?.get('amounts') ??
          (fund?.amounts.map((n) => n / 100).join(', ') || '25, 50, 100'),
        required: true,
      }),
      h(
        Form.Hint,
        { id: id('amounts-hint') },
        'Enter USD amounts separated by commas.',
      ),
    ),
    labeled(
      id('statement'),
      'Receipt statement',
      h(Field, {
        id: id('statement'),
        name: 'statement',
        placeholder: '',
        defaultValue: draft?.get('statement') ?? fund?.statement ?? '',
        lines: true,
        maxLength: 400,
      }),
    ),
    h(Button, { type: 'submit', name: 'act', value: 'save' }, 'Save fund'),
    issue ? said(issue.words, true) : null,
  )
}

export type FundSummary = {
  fund: Fund
  eid: string
  app: string
  appTitle?: string
  link: string
  gifts: number
  testGifts: number
}

export type FundIssue = { body: URLSearchParams; words: string }

let giftCount = (n: number, label: string) =>
  `${n.toLocaleString('en-US')} ${label}${n == 1 ? '' : 's'}`

let fundRow = (
  row: FundSummary,
  manage: string,
  canLive: boolean,
  issue?: FundIssue,
): ReactElement => {
  let { fund, eid, app, appTitle, link, gifts, testGifts } = row
  let switchTo = fund.test ? 'Live' : 'Test'
  let give = new URL(link)
  let saving = issue?.body.get('act') == 'save' ? issue : undefined
  give.searchParams.set('fund', eid)
  return h(
    Rows.Item,
    { as: 'li', key: `${app}/${eid}` },
    h(
      Rows.Main,
      null,
      h(Rows.Name, null, fund.title),
      h(
        Rows.Meta,
        null,
        [
          fund.autoLive
            ? fund.test
              ? 'Test until the shared account is live'
              : 'Live on the shared account'
            : fund.test
            ? 'Test'
            : 'Live',
          appTitle && `Used in ${appTitle}`,
          giftCount(gifts, 'gift'),
          testGifts ? giftCount(testGifts, 'test gift') : null,
        ].filter(Boolean).join(' · '),
      ),
    ),
    h(
      Rows.Actions,
      null,
      h(
        Form,
        { method: 'post', action: manage },
        h(Form.Hidden, { name: 'act', value: 'mode' }),
        h(Form.Hidden, { name: 'app', value: app }),
        h(Form.Hidden, { name: 'fund', value: eid }),
        h(
          Button,
          {
            type: 'submit',
            name: 'mode',
            value: switchTo.toLowerCase(),
            disabled: fund.test && !canLive,
            'aria-label': `Switch ${fund.title} to ${switchTo}`,
          },
          `Switch to ${switchTo}`,
        ),
        issue?.body.get('act') == 'mode'
          ? said(issue.words, true, 'end')
          : null,
      ),
    ),
    h(
      Rows.Detail,
      { mod: 'plain' },
      h(
        More,
        { open: !!saving },
        h(More.Summary, null, 'Fund settings'),
        h(
          More.Body,
          null,
          h('p', null, h('a', { href: give.href }, 'Open giving page')),
          fundForm(fund, eid, app, manage, saving),
        ),
      ),
    ),
  )
}

export let fundsView = (
  rows: FundSummary[],
  manage: string,
  canLive: boolean,
  addOpen: boolean,
  issue?: FundIssue,
): ReactElement =>
  h(
    Card,
    null,
    rows.length
      ? h(
        Rows,
        { as: 'ul', mod: 'ruled' },
        rows.map((row) =>
          fundRow(
            row,
            manage,
            canLive,
            issue?.body.get('fund') == row.eid ? issue : undefined,
          )
        ),
      )
      : h('p', null, 'No donation funds yet.'),
    h(
      More,
      { open: addOpen },
      h(More.Summary, null, 'Add a fund'),
      h(
        More.Body,
        null,
        fundForm(null, '', '', manage, addOpen ? issue : undefined),
      ),
    ),
  )

export let totalsView = (
  action: URL,
  year: number,
  today: number,
  live: Tally,
  test: Tally,
  error?: string,
): ReactElement =>
  h(
    Card,
    { title: 'Giving totals' },
    h(
      Form,
      { method: 'get', action: action.pathname + action.hash },
      [...action.searchParams].map(([name, value]) =>
        h(Form.Hidden, { key: name, name, value })
      ),
      labeled(
        'giving-year',
        'Calendar year (UTC)',
        h(Field, {
          id: 'giving-year',
          name: 'year',
          placeholder: '',
          type: 'number',
          min: 2020,
          max: today,
          defaultValue: String(year),
          required: true,
        }),
      ),
      h(Button, { type: 'submit' }, 'Show totals'),
    ),
    h('p', null, `${live.gifts} gifts · ${money(live.cents)} received`),
    h('p', null, `${test.gifts} test gifts · ${money(test.cents)} simulated`),
    year < today
      ? h(
        Form,
        {
          method: 'post',
          action: action.pathname + action.search + action.hash,
        },
        h(Form.Hidden, { name: 'year', value: year }),
        h(
          Button,
          { type: 'submit', name: 'act', value: 'statements' },
          'Email year-end statements',
        ),
        error ? said(error, true) : null,
      )
      : h(
        Form.Hint,
        null,
        'Year-end statements are available after the calendar year ends.',
      ),
    error && year >= today ? h(ErrorNotice, null, error) : null,
  )
