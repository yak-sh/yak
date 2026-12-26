# @yaks/chat

Chat platforms as plugins. Discord, Slack, Telegram: each is a value its own
package gives (`Platform`), and this package names none of them. It reads what a
platform heard as a `Said`, keeps it as rows, says it to whoever answers it, and
cuts an answer to fit, so a host wires every platform the same way.

- A **platform** is one chat service as a value (`Platform`): how its messages
  arrive, how a reply is posted, and how long one may be.
- A **room** is a place messages are said on it: a channel, a direct
  conversation, a chat.
- A message **heard** is what a platform read, as a `Said`. A `Reply` is what is
  posted back.
- A **chatter** posts into rooms with a bot's credential (`Chatter`,
  [@yaks/host](../host/README.md)).

## Keep a message and answer it

```ts
import { framing, kept, pieces, type Said } from '@yaks/chat'
import { equal } from '@yaks/testing'

let said: Said = {
  id: '1',
  room: 'general',
  author: { id: '7', name: 'Ann' },
  text: 'is it done?',
  at: '2026-01-02T10:00:00Z',
  addressed: 'mention',
}
// The rows that keep it: the room, the account and the message.
let rows = kept('discord', said)
equal(rows.map((r) => Object.keys(r)[1]), [
  'chat_room',
  'chat_account',
  'chat_message',
])
// Heard again, it writes the same rows.
equal(kept('discord', said), rows)

let opening = framing({ title: 'Discord' }, {
  name: said.author.name,
  addressed: said.addressed,
})
equal(opening, 'On Discord, naming you, from Ann: ')
equal(pieces('done. shipping now', 10), ['done.', 'shipping', 'now'])
```

## Stored data

- `chat_message{via, room, author, message_id, reply_to, at, addressed, connection}`
  is one message said in a room, its words in @yaks/doc's `doc{body}`: the
  platform it was said on (its plugin's name), the room and the account that
  said it (refs), the platform's id for it and for the message it answers, when,
  how it was said to the bot that heard it (`addressed`: a `mention`, a `reply`
  to the bot, or `direct`), and the connection whose bot heard it. With
  @yaks/mail's `deliver{to}` naming a room, it asks to be posted there by that
  bot: the `chat_post` effect hands it to the poster its host lends for the
  platform (`Host.chatters`) and writes `delivered` or `bounced`. A message to
  post may carry buttons (`chat_message{controls}`, each `{id, label}`). One
  wearing `chat_private{to}` is for that one account alone: its words are never
  posted, only `notice(eid, to)`, a line pinging them alone with a Show me
  button whose id is `PRIVATE` and the row's eid.
- `chat_room{via, id, server, name}` is a place messages are said: a channel, a
  direct conversation, a chat. `server` is the server or workspace it belongs
  to, none for a direct one.
- `chat_account{via, id, name}` is someone on a platform. Which person here they
  are is said by that person's connection to the platform's sign-in
  (@yaks/connections, its `account` their platform id), never on this row.

- `chat_hears{room}`, on a chat connection, is the room of its server where its
  owner's listener hears every message, not only those said to its bot: the
  room's eid (`roomEid`), which names it in every store.
- `chat_serves{servers}`, on the connection of a bot a space brought, is the
  servers that bot is in, as its platform last said (a socket's step `servers`:
  all of them, or one joined or left).

Each eid is derived from `via` and the platform's id (`messageEid`, `roomEid`,
`accountEid`), so a message heard twice writes one row, and two platforms' ids
never meet. `kept(via, said, connection?)` is the three rows, the message naming
the connection whose bot heard it.

## A platform

```ts
type Platform = {
  name: string // what `integration.chat` names (@yaks/connections)
  title: string
  limit: number // the most characters one message carries
  socket?: (credential: string) => Socket<unknown>
  send: (credential: string, reply: Reply, at?: Calling) => Promise<Posted>
  server?: (
    credential: string,
    room: string,
    at?: Calling,
  ) => Promise<string | undefined>
  rooms?: (credential: string, server: string, at?: Calling) => Promise<Room[]>
  recent?: (credential, room, page: Page, at?: Calling) => Promise<Said[]>
  named?: (credential, server, name: string, at?: Calling) => Promise<void>
  api?: { base: string; scheme: string; reads: string[] }
  open?: (credential, room, at?: Calling) => Promise<boolean>
  basics?: (credential, room, people: string[], at?: Calling) => Promise<Basics>
  working?: {
    every: number
    show: (credential, room, at?: Calling) => Promise<void>
  }
}
```

A platform is a plain value, listed by name with `platforms`:

```ts
import { type Platform, platforms } from '@yaks/chat'
import { equal } from '@yaks/testing'

let echo: Platform = {
  name: 'echo',
  title: 'Echo',
  limit: 2000,
  send: async (_credential, reply) => ({ id: `re-${reply.reply_to}` }),
}
equal(platforms([echo]).get('echo')?.title, 'Echo')
```

A platform that sends its messages over a socket gives it as pure steps
(`Socket`): where to connect, and for each frame what to send back, how often to
beat, what was heard, who is about (`present`, each account's status), and
whether to connect again; and what a beat sends, or `again` when the last went
unanswered. `ends(code)` says why a close cannot be tried again with the same
credential, and `closed(state, code)`, where a close is answered by asking less
(Discord's refused intents), what the socket remembers as it connects again. A
platform that posts to a webhook instead gives that the way @yaks/phone's
providers do; none does yet.

`send` posts a reply with a bot's credential. A refusal that never took it (a
rate limit) is @yaks/host's `Unsent`, so it is tried again. One whose answer was
lost may have been posted, so it is not. Each call takes a `Calling`: the
`observe` told how the platform fares, and the `clock` and `fetch` to use.

`client({service, base, scheme})` (`@yaks/chat/client`) is how a platform calls
its web API, through [@yaks/outside](../outside/README.md). Each call names an
`Act`: its method and whether it may be sent again, which it may not unless it
says so. `ask` answers the status and body, a refusal included, and throws when
the platform did not answer: `Unsent` where asking later can do nothing twice,
and `CallFailed` where it may have been done.

`server` says which server a room belongs to, as the bot sees it, none for a
direct room. `confined(chatter, {serves, server})` is a chatter that posts only
into rooms of the servers its connection serves and refuses anything else before
the chatter sees it, so a host can lend a bot to whoever writes rows without
holding it (an app) and still keep its posts in those servers.
`within(at,
serves, server)` is that refusal alone, which a host reads a room's
`recent` messages by too.

`rooms` lists the rooms of a server people write in (`{id, name}`), where the
platform can, so a space chooses the one it hears in full (`chat_hears`).

`recent` reads back a room's messages said before one (`{before, limit}`),
oldest first, where the platform keeps them: none `addressed`, and a bot's own
among them. `since(said, last)` is those after the bot's last answer there, and
`recounted(said, mine)` says them a line each, its ids first as `framing` says
them (`(message 10, replying to 9)`), the bot's own as said by "you".

`named` gives a bot a name of its own in one server, where the platform lets a
bot go by one per server (Discord's nickname), so a bot shared by many spaces,
or one a space brought, goes by the name of the Operator it speaks for there.

`working` is how a bot shows a room it is working on an answer, where the
platform can (Discord's typing indicator): one show lasts `every` milliseconds.
`showing(working, still)` shows at once and again each `every` while `still()`
says the work goes on, for at most ten minutes; a show refused for now
(`Unsent`) waits for the next beat.

`api` is what a bot may read of the platform's API for people there, as data:
its `base`, the `scheme` a bot's credential is sent after in the authorization
header, and the paths any member of a room could read (`reads`), where
`{server}` and `{room}` name where it is read and any other `{name}` is one
segment. `reading(api, path)` is the ids a path binds, none where no read
matches, so a host confines a read to its bot's servers before the platform is
asked. `open` says whether every member of a room's server sees it, which a room
nobody named the bot in is read by.

`basics` is what a person in a room sees without asking (`Basics`): the server
and its icon, the room and its topic, and the people talking with their roles
there. `setting(platform, basics, names)` says it, each id given for `api`.

`framing(platform, {name, addressed})` is how a message is said before its words
to whoever answers it ("On Discord, naming you, from Ann: ").
`pieces(text, limit)` cuts an answer at the last paragraph, line or space that
fits.

## Posting a message

The `chat_post` effect posts a message that asks for delivery, and records the
outcome on it:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { effects as registry } from '@yaks/effects'
import { docDoc, docs } from '@yaks/doc'
import { mailDoc } from '@yaks/mail'
import { roomEid } from '@yaks/chat'
import { chatDoc } from '@yaks/chat/vocab'
import { effects } from '@yaks/chat/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc, chatDoc])
let fx = registry(vocab, { write: (b) => g.apply(b, { trusted: true }) })
let g = graph({ storage: ram(vocab), vocab, plugins: [fx, docs()] })
let posted: string[] = []
fx.handle(effects({
  chatters: {
    discord: {
      post: async (chat) => {
        posted.push(`${chat.room}: ${chat.text}`)
        return { id: 'r1' }
      },
    },
  },
}))

let room = roomEid('discord', 'general')
let connection = '0b1c2d3e-0000-4000-8000-00000000c0de'
await g.apply([
  { entity: { eid: connection }, doc: { title: 'Discord bot' } },
  { entity: { eid: room }, chat_room: { via: 'discord', id: 'general' } },
  {
    entity: { eid: 'a1' },
    chat_message: { via: 'discord', connection },
    doc: { body: 'Done.' },
    deliver: { to: room },
  },
])
equal(posted, ['general: Done.'])
let [message] = await g.get(['a1'])
equal(typeof (message.delivered as { at: string }).at, 'string')
```

A bot lent to whoever writes rows is wrapped in `confined`, so it posts only
into the servers its connection serves:

```ts
import { confined } from '@yaks/chat'
import { equal } from '@yaks/testing'

let bot = confined({ post: async () => ({ id: 'r1' }) }, {
  serves: async () => ['barn'],
  server: async ({ room }) => room == 'general' ? 'barn' : 'elsewhere',
})
let post = (room: string) => bot.post({ connection: 'c1', room, text: 'hi' })
equal((await post('general')).id, 'r1')
let refused = await post('other').catch((e: Error) => e.message)
equal(refused, "room other is not in its connection's servers")
```

## Holding a socket

`holder(socket, {heard, seated, present, pressed, voices, media})`
(`@yaks/chat/socket`) runs a platform's steps over a `Wire` its host opens:
`url()` to connect to, `frame(wire, text)` for each frame, `beat(wire)` when one
is due, and `ended(code)`. Each answers what the host does next: beat every
`every` milliseconds, or close and connect `again`. What the socket remembers
survives a reconnect, so a session is resumed. The host only connects, keeps
time and closes.

`listener(hosting)` (`@yaks/chat/listen`) is the loop a host runs around a
holder for as long as it lives: given the platform, the bot's credential, how to
open a socket, where heard messages go, and where presses go with the credential
to answer them, its `alarm` opens the socket when it is not open, and the host
calls it every `WATCH` (a minute), so a socket dropped by a deploy is open again
within one. It beats when due, connects again when told or dropped, and stops
only on a close the platform says is final (`ended`), until `close()` forgets
the session, as when the credential changes. `send(frame)` sends a frame of the
host's own on the open socket, false while none is. Each socket that opened or
did not is told to `observe`, and the tracker opens a bug once they have failed
for two minutes.

```ts
import type { Platform, Said } from '@yaks/chat'
import { holder } from '@yaks/chat/socket'
import { equal } from '@yaks/testing'

// A platform's steps: every frame is a message heard, and is acknowledged.
let socket: NonNullable<Platform['socket']> extends (c: string) => infer S ? S
  : never = {
    start: 0,
    url: () => 'wss://chat.example',
    step: (seen, frame) => ({
      state: Number(seen) + 1,
      send: ['ack'],
      heard: [frame as Said],
    }),
    beat: (seen) => ({ state: seen, send: ['ping'] }),
    ends: (code) => code == 4004 ? 'the credential was refused' : undefined,
  }
let heard: string[] = [], sent: string[] = []
let held = holder(socket, {
  heard: (said) => heard.push(...said.map((s) => s.text)),
})
let wire = { send: (text: string) => sent.push(text), close: () => {} }
await held.frame(wire, JSON.stringify({ text: 'hi' }))
held.beat(wire)
equal([held.url(), heard, sent], [
  'wss://chat.example',
  ['hi'],
  ['"ack"', '"ping"'],
])
equal(held.ended(4004), 'the credential was refused')
```

`listener` runs that loop. A host gives it the platform, the credential and how
to open a socket, and calls `alarm()` on a timer:

```ts
import type { Platform, Said } from '@yaks/chat'
import { listener } from '@yaks/chat/listen'
import { equal } from '@yaks/testing'

let platform: Platform = {
  name: 'echo',
  title: 'Echo',
  limit: 2000,
  send: async () => ({}),
  socket: () => ({
    start: null,
    url: () => 'wss://chat.example',
    step: (state, frame) => ({ state, heard: [frame as Said] }),
    beat: (state) => ({ state }),
  }),
}
let receive: (event: { data?: unknown }) => unknown = () => {}
let heard: string[] = []
let bot = listener({
  platform,
  credential: async () => 'token',
  open: async () => ({
    send: () => {},
    close: () => {},
    addEventListener: (type, listen) => {
      if (type == 'message') receive = listen
    },
  }),
  heard: async (said) => void heard.push(...said.map((s) => s.text)),
  report: (error) => {
    throw error
  },
})
equal(await bot.alarm(), { open: true })
await receive({ data: JSON.stringify({ text: 'hi' }) })
equal(heard, ['hi'])
bot.close()
equal(bot.status(), { open: false })
```

## Voice rooms

A platform whose bot talks in voice rooms gives `voice`: `join(server, room)`,
the frame its socket sends to join a room, or to leave with `room` null, and the
`Line` (@yaks/phone) its relay streams a room's audio over, as a phone
provider's line streams a call's. Its socket's steps say who is in each voice
room (`voices`, each a `Voice{server, account, room, session, me?, bot?}`) and
where the bot's own audio goes once it joined one (`media`,
`Media{server, endpoint, token}`).

`asksIn(text, names)` (`@yaks/chat/voice`) says whether words ask for nothing
but to join a voice room, so a host can take its bot in before a model reads
them.

`voiceRooms()` (`@yaks/chat/voice`) keeps those for one bot, as pure steps:
`ask(server, room, stream)` and `leave(server)` from the host, `voices(all)` and
`media(m)` from the socket, each answering what the host does next, an `Act`:
`join` a room on the socket, hand a `relay` the session it joins with (`Joined`,
once the bot's session and media are both known), or let a room go (`left`). The
bot leaves a room once only bots are left in it. `where(server, account)` is the
room someone is in.

```ts
import { voiceRooms } from '@yaks/chat/voice'
import { equal } from '@yaks/testing'

let rooms = voiceRooms()
equal(rooms.ask('barn', 'loft', 'stream-1'), [
  { join: { server: 'barn', room: 'loft' } },
])
rooms.voices([
  { server: 'barn', account: 'bot', room: 'loft', session: 's', me: true },
  { server: 'barn', account: 'ann', room: 'loft', session: 'a' },
])
let [act] = rooms.media({
  server: 'barn',
  endpoint: 'voice.example',
  token: 't',
})
equal('relay' in act && act.relay.stream, 'stream-1')
// The last person leaves, so the bot does too.
equal(
  rooms.voices([{ server: 'barn', account: 'ann', room: null, session: 'a' }]),
  [{ join: { server: 'barn', room: null } }, { left: 'barn' }],
)
```

## Presses

A button on a bot's message (a `Reply`'s `controls`) that someone presses
arrives as a step's `pressed`: a `Press` naming the control's id, who pressed
it, the room and message, and what answering takes. A platform that answers a
press for its presser alone gives `presses` (`Presses`): `hold` takes it at
once, as the platform waits only moments, and `answer` says the `Answer`, words
and buttons, in its place. That is how something in a room reaches one person
alone (Discord's ephemeral messages, which a bot can send only in answer to a
press or a command).

Platforms: [@yaks/discord](../discord/README.md).

## Who answers

Whether a message is answered is never a platform's call. A platform says only
how it was `addressed`; the listener reads everything it hears, and answers when
it is addressed or the words are clearly for it, by the conversation logic every
channel shares (@yaks/session's `turn`, which a group text uses too).

## Queued direct messages

A direct message to a bot shared by many spaces waits in a queue until it
reaches a space of its sender's. A **seat** is that sender's place in one space:
the space, their role there, and whether it is their own. The host keeps each
waiting message in a component it declares,
`chat_dm{via, account, said, person, space, until}`.

- `admitDirect(tx, row, now, seated)` runs in the transaction that queues a
  message. It dates the row a week out, or answers null when that account
  already has `DIRECT_CAP` (20) waiting and `seated` says they have no space to
  take them.
- `expireDirect(g, now)` deletes the rows that are due and answers when the next
  one is (`nextDirect`), which the host sets its timer by. `dateDirect(row)`
  dates a row that has no `until`.

```ts
import { admitDirect, expireDirect, nextDirect } from '@yaks/chat'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let text = { type: 'string' }
let time = { type: 'string', format: 'date-time' }
let vocab = loadVocab({
  $defs: {
    created: { component: true, properties: { at: time } },
    chat_dm: {
      component: true,
      properties: {
        via: text,
        account: text,
        said: { type: 'object', additionalProperties: true },
        until: time,
      },
    },
  },
})
let g = graph({ storage: ram(vocab), vocab })
let now = Date.parse('2026-01-02T10:00:00Z')
let row = {
  entity: { eid: 'd1' },
  chat_dm: { via: 'discord', account: '7', said: { text: 'hi' } },
}
let queued = await admitDirect(g, row, now, () => false)
await g.apply([queued!])
equal(await nextDirect(g), Date.parse('2026-01-09T10:00:00Z'))
equal(await expireDirect(g, now + 8 * 86_400_000), null)
equal(await g.read('.chat_dm'), [])
```

`carryDirect(dm, host)` takes one waiting message to a space: the one its sender
names (`!space <slug> words`), else their own, else one they own, else one they
edit. The host answers the seats, holds the destination (`reserve`) so a retry
goes to the same one, forwards the words, and says why when it cannot (`link`,
`empty`, `usage`, `access`, `space`).

```ts
import { carryDirect } from '@yaks/chat'
import { equal } from '@yaks/testing'

let at = '2026-01-02T10:00:00Z'
let author = { id: '7', name: 'Ann' }
let sent: string[] = []
let carry = (text: string) =>
  carryDirect({ said: { id: '1', room: 'dm', author, at, text } }, {
    person: 'ann',
    seats: async () => [
      { own: false, role: 'editor', space: { eid: 's1', slug: 'barn' } },
      { own: true, role: 'owner', space: { eid: 's2', slug: 'ann' } },
    ],
    reserve: async () => true,
    forward: async (_person, space, said) =>
      void sent.push(`${space.slug}: ${said.text}`),
    explain: async (why) => void sent.push(why),
    done: async () => {},
  })
await carry('any eggs?')
await carry('!space barn feed the hens')
await carry('!space attic hello')
equal(sent, ['ann: any eggs?', 'barn: feed the hens', 'access'])
```

## Posting by webhook

`receive(request, hook, secret, arrived)` from `@yaks/chat/events` answers an
HTTP provider's webhook: it verifies the signature as `hook.scheme` says,
answers a challenge, and hands each message heard to `arrived`.

```ts
import type { Hook } from '@yaks/chat'
import { receive } from '@yaks/chat/events'
import { equal } from '@yaks/testing'

let hook: Hook = {
  scheme: { header: 'x-token', token: true },
  event: (body) => body as { challenge: string },
}
let ask = (token: string) =>
  receive(
    new Request('https://chat.example/hook', {
      method: 'POST',
      headers: { 'x-token': token },
      body: JSON.stringify({ challenge: 'abc' }),
    }),
    hook,
    'secret',
    async () => {},
  )
equal(await (await ask('secret')).text(), 'abc')
equal((await ask('wrong')).status, 401)
```

## Text helpers

```ts
import {
  chain,
  linked,
  mentioned,
  reading,
  recounted,
  type Said,
  since,
} from '@yaks/chat'
import { equal } from '@yaks/testing'

let author = { id: '7', name: 'Ann' }
let at = '2026-01-02T10:00:00Z'
let one: Said = { id: '1', room: 'r', author, at, text: 'is it done?' }
let two: Said = { ...one, id: '2', reply_to: '1', text: 'well?' }

// A room read back, a line each, and what came after the bot's last answer.
equal(recounted([one]), '[2026-01-02 10:00] (message 1) Ann: is it done?')
equal(since([one, two], '1'), [two])
// The messages a reply answers, oldest first.
equal(await chain(two, async (id) => id == '1' ? one : undefined), [one])

// A reply's links and names, written as the platform writes them.
equal(linked('[docs](https://a.example)'), 'docs (https://a.example)')
equal(
  mentioned('@Ann, done', [{ name: 'Ann', account: '7' }], (a) => `<@${a}>`),
  '<@7>, done',
)
// Which ids a path of a platform's API names.
equal(reading({ reads: ['rooms/{room}'] }, 'rooms/42'), { room: '42' })
```

## A host's bots

A host that keeps bots for many spaces lends this package a `ChatHost`
(`@yaks/chat/host`): the platforms it loads, the graph its connections are kept
in, its people and spaces, its credentials, and whoever answers. Every function
below takes it first.

- `chatters(host, from)` posts as the bot of a message's connection, and
  `appChatters(host, at)` only into the servers of a connection the app uses.
- `connected(host, connection)` starts the bot of a new connection listening and
  names it in its servers; `quiet(host, bot)` stops one a space brought.
- `Listening` (`@yaks/chat/bot-object`) is the object that holds one bot's
  socket and its voice rooms, over a storage with an alarm, as a Durable Object
  has. What it hears goes to `arrived`, `pressedOn` and `present`.
- `events(host, request, via)` takes in a platform that delivers by HTTPS.
- `linked(host, platform, id)` is the person who linked an account, and
  `guestOf` the guest it speaks as until someone does.
- `offers`, `reached` and `choose` are what a space's settings show and save.
  `ChatCard` (`@yaks/chat/ui`) draws one offer: buttons that add the bot and
  link the person's account, and the room heard in full on each server. The host
  says where each form posts (`adds`, `hears`).

## Exports

| Import                  | What it offers                                                     |
| ----------------------- | ------------------------------------------------------------------ |
| `@yaks/chat`            | `Platform` and its types, `kept`, `framing`, `recounted`, `pieces` |
| `@yaks/chat/vocab`      | the components above                                               |
| `@yaks/chat/effects`    | the `chat_post` effect                                             |
| `@yaks/chat/handed`     | chatters whose credentials are in another process                  |
| `@yaks/chat/client`     | `client`, `READ`, `parsed`                                         |
| `@yaks/chat/socket`     | `holder`                                                           |
| `@yaks/chat/listen`     | `listener`                                                         |
| `@yaks/chat/voice`      | `voiceRooms`                                                       |
| `@yaks/chat/events`     | `receive`                                                          |
| `@yaks/chat/host`       | `ChatHost`, what a host lends its bots                             |
| `@yaks/chat/bots`       | which bot speaks for a connection, and its servers and names       |
| `@yaks/chat/bot-object` | `Listening`                                                        |
| `@yaks/chat/arrivals`   | `events`, `arrived`, `pressedOn`, `carryDirect`, `linkedNow`       |
| `@yaks/chat/chatters`   | `chatters`, `appChatters`                                          |
| `@yaks/chat/reads`      | `recent`, `message`, `roomName`, `basicsOf`, `apiRead`             |
| `@yaks/chat/people`     | `linked`, `guestOf`, `directTo`, `sayDirect`, `ownLinks`           |
| `@yaks/chat/places`     | `offers`, `reached`, `choose`                                      |
| `@yaks/chat/ui`         | `ChatCard`, `ChatOffer`                                            |
| `@yaks/chat/accounts`   | `linkedAccounts`                                                   |
| `@yaks/chat/speaking`   | `serves`, `speaker`, `platformBot`                                 |

The root also holds the text helpers (`since`, `chain`, `linked`, `mentionable`,
`mentioned`, `posting`, `reading`, `setting`, `showing`, `confined`, `within`)
and the [queue of direct messages](#queued-direct-messages) (`carryDirect`,
`admitDirect`, `expireDirect`).

## Limits

This package opens no socket and keeps no credential: its host does. It names no
platform; [@yaks/discord](../discord/README.md) is one.
