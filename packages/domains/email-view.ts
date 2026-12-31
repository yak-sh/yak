/**
 * A domain's email choices as a person meets them, on its Domains row and in
 * its step in Finish setting up: sending from it and receiving at it, each
 * with what it does, how it stands and its own button. A press is a form
 * marked `EMAIL`, holding `email_domain`, `use` and `on`.
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Form } from '@yaks/ui/Form'
import { Notice } from '@yaks/ui/Notice'
import { Rows } from '@yaks/ui/Rows'
import { State } from '@yaks/ui/State'
import type { MailUse } from './setup.ts'

/** The mark on the form that turns one choice on or off. */
export let EMAIL = 'data-domain-email-use'

let titled = (u: MailUse) =>
  u.use == 'send' ? `Send from ${u.at}` : `Receive at ${u.at}`

let standing = (u: MailUse): [tone: string | undefined, words: string] =>
  !u.on
    ? [undefined, 'Off']
    : u.waiting
    ? ['caution', 'On, waiting for its records']
    : ['positive', 'On']

/** The choices of `email` for the domain `name`, and what came of the last
 * press. `action` is where the form posts. */
export let emailChoices = (
  { name, email, action, note }: {
    name: string
    email: MailUse[]
    action?: string
    note?: { words: string; refused?: boolean }
  },
): ReactNode =>
  h(
    Fragment,
    null,
    h(
      Rows,
      { as: 'ul', 'data-domain-email': name },
      email.map((u) => {
        let [mod, words] = standing(u)
        return h(
          Rows.Item,
          { as: 'li', key: u.use },
          h(
            Rows.Main,
            null,
            h(Rows.Name, { mod: 'wrap' }, titled(u)),
            h(State, { mod }, words),
            h(Rows.Meta, { mod: 'wrap' }, u.blocked ?? u.does),
          ),
          u.blocked ? null : h(
            Rows.Actions,
            null,
            h(
              Rows.Form,
              { method: 'post', action, [EMAIL]: u.use },
              h(Form.Hidden, { name: 'email_domain', value: name }),
              h(Form.Hidden, { name: 'use', value: u.use }),
              h(Form.Hidden, { name: 'on', value: String(!u.on) }),
              h(Button, {
                type: 'submit',
                'aria-label': `${titled(u)}: turn ${u.on ? 'off' : 'on'}`,
              }, u.on ? 'Turn off' : 'Turn on'),
            ),
          ),
        )
      }),
    ),
    h(Notice, {
      role: 'status',
      'data-domain-message': '',
      hidden: !note,
      mod: note?.refused ? 'negative' : undefined,
    }, note?.words),
  )
