# @yaks/discord

Discord for [@yaks/chat](../chat/README.md): its Gateway read as messages said,
and replies posted to a channel. The host supplies the bot token; nothing reads
the environment.

## Terms

The words are [@yaks/chat](../chat/README.md#a-platform)'s: a **platform** is
what a package like this one gives a host, what a platform heard is a `Said`,
and a **press** is someone pressing a button on a bot's message. Discord's own
words: the [**Gateway**](https://discord.com/developers/docs/events/gateway) is
the websocket a bot holds open, and the only way it hears messages; an
**intent** is a class of events a bot asks the Gateway for; a **server** is what
Discord's API calls a guild; a channel, thread or direct conversation is each a
[room](../chat/README.md).

`discord` is the `Platform` this package gives: `gateway(token)` is the
Gateway's handshake, heartbeat and resume as @yaks/chat's pure `Socket` steps,
and `send(token, reply)` posts a reply with the REST API.

## Hearing and replying

This example holds the Gateway the way a host does, with frames as Discord sends
them, then answers what it heard:

```ts
import { holder } from '@yaks/chat/socket'
import type { Said } from '@yaks/chat'
import { gateway, send } from '@yaks/discord'
import { equal } from '@yaks/testing'

let sent: { op: number }[] = []
let wire = {
  send: (text: string) => sent.push(JSON.parse(text)),
  close: () => {},
}
let heard: Said[] = []
let socket = holder(gateway('token'), { heard: (s) => heard.push(...s) })
let frame = (f: unknown) => socket.frame(wire, JSON.stringify(f))

equal(await frame({ op: 10, d: { heartbeat_interval: 41250 } }), {
  every: 41250,
})
equal(sent[0].op, 2) // identify
await frame({
  op: 0,
  s: 1,
  t: 'READY',
  d: {
    session_id: 'sess',
    resume_gateway_url: 'wss://resume.discord.gg',
    user: { id: '900', username: 'bot' },
  },
})
await frame({
  op: 0,
  s: 2,
  t: 'MESSAGE_CREATE',
  d: {
    id: 'm1',
    channel_id: 'kitchen',
    guild_id: 'barn',
    author: { id: 'ann', username: 'ann_k', global_name: 'Ann' },
    content: '<@900> what is for supper?',
    timestamp: '2026-01-01T17:00:00.000Z',
    mentions: [{ id: '900' }],
  },
})
equal([heard[0].text, heard[0].addressed], ['what is for supper?', 'mention'])
equal(socket.ended(4004), 'Discord refused the bot token. Give a new one.')

let posted: { content: string }[] = []
let reply = await send(
  'token',
  { room: 'kitchen', text: 'Soup', ping: 'ann', reply_to: 'm1' },
  {
    fetch: (_url, init) => {
      posted.push(JSON.parse(String(init?.body)))
      return Promise.resolve(Response.json({ id: 'm2' }))
    },
  },
)
equal(reply, { id: 'm2' })
equal(posted[0].content, '<@ann> Soup')
```

- **Hello** identifies with `INTENTS` (servers, their messages, direct messages,
  and all three privileged intents: Message Content, Server Members and
  Presence), or resumes the session it had, and beats at the interval Discord
  gives. A bot whose owner did not turn Members or Presence on is refused them
  (4014), and identifies afresh with the `NEEDED` ones alone (`closed`).
- **A message** is heard as `Said` (`said(message, me)`): a bot's own and other
  bots' are not, so two bots never answer each other. It is `mentioned` when it
  names the bot or was sent to it directly, and the bot's mention is taken out
  of its words.
- **Who is about** is each person's status as Discord says it, `online`, `idle`,
  `dnd` or `offline` (someone invisible shows offline), from the presences a
  server arrives with and each `PRESENCE_UPDATE` after (`presents`), never a
  bot's. It needs the Presence intent.
- **A beat Discord never answered**, a reconnect request, or an invalid session
  connects again; a session Discord says can be resumed is resumed, any other
  identifies afresh.
- **Close codes** after which the same token must not connect (a refused token,
  a disallowed intent) are said by `ends(code)` in words for whoever holds the
  bot.
- **A reply** answers the message it names, when there still is one, and pings
  nobody but the one account it names (`ping`), with its buttons (`controls`) as
  secondary buttons, five to an action row. It carries a nonce, so one whose
  answer was lost is sent again and posted once. One Discord was too busy to
  take (a 429) is `Unsent`, for its caller to try again after what Discord says.
- **Every call** goes through `@yaks/chat/client`: reads and writes that leave
  the same state are sent again after a hiccup, a press is held once, and typing
  waits for its next beat.

```ts
import { presents, said } from '@yaks/discord'
import { equal } from '@yaks/testing'

let message = {
  id: 'm1',
  channel_id: 'dm',
  author: { id: 'ann', username: 'ann_k' },
  content: 'hi',
  timestamp: '2026-01-01T17:00:00.000Z',
}
equal(said(message, '900')?.addressed, 'direct')
equal(said({ ...message, author: { ...message.author, bot: true } }), undefined)
equal(presents([{ user: { id: 'ann' }, status: 'idle' }]), [
  { account: 'ann', status: 'idle' },
])
```

## Buttons, direct messages and typing

- **A press** of a button is an `INTERACTION_CREATE` of type 3 (a message
  component), which Discord sends over the Gateway to a bot with no interactions
  endpoint set, whatever its intents (`pressed`). `presses.hold` answers it at
  once, within Discord's three seconds, as a deferred ephemeral message
  (callback type 5, flag 64) that only the presser sees; `presses.answer` writes
  that message (PATCH `/webhooks/{app}/{token}/messages/@original`) within the
  fifteen minutes its token lasts. An ephemeral message is the only way a bot
  says something in a room to one person, and only in answer to an interaction.
- **A direct message** (`direct(token, user, text)`) opens the person's direct
  room (POST `/users/@me/channels`) and posts to it, pinging nobody. Discord
  refuses someone who shares no server with the bot or takes no direct messages
  from it (403), which is `Unreachable`.
- **Working on an answer** shows as typing (`typing(token, room)`, POST
  `/channels/{id}/typing`), which Discord keeps for ten seconds or until the
  bot's next message there, so it is `working` every 8 s. It needs no intent. A
  bot shows online on its own while its Gateway socket is open.
- **Its name in a server** is its nickname there (`named(token, server, name)`,
  PATCH `/guilds/{id}/members/@me`), cut to Discord's 32 characters. It needs
  Change Nickname.

```ts
import { Unreachable } from '@yaks/chat'
import { direct, named, pressed, presses, typing } from '@yaks/discord'
import { equal, throws } from '@yaks/testing'

let asked: string[] = []
let ok: typeof fetch = (url, init) => {
  asked.push(`${init?.method} ${new URL(String(url)).pathname}`)
  return Promise.resolve(Response.json({ id: 'x' }))
}
let press = pressed({
  id: 'i1',
  application_id: 'app',
  type: 3,
  token: 't',
  channel_id: 'kitchen',
  data: { custom_id: 'show' },
  user: { id: 'ann', username: 'ann_k' },
})!
equal([press.control, press.author.name], ['show', 'ann_k'])
await presses.hold('token', press, { fetch: ok })
await presses.answer('token', press, { text: 'Only you see this' }, {
  fetch: ok,
})
await typing('token', 'kitchen', { fetch: ok })
await named('token', 'barn', 'Cook', { fetch: ok })
equal(asked, [
  'POST /api/v10/interactions/i1/t/callback',
  'PATCH /api/v10/webhooks/app/t/messages/@original',
  'POST /api/v10/channels/kitchen/typing',
  'PATCH /api/v10/guilds/barn/members/@me',
])

let closed: typeof fetch = () =>
  Promise.resolve(
    Response.json({ message: 'Cannot send' }, { status: 403 }),
  )
let error = await throws(() =>
  direct('token', 'ann', 'Supper', { fetch: closed })
)
equal(error instanceof Unreachable, true)
```

## Servers and rooms

- **A room's server** is what Discord says of the channel
  (`server(token, room)`, GET `/channels/{id}`): its guild, none for a direct
  one.
- **A server's rooms** are its text and announcement channels in the order
  Discord shows them (`rooms(token, server)`, GET `/guilds/{id}/channels`),
  which a space chooses the one it hears in full from.
- **A room's recent messages** are read back newest first and given oldest first
  (`recent(token, room, {before, limit})`, GET `/channels/{id}/messages`, at
  most 100), bots' own included and none `addressed`. They carry no server:
  Discord's answer leaves it out.
- **What it may read** for people in a server is `api`: Discord's REST API as
  the bot (`Bot` before its token), at the paths any member could read: the
  server and its preview, channels, active threads, roles, members, emoji,
  stickers and events; a channel, its messages, one message, its pins,
  reactions, archived public threads, thread members and poll voters; a user.
  Never the servers the bot is in, which are other spaces', nor what only
  moderators see.
- **A room every member sees** is `open(token, room)`: the server's @everyone
  role, with the channel's overwrite for it, holds View Channel
  (`everyone(guild, channel)`). A thread is its channel's; a private thread and
  a direct room are open to nobody else.
- **A room's basics** are `basics(token, room, people)`: the server's name and
  icon (`icon(server, hash)`, on Discord's CDN, an animated one as GIF), the
  channel's name and topic, and each of `people` by their nickname, with the
  server's roles they hold, highest first.

`link(server, room?)` is the address that opens one in Discord, and
`guild(token, server)` is a server's name and icon.

```ts
import {
  api,
  basics,
  everyone,
  guild,
  icon,
  link,
  message,
  open,
  recent,
  rooms,
  server,
} from '@yaks/discord'
import { equal } from '@yaks/testing'

let barn = {
  id: 'barn',
  name: 'Barn',
  roles: [{ id: 'barn', name: '@everyone', permissions: '1024', position: 0 }],
}
let kitchen = {
  id: 'kitchen',
  type: 0,
  guild_id: 'barn',
  name: 'kitchen',
  position: 0,
}
let msg = (id: string) => ({
  id,
  channel_id: 'kitchen',
  author: { id: 'ann', username: 'ann_k' },
  content: id,
  timestamp: '2026-01-01T17:00:00.000Z',
})
let discord: typeof fetch = (url) => {
  let path = new URL(String(url)).pathname.replace('/api/v10', '')
  let answers: Record<string, unknown> = {
    '/guilds/barn': barn,
    '/guilds/barn/channels': [kitchen, { id: 'voice', type: 2, name: 'v' }],
    '/channels/kitchen': kitchen,
    '/channels/kitchen/messages': [msg('two'), msg('one')],
    '/channels/kitchen/messages/one': msg('one'),
  }
  return Promise.resolve(Response.json(answers[path]))
}

equal(await server('t', 'kitchen', { fetch: discord }), 'barn')
equal(await rooms('t', 'barn', { fetch: discord }), [{
  id: 'kitchen',
  name: 'kitchen',
}])
let said = await recent('t', 'kitchen', { before: 'm9', limit: 2 }, {
  fetch: discord,
})
equal(said.map((s) => s.text), ['one', 'two']) // oldest first
equal((await message('t', 'kitchen', 'one', { fetch: discord })).text, 'one')
equal(await open('t', 'kitchen', { fetch: discord }), true)
equal(everyone(barn, kitchen), true)
equal(await guild('t', 'barn', { fetch: discord }), { name: 'Barn' })
equal(
  (await basics('t', 'kitchen', [], { fetch: discord })).room.name,
  'kitchen',
)
equal(link('barn', 'kitchen'), 'https://discord.com/channels/barn/kitchen')
equal(icon('barn', 'a_1').endsWith('/barn/a_1.gif?size=512'), true)
equal(api.scheme, 'Bot')
```

## Voice

Who is in each comes from the Voice States intent: the `voice_states` a server
arrives with and each `VOICE_STATE_UPDATE`, read by
`voices(server, states, me)`, the bot's own marked `me` and other bots `bot`.
`join(server, room)` is the Update Voice State frame (op 4) that takes the bot
into a room, or out with `room` null, and `VOICE_SERVER_UPDATE` says where its
audio goes (`media`). The audio itself needs UDP and Discord's end-to-end
encryption (DAVE), which a Worker cannot hold, so
[@yaks/discord-voice](../discord-voice/README.md)'s relay does, and streams the
room to its host over `line`: 24 kHz 16-bit mono, as JSON frames `start{call}`,
`media{payload}`, `speaking{user}`, `mark{name}` and `stop`, the host sending
`media`, `clear` and `mark`.

```ts
import { join, line, voices } from '@yaks/discord'
import { equal } from '@yaks/testing'

let state = { channel_id: 'porch', user_id: '900', session_id: 's1' }
equal(voices('barn', [state], '900')[0].me, true)
equal((join('barn', 'porch') as { op: number }).op, 4)
equal(line.frame('{"event":"speaking","user":"ann"}'), { speaker: 'ann' })
equal(JSON.parse(line.mark('end')), { event: 'mark', name: 'end' })
```

## Permissions and intents

`links` and `mentions` write a link and a mention as a Discord message does.

yaks.app's authorize link asks for `PERMISSIONS` (@yaks/connections'
`discord.json` carries the same integer): View Channels and Read Message
History; Send Messages, in threads too, with Embed Links, Attach Files, Send
Polls, Add Reactions and outside emoji and stickers; creating and managing
threads; Manage and Pin Messages; creating and managing events; Change Nickname;
and Connect, Speak and Use Voice Activity. A server that added the bot before
keeps what it was given then until it adds it again.

Messages in rooms the bot was not named in carry their words only with the
Message Content intent, and a server's member list needs Server Members. Discord
reviews the privileged intents of a bot in over 100 servers.

The token is the host's to supply: yaks.app's own bot's, or the one a space
brings (@yaks/connections' `discord` and `discord-bot` integrations). Nothing
reads the environment.

```ts
import { discord, links, mentions, PERMISSIONS } from '@yaks/discord'
import { equal } from '@yaks/testing'

equal((PERMISSIONS & (1n << 11n)) != 0n, true) // Send Messages
equal(links('menu', 'https://x.test/(a)'), '[menu](https://x.test/%28a%29)')
equal(mentions('ann'), '<@ann>')
equal([discord.name, discord.limit], ['discord', 2000])
```
