// The `@yaks/notify/ui` facet: where a person chooses how alerts reach them
// (./alerts.ts), drawn from the kit's parts. Its host puts the card in its
// form, and so says where the choice is sent.
import { createElement as h, type JSX } from 'react'
import { Card, Check, Form, Time } from '@yaks/ui/parts'
import { PushDevice } from '@yaks/push/ui'
import type { Alerting } from './alerts.ts'

/** What the alerts card shows: the way the person chose, if any (`channel`);
 * the way an alert goes now (`by`); how many browsers they allowed, and when
 * one was last lost; the number and address alerts would go to, as a person
 * reads them; and the VAPID key a browser subscribes with, without which
 * browser notifications are not offered. */
export type Alerts = {
  title: string
  about: string
  channel?: Alerting | null
  by: Alerting
  browsers: number
  lastLoss?: string
  number?: string | null
  email?: string | null
  push?: string | null
}

type Way = {
  id: Alerting
  name: string
  about: string
  also?: Record<string, unknown>
}

let ways = ({ browsers: n, number, email, push }: Alerts): Way[] => [
  ...push
    ? [{
      id: 'push' as const,
      name: 'Browser notification',
      about: n
        ? `on the ${n == 1 ? 'browser' : `${n} browsers`} you allowed`
        : 'on devices where you allow notifications',
      also: { 'data-push': push },
    }]
    : [],
  {
    id: 'text',
    name: 'Text',
    about: number
      ? `to ${number}`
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

// One way, as a radio: its name in bold, where it goes beside it.
let choice = (way: Way, checked: boolean) =>
  h(
    Check,
    { key: way.id },
    h(Check.Input, {
      type: 'radio',
      name: 'channel',
      value: way.id,
      ...way.also,
      checked,
    }),
    h(
      'span',
      null,
      h('b', null, way.name),
      ' ',
      h(Check.Note, null, way.about),
    ),
  )

/** Where a person chooses how they are told something away from the page: one
 * field, `channel`, the way an alert goes now checked where they have not
 * chosen. */
export let AlertsCard = (alerts: Alerts): JSX.Element => {
  let { title, about, channel, by, lastLoss, push } = alerts
  return h(
    Card,
    { title },
    h('p', null, about),
    h(
      Form.Field,
      { role: 'radiogroup', 'aria-labelledby': 'alerts-channel' },
      h(Form.Label, { id: 'alerts-channel' }, 'Tell me by'),
      ways(alerts).map((way) => choice(way, way.id == (channel ?? by))),
    ),
    channel == 'push' && lastLoss
      ? h(
        'p',
        null,
        'A browser notification subscription ended ',
        h(Time, { at: lastLoss }),
        '.',
      )
      : null,
    channel == 'push' && by != 'push'
      ? h(
        'p',
        null,
        by == 'updates'
          ? 'Browser notifications are disconnected. New alerts appear in Updates.'
          : `Browser notifications are disconnected. Alerts are going by ${by} for now.`,
      )
      : null,
    push ? h(PushDevice, null) : null,
  )
}
