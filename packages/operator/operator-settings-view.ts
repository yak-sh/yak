/**
 * A space's Operator settings page (`/manage/<space>/operator`), drawn from
 * rows (./operator-settings.ts): what the Operator is called and how it
 * speaks, off its persona; how the person is told things away from the page;
 * the number they agreed to texts at; and their email (@yaks/dashboard/account-rows).
 * What changes only by leaving the page (the voices offered, the numbers to
 * text and call, Discord's servers, where else the Operator works) the page
 * says beside the rows (`OperatorView`). The server draws it for the first
 * paint, and the browser draws it again as the rows move
 * (./operator-settings-browser.ts).
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode } from 'react'
import { once } from '@yaks/fp'
import { Card } from '@yaks/ui/Card'
import { Form } from '@yaks/ui/Form'
import { ChatCard, type ChatOffer } from '@yaks/chat/ui'
import { AlertsCard } from '@yaks/notify/ui'
import { NameCard } from '@yaks/persona/ui'
import { shown, TextsCard } from '@yaks/phone/ui'
import { type Offer, VoiceCard } from '@yaks/speech/ui'
import {
  byLanguage,
  byLanguageTag,
  inLanguage,
  inTheirLanguage,
} from '@yaks/speech/voices'
import { CONSENT } from '@yaks/identity/consent'
import { chatPath, enabling } from '@yaks/platform/routes'
import { operatorSections, said } from '@yaks/dashboard/page-parts'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import type { Alerting, ReadSettings, Texting } from './operator-settings.ts'

/** A space the Operator also works in, and the role it has there. */
export type Elsewhere = { slug: string; title: string; role: string }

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
  beyond: Elsewhere[]
  address: string
  from?: string
  call?: string
  offer?: Offer
  /** the languages the person reads, the one preferred first (BCP 47 tags):
   * their voices come first, and one of them is picked until they pick */
  languages?: string[]
  key: string | null
  chats: ChatOffer[]
  /** a code was texted to a number this page agreed to, and waits to be
   * entered */
  coded?: boolean
  /** the voice picked when the page opened, which stays in the short list */
  listed?: string
}

/** The rows the page is drawn from. */
export type OperatorRows = {
  settings?: ReadSettings
  alerting: Alerting
  texting: Texting | null
  email: string | null
}

let LIST = once(() => new Intl.ListFormat('en', { type: 'conjunction' }))

// The form's id names the setting, its fallback post and the card's anchor.
// Changed fields join the page's Save bar.
let setting = (
  at: string,
  id: string,
  card: ReactNode,
  status: ReactNode = null,
): ReactNode =>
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

/** Where else the Operator works and what it may do there, one sentence for
 * all of it: the spaces it changes things in, then those it only looks at.
 * Each space's owner lets it in there (operator_admit). */
export let elsewhere = (beyond: Elsewhere[]): ReactNode | null => {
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
    elsewhere(view.beyond),
    h(
      'p',
      null,
      `Email ${operator} at `,
      h('a', { href: `mailto:${view.address}` }, view.address),
      '.',
    ),
  )

// How many voices are listed before "More voices".
let FEW = 5

/** The voice picked now: the settings', where offered. A voice the platform's
 * model cannot speak in is not, and the one it gave way to is picked. Nobody
 * having picked one, a voice in their language is, as their calls speak in. */
export let pickedVoice = (
  offer: Offer,
  s: ReadSettings,
  languages: readonly string[] = [],
): string => {
  let now = offer.voices.find((v) => v.id == offer.setup.voice)
  return offer.voices.some((v) => v.id == s.voice)
    ? s.voice!
    : now && !s.voice
    ? inTheirLanguage(offer.voices, now, languages).id
    : offer.setup.voice
}

// The voice card's choices: the first few voices in the person's language and
// the one `listed`, then the rest of their language, then the others grouped
// by language. Until the settings are in, none is shown as picked.
let voiceOffer = (
  offer: Offer,
  s: ReadSettings | undefined,
  languages: readonly string[] = [],
  listed?: string,
): Offer => {
  let picked = s ? pickedVoice(offer, s, languages) : ''
  let first = listed ?? picked
  let ours = byLanguage(inLanguage(offer.voices, languages), languages)
  let few = ours.slice(0, FEW)
  let short = (v: Offer['voices'][number]) => few.includes(v) || v.id == first
  let rest = offer.voices.filter((v) => !ours.includes(v) && !short(v))
  return {
    ...offer,
    voices: byLanguage(offer.voices.filter(short), languages),
    more: ours.filter((v) => !short(v)),
    others: byLanguageTag(rest).map(([language, voices]) => ({
      language,
      voices,
    })),
    setup: {
      voice: picked,
      pace: s ? s.voice_speed ?? offer.setup.pace : '',
    },
  }
}

// The texts' terms, their addresses links to yaks.app's own pages.
let TERMS = /https:\/\/yaks\.app\/(terms|privacy)/g
let terms = (said: string): ReactNode[] =>
  said.split(TERMS).map((part, i) =>
    i % 2 ? h('a', { key: i, href: `/${part}` }, `yaks.app/${part}`) : part
  )

/** The Operator settings page: `view`, drawn from `rows`. */
export let operatorSettingsView = (
  view: OperatorView,
  rows: OperatorRows,
): ReactNode => {
  let { settings } = rows
  let operator = settings?.name || view.operator
  let offer = settings?.offer ?? view.offer
  let { at } = view
  let voices = offer && h(VoiceCard, {
    name: operator,
    offer: voiceOffer(offer, settings, view.languages, view.listed),
    sample: (id) => `${at}?sample=${id}`,
  })
  return h(
    Fragment,
    null,
    h(ErrorNotice, { 'data-operator-status': '' }),
    about(view, operator),
    setting(at, operatorSections.name.id, h(NameCard, { name: operator })),
    settings ? null : h(
      'noscript',
      null,
      h('a', { href: `${at}?settings=full` }, 'Open name and voice settings'),
    ),
    voices && setting(
      at,
      operatorSections.voice.id,
      // Its own element, so the fields are drawn anew once the settings are in
      // and the Save bar takes the voice picked as saved, not as a change.
      settings ? voices : h('div', { 'data-key': 'voices-waiting' }, voices),
      said('', false, 'reserved'),
    ),
    setting(
      at,
      operatorSections.alerts.id,
      h(AlertsCard, {
        title: operatorSections.alerts.title,
        about:
          'Choose how your Operator reaches you outside chat about finished work, requests for your attention, or news you asked to receive. The Operator also posts alerts in Updates.',
        ...rows.alerting,
        number: rows.texting && shown(rows.texting.number),
        email: rows.email,
        push: view.key,
      }),
    ),
    setting(
      at,
      operatorSections.texts.id,
      h(
        TextsCard,
        {
          title: operatorSections.texts.title,
          about:
            'Text your Operator about anything, and it answers by text; call it, and it answers by voice. It also texts you its alerts, unless you choose another way for them above, and apps you build can text you reminders. You can still use chat and email.',
          who: 'your Operator',
          consent: terms(CONSENT),
          texting: rows.texting,
          from: view.from,
          call: view.call,
          coded: view.coded,
        },
        ...said('', false, 'reserved'),
      ),
    ),
    view.chats.map((offer) =>
      h(ChatCard, {
        key: offer.platform.name,
        name: operator,
        offer,
        adds: (i) => enabling(view.connections, i.testing ? [i.name] : []),
        back: at,
        hears: `${at}?chat=1`,
      })
    ),
  )
}
