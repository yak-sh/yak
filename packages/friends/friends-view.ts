/**
 * The Friends page (Your account): what the person sets about friends,
 * "Show when I'm online", saved as it changes. Their friends and messages
 * are over every page, one press away (./friends-dock-view.ts), which this
 * page opens too. The server draws it from the person's account row
 * (@yaks/dashboard/account-rows), and the browser draws it again as the row moves
 * (./friends-browser.ts).
 *
 * @module
 */
import { createElement as h, type ReactElement } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Form } from '@yaks/ui/Form'
import type { Account } from '@yaks/dashboard/account-rows'
import { fieldsOf, saving } from '@yaks/dashboard/page-parts'
import { managePath } from '@yaks/platform/routes'

import { showing } from '@yaks/dashboard/person-presence-view'
export { presenceSection, showing } from '@yaks/dashboard/person-presence-view'

/** What the Friends page says about itself beside the rows: whose it is. */
export type FriendsView = { person: string }

/** Friends (Your account): where friends are, and "Show when I'm online". */
export let friendsView = (
  _view: FriendsView,
  account: Pick<Account, 'hidden'>,
): ReactElement[] => [
  h(
    Card,
    { title: 'Friends' },
    h(
      Form.Hint,
      { as: 'p' },
      'Your friends and your messages with them are on every page, under the Friends tab at the corner.',
    ),
    h(
      'div',
      null,
      h(
        Button,
        { type: 'button', 'data-dock-open': '' },
        'Open friends',
      ),
    ),
  ),
  saving(
    managePath('friends'),
    h(Card, null, fieldsOf(showing(account.hidden, 'friends'))),
  ),
]
