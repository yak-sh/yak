/**
 * A person's invite link, ready to copy, share or show as a QR code. The
 * sidecar draws it when the gift tab opens and keeps it current
 * (./invite-binding.ts).
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Dock } from '@yaks/ui/Dock'
import { Icon } from '@yaks/ui/Icon'
import { Loading } from '@yaks/ui/Loading'
import { item, pane, Sidecar } from '@yaks/ui/Sidecar'
// @ts-types="@yaks/ui/lucide"
import gift from 'lucide/dist/esm/icons/gift.mjs'
import type { Invitation } from './account-rows.ts'
import { copyable } from './page-parts.ts'
import { STARTER } from './plans.ts'
import { qr } from './qr.ts'

let reward = 'A free month for each friend'

/** The link and what a friend gets for using it. */
export let inviteView = ({ link }: Pick<Invitation, 'link'>): ReactNode =>
  h(
    Fragment,
    null,
    h('h2', { className: 'Invite_Title' }, reward),
    h(
      'p',
      { className: 'Invite_Benefit' },
      `Friends get a free space and $${STARTER} to build apps. Their first app earns you a free month of the Plus plan.`,
    ),
    h(
      'div',
      { className: 'Invite_Link' },
      copyable(link, 'invite link'),
      h(Button, {
        type: 'button',
        className: 'Invite_Share',
        hidden: true,
        'data-share': link,
      }, 'Share'),
    ),
    h(
      'figure',
      { className: 'Invite_Scan' },
      h('a', {
        className: 'Invite_Code',
        href: link,
        dangerouslySetInnerHTML: {
          __html: qr(link, 'QR code for the invite link'),
        },
      }),
      h('figcaption', null, 'Have a friend scan this.'),
    ),
  )

/** The sidecar's tab and pane the invite is drawn in. */
export let INVITE_TAB = 'invite'

/** The invite pane's element. */
export let INVITE_PANE = pane(INVITE_TAB)

/** Where the invite is drawn. */
export let INVITE_BODY = 'data-invite-view'

/** The gift tab opens the invite. An app supplies the pane it shares with
 * Friends because one frame holds both. */
export let inviteTab = (pane?: string) =>
  item({
    name: INVITE_TAB,
    label: 'Invite a friend',
    face: h(Icon, { of: gift }),
    pane,
  })

/** The sidecar's invite pane before its first open. */
export let invitePane = () =>
  h(
    Sidecar.Pane,
    {
      id: INVITE_PANE,
      role: 'tabpanel',
      hidden: true,
      'aria-label': 'Invite a friend',
      'data-pane': INVITE_TAB,
    },
    h(
      Dock.Body,
      { [INVITE_BODY]: '' },
      h(Loading, null, 'Finding your invite…'),
    ),
  )
