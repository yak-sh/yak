import { once } from '@yaks/fp'
import { Select } from '@yaks/ui/parts'
/**
 * A space's Operator settings page (`/manage/<space>/operator`), drawn from
 * rows (./operator-settings.ts): what the Operator is called and how it
 * speaks, off its persona; how the person is told things away from the page;
 * the number they agreed to texts at; and their email (./account-rows.ts).
 * What changes only by leaving the page (the voices offered, the numbers to
 * text and call, Discord's servers, where else the Operator works) the page
 * says beside the rows (`OperatorView`). The server draws it for the first
 * paint, and the browser draws it again as the rows move
 * (./operator-settings-browser.ts).
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode as Kids } from 'react'
// @ts-types="@yaks/ui/lucide"
import CheckMark from 'lucide/dist/esm/icons/check.mjs'
// @ts-types="@yaks/ui/lucide"
import MessageSquareOff from 'lucide/dist/esm/icons/message-square-off.mjs'
// @ts-types="@yaks/ui/lucide"
import Plug from 'lucide/dist/esm/icons/plug.mjs'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Check } from '@yaks/ui/Check'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { discord, Icon } from '@yaks/ui/Icon'
import { Time } from '@yaks/ui/Time'
import { NameCard } from '@yaks/persona/ui'
import { type Offer, VoiceCard } from '@yaks/speech/ui'
import {
  byLanguage,
  byLanguageTag,
  inLanguage,
  inTheirLanguage,
} from '@yaks/speech/voices'
import { CONSENT } from './consent.ts'
import { chatPath, enabling } from './routes.ts'
import { labeled, said, section } from './page-parts.ts'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Loading } from '@yaks/ui/Loading'
import type { Alerting, ReadSettings, Texting } from './operator-settings.ts'

// Name and voice usually arrive after paint. Load them with the page
// when linked directly, before the browser follows the fragment.
export let operatorSections = {
  name: section('name', 'Operator name', 'rename', '?settings=full'),
  voice: section('voice', 'Voice', 'speed pace', '?settings=full'),
  alerts: section('alerts', 'Alerts', 'notifications push email'),
  texts: section('texts', 'Texts and calls', 'phone number SMS'),
}

/** A space the Operator also works in, and the role it has there. */
export type Elsewhere = { slug: string; title: string; role: string }

/** An integration a button adds, still in its service's testing mode or not. */
export type Adding = { name: string; testing?: boolean }

/** A chat server the Operator was added to: the rooms it may hear in full,
 * when the platform listed them, and the one it hears. */
export type ChatServer = {
  connection: string
  rooms?: { id: string; eid: string; name: string }[] | null
  title?: string
  away?: boolean
  hears?: string
  own?: boolean
}

/** A chat platform the space's owner adds the Operator to. */
export type ChatOffer = {
  platform: {
    name: string
    title: string
    place?: string
    followsReplies?: boolean
  }
  bot: Adding
  user?: Adding
  kept: boolean
  servers: ChatServer[]
}

/** What the page says beside the rows: whose and which space's it is, its
 * address, the Operator's name until its settings are in, where else it
 * works, how to write and call it, the voices it may speak in, the VAPID key
 * a browser subscribes with (none where notifications are off), and the
 * chat platforms the owner may add it to. */
export type OperatorView = {
  person: string
  space: { eid: string; slug: string }
  at: string
  connections: string
  operator: string
  pa: boolean
  beyond: Elsewhere[]
  address: string
  sub?: string | null
  from?: string
  call?: string
  offer?: Offer
  /** the languages the person reads, the one preferred first (BCP 47 tags):
   * their voices come first, and one of them is picked until they pick */
  languages?: string[]
  key: string | null
  chats: ChatOffer[]
}

/** The rows the page is drawn from. */
export type OperatorRows = {
  settings?: ReadSettings
  alerting: Alerting
  texting: Texting | null
  email: string | null
}

let LIST = once(() => new Intl.ListFormat('en', { type: 'conjunction' }))

let shown = (number: string) =>
  number.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3')

// The form's id names the setting, its fallback post and the card's anchor.
// Changed fields join the page's Save bar.
let setting = (at: string, id: string, card: Kids, status: Kids = null) =>
  h(
    Form,
    {
      id,
      method: 'post',
      action: `${at}?${id}=1`,
      'data-save': id,
    },
    card,
    status,
  )

// One of a few to pick, as a radio: its name in bold, what it means beside
// it, `also` on its input.
type Option = {
  id: string
  name: string
  about: string
  checked: boolean
  also?: Record<string, unknown>
}
let choice = (name: string, o: Option) =>
  h(
    Check,
    null,
    h(Check.Input, {
      type: 'radio',
      name,
      value: o.id,
      ...o.also,
      checked: o.checked,
    }),
    h('span', null, h('b', null, o.name), ' ', h(Check.Note, null, o.about)),
  )

// A field of few to pick one from, its label over them.
let choices = (id: string, label: string, name: string, offers: Option[]) =>
  h(
    Form.Field,
    { role: 'radiogroup', 'aria-labelledby': id },
    h(Form.Label, { id }, label),
    offers.map((o) => choice(name, o)),
  )

/** Where else the Operator works and what it may do there, one sentence for
 * all of it: the spaces it changes things in, then those it only looks at.
 * Each space's owner sets that on its People page; on a person's own space
 * (`pa`) it follows their role in each. */
export let elsewhere = (beyond: Elsewhere[], pa: boolean) => {
  if (!beyond.length) return null
  let named = (rs: Elsewhere[]) =>
    rs.length
      ? LIST().formatToParts(rs.map((_, i) => String(i))).map((part) => {
        let space = rs[Number(part.value)]
        return part.type == 'element' && space
          ? h('a', { href: chatPath(space.slug) }, space.title || space.slug)
          : part.value
      })
      : null
  let changes = named(beyond.filter((r) => r.role != 'viewer'))
  let looks = named(beyond.filter((r) => r.role == 'viewer'))
  return h(
    'p',
    null,
    ...changes && looks
      ? [
        'The Operator can also make changes in ',
        changes,
        ', and look at ',
        looks,
        ' without changing anything.',
      ]
      : changes
      ? ['The Operator can also make changes in ', changes, '.']
      : ['The Operator can also read ', looks, ' with viewer access.'],
    pa
      ? null
      : ' Space owners set Operator access on the People page of each space.',
  )
}

// What the Operator is, where else it works, and how to write it.
let about = (view: OperatorView, operator: string) =>
  h(
    Card,
    null,
    h(
      'p',
      null,
      `${operator} is this space’s Operator. Ask ${operator} for a change in your apps, or send a PDF or a photo. Your space's plan covers its work.`,
    ),
    view.pa
      ? h(
        'p',
        null,
        'This is your own space, so its Operator can also work in your other spaces, with your role in each.',
      )
      : null,
    elsewhere(view.beyond, view.pa),
    h(
      'p',
      null,
      `You can also email ${operator} from any mail app: write to `,
      h('a', { href: `mailto:${view.address}` }, view.address),
      view.sub
        ? ` (or any other name at ${view.sub} that is not an app's, such as clerk@${view.sub})`
        : '',
      ` with what you want changed, and attach a PDF or a photo if you have one. Send it from the email address you sign in with; ${operator} answers by email.`,
    ),
  )

// The voice card's choices, the ones picked now being the settings', where
// offered: a voice the platform's model cannot speak in is not, and the one
// it gave way to is picked. Nobody having picked one, a voice in their
// language is, as their calls speak in. The voices in the person's language
// are listed; the rest fold under "Other languages", grouped by language. The
// one picked is always listed, so a save never changes it unasked.
let voiceOffer = (
  offer: Offer,
  s: ReadSettings,
  languages: readonly string[] = [],
): Offer => {
  let now = offer.voices.find((v) => v.id == offer.setup.voice)
  let picked = offer.voices.some((v) => v.id == s.voice)
    ? s.voice!
    : now && !s.voice
    ? inTheirLanguage(offer.voices, now, languages).id
    : offer.setup.voice
  let ours = new Set(inLanguage(offer.voices, languages).map((v) => v.id))
  let rest = offer.voices.filter((v) => !ours.has(v.id) && v.id != picked)
  return {
    ...offer,
    voices: byLanguage(
      offer.voices.filter((v) => !rest.includes(v)),
      languages,
    ),
    others: byLanguageTag(rest).map(([language, voices]) => ({
      language,
      voices,
    })),
    setup: { voice: picked, pace: s.voice_speed ?? offer.setup.pace },
  }
}

/** Where a person chooses how their Operators tell them something away from
 * the page: the way an alert goes now is checked where they have not chosen.
 * Browser notifications are offered where yaks.app has a VAPID key (`key`),
 * which the page's script subscribes this browser with before the choice is
 * saved. */
export let alertsCard = (
  at: string,
  alerting: Alerting,
  texting: Texting | null,
  email: string | null,
  key: string | null,
) => {
  let current = alerting.channel ?? alerting.by
  let n = alerting.browsers
  let offers: Omit<Option, 'checked'>[] = [
    ...key
      ? [{
        id: 'push',
        name: 'Browser notification',
        about: n
          ? `on the ${n == 1 ? 'browser' : `${n} browsers`} you allowed`
          : 'on devices where you allow notifications',
        also: { 'data-push': key },
      }]
      : [],
    {
      id: 'text',
      name: 'Text',
      about: texting
        ? `to ${shown(texting.number)}`
        : 'once you agree to texts below; until then, by email',
    },
    {
      id: 'email',
      name: 'Email',
      about: email
        ? `to ${email}`
        : 'once you give an address; until then, by text',
    },
    { id: 'updates', name: 'Only in Updates', about: 'nothing sent' },
  ]
  return setting(
    at,
    operatorSections.alerts.id,
    h(
      Card,
      { title: operatorSections.alerts.title },
      h(
        'p',
        null,
        'Choose how your Operator reaches you outside chat about finished work, requests for your attention, or news you asked to receive. The Operator also posts alerts in Updates.',
      ),
      choices(
        'alerts-channel',
        'Tell me by',
        'channel',
        offers.map((o) => ({ ...o, checked: o.id == current })),
      ),
      alerting.channel == 'push' && alerting.lastLoss &&
        h(
          'p',
          null,
          'A browser notification subscription ended ',
          h(Time, { at: alerting.lastLoss }),
          '.',
        ),
      alerting.channel == 'push' && alerting.by != 'push' &&
        h(
          'p',
          null,
          alerting.by == 'updates'
            ? 'Browser notifications are disconnected. New alerts appear in Updates.'
            : `Browser notifications are disconnected. Alerts are going by ${
              alerting.by == 'text' ? 'text' : 'email'
            } for now.`,
        ),
      key &&
        h(
          Card.Actions,
          { hidden: true, 'data-push-device': '' },
          h('span', { 'data-push-status': '', role: 'status' }),
          h(Button, { type: 'button', 'data-push-connect': '' }),
          h(ErrorNotice, null),
        ),
    ),
  )
}

// The texts' terms, their addresses links to yaks.app's own pages.
let TERMS = /https:\/\/yaks\.app\/(terms|privacy)/g
let terms = (said: string) =>
  said.split(TERMS).map((part, i) =>
    i % 2 ? h('a', { href: `/${part}` }, `yaks.app/${part}`) : part
  )

// The number to text and the words agreed to with it.
let agreeing = (label: string) => [
  labeled(
    'texts-number',
    label,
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
    { style: { alignItems: 'flex-start' } },
    h(Check.Input, { type: 'checkbox', name: 'agreed', value: 'yes' }),
    h('span', null, terms(CONSENT)),
  ),
  labeled(
    'texts-code',
    'Verification code',
    h(Field, {
      id: 'texts-code',
      placeholder: '6 digits from your text',
      name: 'code',
      inputmode: 'numeric',
      autocomplete: 'one-time-code',
      pattern: '[0-9]{6}',
      maxlength: 6,
    }),
  ),
  h(
    'p',
    null,
    'Save to receive a code, then enter it and save again to confirm a new number.',
  ),
]

// These actions share one row that wraps on a narrow card.
let textsActions = () =>
  h(
    Card.Actions,
    null,
    h(
      Button,
      {
        type: 'button',
        className: 'DisclosureMark',
        'aria-expanded': 'false',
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

/** Where a person agrees to texts from the Operator, or stops them, and finds
 * the numbers to text and call it at: `from`, the number it texts from, and
 * `call`, the number that answers calls. */
export let textsCard = (
  at: string,
  texting: Texting | null,
  from?: string,
  call?: string,
) =>
  setting(
    at,
    operatorSections.texts.id,
    h(
      Card,
      { title: operatorSections.texts.title },
      h(
        'p',
        null,
        'Text your Operator about anything, and it answers by text; call it, and it answers by voice. It also texts you its alerts, unless you choose another way for them above, and apps you build can text you reminders. You can still use chat and email.',
      ),
      from || call
        ? h(
          'p',
          null,
          from === call
            ? [h('a', { href: `sms:${from}` }, 'Text'), ' or call ']
            : from
            ? ['Text ', h('a', { href: `sms:${from}` }, shown(from))]
            : null,
          from && call && from !== call ? ' or call ' : !from ? 'Call ' : null,
          call ? h('a', { href: `tel:${call}` }, shown(call)) : null,
          texting
            ? ' to contact your Operator.'
            : ' from the mobile number you agree to texts at below to contact your Operator.',
        )
        : null,
      texting
        ? h(
          'p',
          null,
          'Texts go to ',
          h('b', null, shown(texting.number)),
          from
            ? ''
            : '; to text your Operator, reply to the number your welcome text came from',
          '. You agreed ',
          h(Time, { at: texting.at }),
          '.',
        )
        : null,
      texting
        ? h(
          Form,
          { as: 'div', id: 'texts-change', hidden: true },
          agreeing('Change your mobile number'),
        )
        : agreeing('Mobile number'),
      texting ? textsActions() : null,
      said('', false, 'reserved'),
    ),
  )

/** Where the space's owner adds the Operator to a chat platform: yaks.app's
 * own bot added to a server they manage, and their own account there linked,
 * so it knows them. Each button posts to the connections page, which sends
 * them straight to the platform to choose and back here after; one still in
 * its service's testing mode is named there. For each server it was added to,
 * they choose the room it hears in full, posted here (`at`). */
export let chatCard = (
  at: string,
  connections: string,
  operator: string,
  offers: ChatOffer[],
) =>
  offers.map(({ platform, bot, user, kept, servers }) => {
    let place = platform.place ?? 'server'
    let mark = platform.name == 'discord' ? discord : Plug
    let connected = servers.some((s) => !s.away)
    let adding = (i: Adding, label: string) =>
      h(
        Form,
        {
          method: 'post',
          action: enabling(connections, i.testing ? [i.name] : []),
        },
        h(Form.Hidden, { name: 'do', value: 'add' }),
        h(Form.Hidden, { name: 'integration', value: i.name }),
        h(Form.Hidden, { name: 'back', value: at }),
        h(Button, { type: 'submit' }, h(Icon, { of: mark }), label),
      )
    let hearing = (s: ChatServer, i: number) => {
      if (s.rooms === undefined) {
        return h('p', null, s.title ? `Connected to ${s.title}.` : 'Connected.')
      }
      let id = `chat-room-${i}`
      // A server the bot was removed from, or never joined: it is added
      // again, which keeps this connection.
      if (s.away) {
        return h(
          Form,
          { as: 'div' },
          h(
            'p',
            null,
            s.own
              ? `Your own ${platform.title} bot is no longer in this server. Add it again from the ${platform.title} Developer Portal.`
              : `${operator} is no longer in this ${platform.title} server. Add it again to choose its channel.`,
          ),
          !s.own && kept
            ? h(
              Card.Actions,
              null,
              adding(bot, `Add to ${platform.title} again`),
            )
            : null,
        )
      }
      return h(
        Form,
        { method: 'post', action: `${at}?chat=1` },
        h(Form.Hidden, { name: 'connection', value: s.connection }),
        s.rooms
          ? labeled(
            id,
            s.own
              ? `The channel ${operator} hears in full through your own ${platform.title} bot`
              : `The ${platform.title} channel ${operator} hears in full`,
            h(
              Select,
              { id, name: 'room' },
              h(
                'option',
                { value: '' },
                'Only messages addressed to the Operator',
              ),
              s.rooms.map((r) =>
                h(
                  'option',
                  { value: r.id, selected: r.eid == s.hears },
                  `#${r.name}`,
                )
              ),
            ),
          )
          : h(
            'p',
            null,
            `${platform.title} did not list this server's channels just now. Reload to try again.`,
          ),
        s.rooms
          ? h(
            Card.Actions,
            null,
            h(Button, { type: 'submit' }, h(Icon, { of: CheckMark }), 'Save'),
          )
          : null,
      )
    }
    return h(
      Card,
      { title: platform.title },
      h(
        'p',
        null,
        `Add ${operator} to a ${platform.title} ${place} you manage. Mention it there, ${
          platform.followsReplies ? 'reply to it, ' : ''
        }or message it directly, and it answers in the same place.`,
      ),
      servers.some((s) => s.rooms != null && !s.away)
        ? h(
          'p',
          null,
          `${operator} reads all messages in the selected channel and answers messages addressed to ${operator}. Channel participants have guest access to the space.`,
        )
        : null,
      servers.map(hearing),
      user && connected
        ? h(
          'p',
          null,
          `Link your ${platform.title} account so ${operator} recognizes your messages. Other ${platform.title} users who message ${operator} have guest access to the space.`,
        )
        : null,
      kept || (user && connected)
        ? h(
          Card.Actions,
          null,
          kept ? adding(bot, `Add to ${platform.title}`) : null,
          user && connected
            ? adding(user, `Connect my ${platform.title} account`)
            : null,
        )
        : null,
    )
  })

/** The Operator settings page: `view`, drawn from `rows`. */
export let operatorSettingsView = (view: OperatorView, rows: OperatorRows) => {
  let { settings } = rows
  let operator = settings?.name || view.operator
  let offer = settings?.offer ?? view.offer
  let { at } = view
  return h(
    Fragment,
    null,
    h(ErrorNotice, { 'data-operator-status': '' }),
    about(view, operator),
    settings
      ? setting(at, operatorSections.name.id, h(NameCard, { name: operator }))
      : h(
        Fragment,
        null,
        h(Loading, { state: 'conversation' }, 'Loading name and voice…'),
        h(
          'noscript',
          null,
          h(
            'a',
            { href: `${at}?settings=full` },
            'Open name and voice settings',
          ),
        ),
      ),
    settings && offer && setting(
      at,
      operatorSections.voice.id,
      h(VoiceCard, {
        name: operator,
        offer: voiceOffer(offer, settings, view.languages),
        sample: (id) => `${at}?sample=${id}`,
      }),
      said('', false, 'reserved'),
    ),
    alertsCard(at, rows.alerting, rows.texting, rows.email, view.key),
    textsCard(at, rows.texting, view.from, view.call),
    chatCard(at, view.connections, operator, view.chats),
  )
}
