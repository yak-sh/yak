// The `@yaks/chat/ui` facet: where a bot is added to a chat platform and the
// room it hears in full is chosen, drawn from the kit's parts. Where each
// form is sent is its host's.
import { createElement as h, type JSX } from 'react'
// @ts-types="@yaks/ui/lucide"
import CheckMark from 'lucide/dist/esm/icons/check.mjs'
// @ts-types="@yaks/ui/lucide"
import Plug from 'lucide/dist/esm/icons/plug.mjs'
import { Button, Card, Form, Icon, Select } from '@yaks/ui/parts'
import { discord } from '@yaks/ui/Icon'

/** An integration a button adds, still in its service's testing mode or not. */
export type Adding = { name: string; testing?: boolean }

/** A chat server the bot was added to: the rooms it may hear in full,
 * when the platform listed them, and the one it hears. */
export type ChatServer = {
  connection: string
  rooms?: { id: string; eid: string; name: string }[] | null
  title?: string
  away?: boolean
  hears?: string
  own?: boolean
}

/** A chat platform a bot is added to, as `offers` (./places.ts) gives it. */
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

/** What a chat card is drawn from: the bot's `name` for people, what is
 * offered, the address the form adding an integration posts to (`adds`),
 * where the person comes `back` to after, and the address a chosen room is
 * posted to (`hears`). */
export type Chat = {
  name: string
  offer: ChatOffer
  adds: (integration: Adding) => string
  back: string
  hears: string
}

/** Where a bot is added to a chat platform: the host's own bot added to a
 * server the person manages, and their own account there linked, so the bot
 * knows them. Each button posts `do`, `integration` and `back`. For each
 * server it was added to, they choose the `room` it hears in full, posted
 * with its `connection`. */
export let ChatCard = (
  { name, offer, adds, back, hears }: Chat,
): JSX.Element => {
  let { platform, bot, user, kept, servers } = offer
  let place = platform.place ?? 'server'
  let mark = platform.name == 'discord' ? discord : Plug
  let connected = servers.some((s) => !s.away)
  let adding = (i: Adding, label: string) =>
    h(
      Form,
      {
        method: 'post',
        action: adds(i),
      },
      h(Form.Hidden, { name: 'do', value: 'add' }),
      h(Form.Hidden, { name: 'integration', value: i.name }),
      h(Form.Hidden, { name: 'back', value: back }),
      h(Button, { type: 'submit' }, h(Icon, { of: mark }), label),
    )
  let hearing = (s: ChatServer) => {
    if (s.rooms === undefined) {
      return h(
        'p',
        { key: s.connection },
        s.title ? `Connected to ${s.title}.` : 'Connected.',
      )
    }
    let id = `chat-room-${s.connection}`
    // A server the bot was removed from, or never joined: it is added
    // again, which keeps this connection.
    if (s.away) {
      return h(
        Form,
        { as: 'div', key: s.connection },
        h(
          'p',
          null,
          s.own
            ? `Your own ${platform.title} bot is no longer in this server. Add it again from the ${platform.title} Developer Portal.`
            : `${name} is no longer in this ${platform.title} server. Add it again to choose its channel.`,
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
      { method: 'post', action: hears, key: s.connection },
      h(Form.Hidden, { name: 'connection', value: s.connection }),
      s.rooms
        ? h(
          Form.Field,
          null,
          h(
            Form.Label,
            { htmlFor: id },
            s.own
              ? `The channel ${name} hears in full through your own ${platform.title} bot`
              : `The ${platform.title} channel ${name} hears in full`,
          ),
          h(
            Select,
            { id, name: 'room' },
            h(
              'option',
              { value: '' },
              `Only messages addressed to ${name}`,
            ),
            s.rooms.map((r) =>
              h(
                'option',
                { key: r.id, value: r.id, selected: r.eid == s.hears },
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
      `Add ${name} to a ${platform.title} ${place} you manage. Mention it there, ${
        platform.followsReplies ? 'reply to it, ' : ''
      }or message it directly, and it answers in the same place.`,
    ),
    servers.some((s) => s.rooms != null && !s.away)
      ? h(
        'p',
        null,
        `${name} reads all messages in the selected channel and answers messages addressed to ${name}. Channel participants have guest access to the space.`,
      )
      : null,
    servers.map(hearing),
    user && connected
      ? h(
        'p',
        null,
        `Link your ${platform.title} account so ${name} recognizes your messages. Other ${platform.title} users who message ${name} have guest access to the space.`,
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
}
