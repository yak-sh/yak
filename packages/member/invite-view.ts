/**
 * A person's invite pane. The composer remains mounted while the link,
 * Copy, Share and QR code follow the page graph (./invite-binding.ts).
 *
 * @module
 */
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Button } from '@yaks/ui/Button'
import { Composer } from '@yaks/ui/Composer'
import { Copy } from '@yaks/ui/Copy'
import { Dock } from '@yaks/ui/Dock'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Icon } from '@yaks/ui/Icon'
import { Loading } from '@yaks/ui/Loading'
import { Notice } from '@yaks/ui/Notice'
import { item, Sidecar } from '@yaks/ui/Sidecar'
// @ts-types="@yaks/ui/lucide"
import gift from 'lucide/dist/esm/icons/gift.mjs'
import { STARTER } from '@yaks/platform/plans'
import { qr } from '@yaks/dashboard/qr'
import type { El } from '@yaks/ui/parts'
import { INVITE_PANE, INVITE_TAB } from '@yaks/dashboard/site-nav'

type Link = { link: string; share?: boolean }

/** An invite's link with Copy, and Share where the browser can; `text` is
 * said with it. */
export let inviteLink = (
  { link, share, text }: Link & { text?: string },
): El =>
  h(
    Fragment,
    null,
    h(
      'div',
      { className: 'Invite_Link' },
      h(Copy, { what: 'invite link' }, link),
      share
        ? h(Button, {
          type: 'button',
          className: 'Invite_Share',
          'data-share': link,
          'data-share-text': text,
        }, 'Share')
        : null,
    ),
    h(ErrorNotice, null),
  )

/** An invite's link as a QR code to scan. */
export let inviteScan = (link: string, says: string): El =>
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
    h('figcaption', null, says),
  )

/** The link and what a friend gets for using it. */
export let inviteView = ({ link, share }: Link): ReactNode =>
  h(
    Fragment,
    null,
    inviteLink({ link, share }),
    h(
      'p',
      { className: 'Invite_Benefit' },
      `Friends get a free space and $${STARTER} to build apps. Their first app earns you a free month of the Plus plan, and the months add up. If you already pay monthly or yearly, each one moves your next charge a month later.`,
    ),
    inviteScan(link, 'Have a friend scan this.'),
  )

/** Where the invite is drawn. */
export let INVITE_BODY = 'data-invite-view'

/** The gift tab opens the invite. An app supplies the pane it shares with
 * Friends because one frame holds both. */
export let inviteTab = (pane?: string): El =>
  item({
    name: INVITE_TAB,
    label: 'Invite a friend',
    face: h(Icon, { of: gift }),
    pane,
  })

/** The invite pane, with its link when known. */
export let invitePane = (
  invite?: Link,
): ReactElement<Record<string, unknown>> =>
  h(
    Sidecar.Pane,
    {
      id: INVITE_PANE,
      role: 'tabpanel',
      hidden: !invite,
      'aria-label': 'Invite a friend',
      'data-pane': INVITE_TAB,
      'data-first-field': '[name=contact]',
    },
    h(Sidecar.Head, { title: 'Invite a friend' }),
    h(
      Dock.Body,
      null,
      h(
        Composer,
        { as: 'form', 'data-friend-ask': '' },
        h(Composer.Field, {
          'aria-label': 'Email or phone number',
          name: 'contact',
          required: true,
          autoCapitalize: 'none',
          autoComplete: 'off',
          spellCheck: false,
          placeholder: 'Email or phone number',
        }),
        h(Composer.Send, { type: 'submit' }, 'Send'),
        h(Notice, { role: 'status', 'data-said': '' }),
        h(ErrorNotice, null),
        h('a', { 'data-invite-draft': '', hidden: true, target: '_top' }),
      ),
      h(
        'div',
        { className: 'Invite_Details', [INVITE_BODY]: '' },
        invite ? inviteView(invite) : h(Loading, null, 'Finding your invite…'),
      ),
    ),
  )
