/**
 * Your account (`/manage/account`), which the foot of yaks.app's sidebar
 * opens: the person's own pages, Help and Sign out.
 *
 * @module
 */
import { createElement as h, type ReactNode as Kids } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Form } from '@yaks/ui/Form'
import { Icon } from '@yaks/ui/Icon'
import { Rows } from '@yaks/ui/Rows'
import { NAMES } from '@yaks/ui/navigate'
import { type Host, url } from '@yaks/platform/host'
import { icons } from '@yaks/platform/icons'
import { INVITE_PANE } from '@yaks/platform/invite-view'
import { LOGOUT, managePath, viewTitles } from '@yaks/platform/routes'
import { helpAt } from '@yaks/platform/side-tree'

let pages = [
  ['profile', icons.user, 'Name, passkeys and browsers'],
  ['friends', icons['users-round'], 'Friends and visibility'],
  ['invite', icons.gift, 'Share a referral link'],
  ['agents', icons.bot, 'Connected assistants'],
  ['shared', icons['share-2'], 'Apps from other spaces'],
] as const

/** Help and Sign out, at the foot of a person's account. */
export let accountTools = (env: Host): Kids =>
  h(
    'div',
    { key: 'account', className: 'Account_Tools' },
    h(
      Button,
      { mod: 'quiet', href: helpAt(env), target: '_blank' },
      h(Icon, { of: icons['circle-question-mark'] }),
      'Help',
    ),
    h(
      Form,
      { method: 'post', action: url(env, LOGOUT) },
      h(
        Button,
        { type: 'submit', mod: 'quiet' },
        h(Icon, { of: icons['log-out'] }),
        'Sign out',
      ),
    ),
  )

/** The page's content. */
export let accountPage = (env: Host): Kids => [
  h(
    Card,
    { key: 'pages' },
    h(
      Rows,
      { as: 'ul' },
      pages.map(([view, icon, about]) =>
        h(
          Rows.Item,
          { as: 'li', key: view },
          h(Rows.Mark, { as: 'span' }, h(Icon, { of: icon })),
          h(
            Rows.Main,
            null,
            h(
              Rows.Name,
              null,
              h(Rows.Open, {
                href: managePath(view),
                // The invite opens in its pane, over this page.
                ...view == 'invite'
                  ? { 'aria-controls': INVITE_PANE }
                  : { [NAMES]: viewTitles[view] },
              }, viewTitles[view]),
            ),
            h(Rows.Meta, null, about),
          ),
        )
      ),
    ),
  ),
  accountTools(env),
]
