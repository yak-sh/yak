import { createElement as h, type ReactElement } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { browserLoginAnchor } from './managed-browser-sites.ts'
import { More } from '@yaks/ui/More'

export let browserLoginView = (
  space: string,
  connection?: { eid: string; title: string },
): ReactElement => {
  let contents = [
    h(
      Card.Sub,
      null,
      connection
        ? 'Choose which agent can sign in with your saved sign-in details.'
        : 'Give a connected agent access to the disposable browser pilot. The vault fills the password for you.',
    ),
    h(
      Form,
      { method: 'post', autocomplete: 'off' },
      h(
        'label',
        null,
        'Agent',
        h(
          'select',
          { name: 'agent', required: true, disabled: true },
          h('option', { value: '' }, 'Loading connected agents…'),
        ),
      ),
      !connection && h(
        'label',
        null,
        'Pilot username',
        h(Field, {
          name: 'username',
          placeholder: 'Username',
          autoComplete: 'off',
          maxLength: 256,
          required: true,
        }),
      ),
      !connection && h(
        'label',
        null,
        'Pilot password',
        h(Field, {
          name: 'password',
          placeholder: 'Password',
          type: 'password',
          autoComplete: 'off',
          maxLength: 512,
          required: true,
        }),
      ),
      h(
        'label',
        null,
        h('input', { name: 'remember', type: 'checkbox' }),
        ' Remember sign-in',
      ),
      h(
        Form.Actions,
        null,
        h(Button, { type: 'submit', disabled: true }, 'Grant access'),
      ),
    ),
    h(
      Form.Actions,
      { hidden: true, 'data-browser-login-actions': '' },
      h(Button, {
        type: 'button',
        'data-browser-login-act': 'forget',
        mod: 'quiet',
      }, 'Forget sign-in'),
      h(Button, {
        type: 'button',
        'data-browser-login-act': 'revoke',
        mod: 'quiet',
      }, 'Revoke browser access'),
    ),
    h('p', { role: 'status', 'data-browser-login-status': '' }),
  ]
  let data = {
    id: browserLoginAnchor(connection?.eid),
    'data-browser-login': space,
  }
  return connection
    ? h(
      More,
      { ...data, 'data-browser-connection': connection.eid },
      h(More.Summary, null, `Agent browser access to ${connection.title}`),
      h(More.Body, null, contents),
    )
    : h(Card, data, h(Card.Title, null, 'Browser sign-in'), contents)
}
