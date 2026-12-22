# @yaks/discord-voice

A relay that joins a Discord voice room for its host and streams the room's
audio both ways over a WebSocket, as a phone provider streams a call's. A
Discord voice room needs UDP and Discord's end-to-end encryption (DAVE), which a
Cloudflare Worker cannot hold, so this is a small process of its own. It speaks
Discord's voice protocol with
[@discordjs/voice](https://discord.js.org/docs/packages/voice),
[@snazzah/davey](https://www.npmjs.com/package/@snazzah/davey) for DAVE and
opusscript for Opus. It holds no bot token and no model key.

Three terms:

- The **relay** is this process.
- The **host** is the server that asks the relay to join a room and takes its
  audio.
- The **stream** is the WebSocket the relay opens to the host for one room. Its
  frames are the JSON [@yaks/discord](../discord/README.md)'s `line` reads.

## How a room is joined

1. The host's own Gateway socket sends `join(server, room)` (@yaks/discord), and
   Discord answers with the bot's voice session and its voice server
   (@yaks/chat/voice `voiceRooms` keeps both).
2. The host posts them to the relay's `/join` with the `wss://` address the
   room's audio streams to, carrying `authorization: Bearer <RELAY_KEY>`.
3. The relay connects to the voice server and opens the stream. It sends the
   room's audio, everyone mixed, every 100 ms, silence included, so the host can
   tell a quiet room from a lost line; who began speaking as `speaking{user}`;
   and plays what the host sends once the room's connection is ready.
4. A second join for the same server follows Discord to a new voice server with
   the same stream. A stream that drops is opened again while the room is held.
   The relay lets a room go when the host posts `/leave`, when Discord lets it
   go, or when the host refuses its stream, and tells the stream it stopped.

`GET /` answers how many rooms it holds.

```ts
import { joined } from '@yaks/discord-voice'
import { equal } from '@yaks/testing'

let join = {
  server: 's',
  room: 'r',
  me: 'm',
  session: 'x',
  endpoint: 'e',
  token: 't',
  stream: 'wss://yaks.app/discord/stream?call=1',
}
equal(joined(join, ['yaks.app']), join)
equal(
  joined({ ...join, stream: 'wss://evil.example/x' }, ['yaks.app']),
  'The stream goes to evil.example, which this relay does not serve.',
)
```

## Audio

`./audio.ts` is the pure part: `mixed(frames)`, one 20 ms frame of 48 kHz stereo
from each speaker made into 24 kHz mono; `widener()`, the host's 24 kHz mono
made into Discord's 48 kHz stereo a chunk at a time; `frames(size)`, a queue cut
into frames, the last drained padded; `sent(data)` and `say`, the line's frames;
and `joined(body, hosts)`, a join read, refused unless its stream goes to a host
the relay serves.

```ts
import { FRAME, frames, mixed, say, sent, widener } from '@yaks/discord-voice'
import { equal } from '@yaks/testing'

let pcm = (...s: number[]) => new Uint8Array(new Int16Array(s).buffer)
let read = (b: Uint8Array) => [...new Int16Array(b.buffer)]

// Two speakers' 20 ms frames, mixed into one.
let tone = (v: number) =>
  new Uint8Array(new Int16Array(FRAME * 2).fill(v).buffer)
equal(read(mixed([tone(100), tone(50)])).slice(0, 2), [150, 150])

// The host's mono, made into Discord's stereo at twice the rate.
equal(read(widener()(pcm(0, 100))), [0, 0, 50, 50])

let queue = frames(4)
queue.put(new Uint8Array([1, 2, 3, 4, 5]))
equal(queue.take(), new Uint8Array([1, 2, 3, 4]))
equal(queue.drain(), new Uint8Array([5, 0, 0, 0]))

equal(say.speaking('u1'), '{"event":"speaking","user":"u1"}')
equal(sent('{"event":"mark","name":"m1"}'), { mark: 'm1' })
```

## Running it

```sh
RELAY_KEY=… RELAY_HOSTS=yaks.app PORT=8080 deno run -A packages/discord-voice/relay.ts
```

`RELAY_HOSTS` is the comma-separated list of hostnames a stream may go to
(default `yaks.app`) and `PORT` the port it listens on (default 8080). `./relay`
exports `serve({key, hosts, port})`, `enter(join)` and `leave(server)`.

This example does not run: `serve` listens on a port, and joining a room opens
UDP to one of Discord's voice servers with the token Discord gave the host.

```ts ignore
import { leave, serve } from '@yaks/discord-voice/relay'

serve({ key: 'relay-key', hosts: ['yaks.app'], port: 8080 })

// The host asks it to join; `join` is what `joined` reads above.
await fetch('http://localhost:8080/join', {
  method: 'POST',
  headers: { authorization: 'Bearer relay-key' },
  body: JSON.stringify(join),
})

leave(join.server) // or POST /leave with {server}
```

`deploy.sh` puts it on one Compute Engine e2-micro (Google Cloud's free tier in
us-central1), behind Caddy at `<address>.sslip.io`, as a systemd service, and
puts yaks.app's `VOICE_RELAY` and `VOICE_RELAY_KEY` secrets. Run it again to
update.

What it costs: the VM and its address are free under the free tier, and about
$10 a month outside it. A room's audio leaves Google at about 0.2 GB an hour of
talk, $0.12 a GB past the first GB a month.
