/**
 * The Invite page (Your account), drawn from the person's invite
 * (./account-rows.ts `invitePage`) and their spaces (./side-rows.ts): their
 * own link, to copy or share with a friend who is not in the room, and their
 * own QR code, shown to a friend on their phone, so it is large. Scanning it
 * opens a text to yaks.app with the words written, or, under Email, a letter
 * to the sign-up address; sending is signing up, so what sending agrees to is
 * said beside the code, where the friend reads it. The two ways are radios,
 * which switch with no script. Under them, how many signed up and built,
 * which moves as they do. The server draws it for the first paint, and the
 * browser draws it again as the rows move (./invite-browser.ts), showing the
 * copy button and, where the browser can share, the share button.
 *
 * The side-car's gift tab opens the same invite in a pane of its own, under
 * a box for a friend's email: adding a friend and inviting one are one act.
 * Someone on yaks.app is asked to be a friend at once; anybody else is sent
 * the invite, and is asked when they sign up with it. The friends list's Add
 * a friend opens this pane too (./friends-dock-view.ts).
 *
 * @module
 */
import { createElement as h, type ReactNode as Kids } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Composer } from '@yaks/ui/Composer'
import { Dock } from '@yaks/ui/Dock'
import { Form } from '@yaks/ui/Form'
import { Icon } from '@yaks/ui/Icon'
import { Loading } from '@yaks/ui/Loading'
import { item, pane, Sidecar } from '@yaks/ui/Sidecar'
import { TabSet } from '@yaks/ui/Tabs'
// @ts-types="@yaks/ui/lucide"
import gift from 'lucide/dist/esm/icons/gift.mjs'
import type { Invitation } from './account-rows.ts'
import { url } from './host.ts'
import { copyable, heading, said } from './page-parts.ts'
import { STARTER } from './plans.ts'
import { qr } from './qr.ts'
import type { Picked } from './side-rows.ts'

/** What the Invite page says about itself beside the rows: whose it is,
 * the zone yaks.app answers under, and what its ways' ids start with, so the
 * side-car's copy and the page's never share one. */
export type InviteView = { person: string; apex: string; ids?: string }

/** The Invite page: the person's `invite`, and the space of their own that
 * each friend's free month goes to, from their `spaces`. */
export let inviteView = (
  view: InviteView,
  invite: Invitation,
  spaces: Picked[],
): Kids[] => {
  let id = view.ids ?? 'way'
  let own = spaces.find((s) => s.own)
  let space = own ? own.title || own.slug : 'your space'
  let env = { APEX: view.apex }
  let terms = [
    h('a', { href: url(env, '/terms') }, 'Terms'),
    ' · ',
    h('a', { href: url(env, '/privacy') }, 'Privacy'),
  ]
  let ways = [
    ...invite.text
      ? [{
        key: 'text',
        tab: 'Text',
        link: invite.text,
        label: 'QR code that opens a text to sign up for yaks.app',
        agree: 'Sending it signs you up for yaks.app and agrees to texts ' +
          "from yaks.app: your Operator's answers, and its alerts about " +
          'your space and the apps you build. Message frequency varies. Msg & data rates may apply. Reply STOP to ' +
          'stop, HELP for help. US numbers only.',
      }]
      : [],
    {
      key: 'email',
      tab: 'Email',
      link: invite.mail,
      label: 'QR code that opens an email to sign up for yaks.app',
      agree:
        `Sending it to ${invite.address} signs you up for yaks.app, and the answer comes by email.`,
    },
  ]
  return [
    h(
      'p',
      { className: 'Invite_Head' },
      `Send a friend your link, or show them your code. They get their own space, free, with $${STARTER} of building credit.`,
    ),
    h(
      Card,
      { className: 'Invite_Link' },
      heading('Your invite link'),
      copyable(invite.link, 'your invite link'),
      h(Button, {
        type: 'button',
        className: 'Invite_Share',
        hidden: true,
        'data-share': invite.link,
      }, 'Share'),
    ),
    invite.share
      ? h(
        Card,
        { className: 'Invite_Link Invite_Public' },
        heading('Your yaks.app share link'),
        copyable(invite.share, 'your yaks.app share link'),
        h(Button, {
          type: 'button',
          className: 'Invite_Share',
          hidden: true,
          'data-share': invite.share,
        }, 'Share'),
      )
      : null,
    h(
      TabSet,
      { className: 'Invite' },
      h(TabSet.Legend, null, 'Sign up by'),
      ways.map((w, i) =>
        h(
          TabSet.Item,
          { key: w.key },
          h(TabSet.Input, {
            type: 'radio',
            name: id,
            id: `${id}-${w.key}`,
            value: w.key,
            checked: !i,
          }),
          h(TabSet.Tab, { for: `${id}-${w.key}` }, w.tab),
          h(
            TabSet.Panel,
            { as: Card, className: 'Invite_Way' },
            h(
              'p',
              { className: 'Invite_Lead' },
              'Scan to sign up for yaks.app',
            ),
            h('a', {
              className: 'Invite_Code',
              href: w.link,
              dangerouslySetInnerHTML: { __html: qr(w.link, w.label) },
            }),
            h('p', { className: 'Invite_Words' }, invite.said),
            h('p', { className: 'Note' }, `${w.agree} `, terms),
          ),
        )
      ),
    ),
    h(
      Card,
      null,
      heading('A free month for each friend'),
      h(
        'p',
        null,
        `Each friend who signs up and builds their first app gives ${space} one more free month of the Plus plan.`,
        invite.joined
          ? ` ${invite.joined} ${
            invite.joined == 1 ? 'person has' : 'people have'
          } signed up through you so far, and ${invite.built} built an app.`
          : '',
      ),
    ),
  ]
}

/** The side-car's tab and pane the invite is drawn in. */
export let INVITE_TAB = 'invite'

/** The invite pane's element. */
export let INVITE_PANE = pane(INVITE_TAB)

/** Where the pane's invite is drawn, holding its `InviteView`. */
export let INVITE_BODY = 'data-invite-view'

/** The gift tab of the side-car's pill, which opens the invite: in its own
 * pane, or in the `pane` it shares with friends (an app's side-car, whose
 * one frame holds both). */
export let inviteTab = (pane?: string) =>
  item({
    name: INVITE_TAB,
    label: 'Add a friend',
    face: h(Icon, { of: gift }),
    pane,
  })

/** The invite pane as a page draws it, shut: the box a friend's email goes
 * in, and under it the invite, coming once the pane first opens
 * (./invite-browser.ts `bindInvitePane`). */
export let invitePane = (view: InviteView) =>
  h(
    Sidecar.Pane,
    {
      id: INVITE_PANE,
      role: 'tabpanel',
      hidden: true,
      'aria-label': 'Add a friend',
      'data-pane': INVITE_TAB,
    },
    h(
      Dock.Body,
      { className: 'Invite_Pane' },
      h(
        Form,
        { className: 'Invite_Ask', 'data-invite-ask': '' },
        h(
          Form.Field,
          null,
          h(Form.Label, { htmlFor: 'invite-email' }, 'Add a friend by email'),
          h(
            Composer,
            null,
            h(Composer.Field, {
              id: 'invite-email',
              name: 'email',
              type: 'email',
              required: true,
              autocomplete: 'off',
              spellcheck: 'false',
              placeholder: 'Their email',
              'aria-describedby': 'invite-email-hint',
            }),
            h(Composer.Send, { type: 'submit' }, 'Add'),
          ),
          h(
            Form.Hint,
            { id: 'invite-email-hint' },
            'Someone on yaks.app is asked to be your friend. Anybody else, send your invite below: they are asked when they sign up with it.',
          ),
        ),
        said(),
      ),
      h(
        'div',
        { [INVITE_BODY]: JSON.stringify({ ...view, ids: 'sidecar-way' }) },
        h(Loading, null, 'Finding your invite…'),
      ),
    ),
  )
