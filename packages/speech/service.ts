// An AudioSocket listener for the phone system. SIP and RTP stay in Asterisk.
// A call talks with only the approved instructions, without graph tools or
// the operator's private conversation.
import WebSocket from 'ws'
import {
  FAILURE,
  HANGUP,
  mulaw,
  packet,
  packets,
  PCM,
  pcm,
  TALK_ID,
} from './audio-socket.ts'
import type { Observe } from '@yaks/outside'
import {
  exactly,
  type Fired,
  Lost,
  type Open,
  OPENAI,
  type Talk,
  talk,
} from './mod.ts'

export type Options = {
  audioSocket?: {
    port: number
    key: string
    model?: string
    voice?: string
    greeting?: string
    instructions: string
  }
}

type Host = { report?: (error: unknown) => unknown; observed?: Observe }
type Line = NonNullable<Options['audioSocket']>
type Heard = (who: 'caller' | 'agent', text: string) => void
type Socket = Pick<Deno.Conn, 'readable' | 'write' | 'close'>
let FRAME = 160

/** The model's socket, its key in a header. A provider that answers in place
 * of opening it says so with its HTTP status, which `ws` tells in words. */
export let opening = (
  make: (url: string, headers: Record<string, string>) => WebSocket = (
    url,
    headers,
  ) => new WebSocket(url, { headers }),
): Open =>
(url, { authorization, header = 'authorization' }) => {
  let socket = make(url, { [header]: authorization })
  return {
    send: (data) => socket.send(data),
    close: (code, reason) => socket.close(code, reason),
    addEventListener: (type, f) =>
      socket.addEventListener(type as 'message', (event) => {
        let { message = '' } = event as { message?: string }
        let status = /^Unexpected server response: (\d+)$/.exec(message)?.[1]
        f(
          status
            ? { status: Number(status), reason: `it answered ${status}` }
            : event as Fired,
        )
      }),
  }
}

/** One call's speech stream, clocked in 20 ms frames for the phone system. */
export let call = async (
  socket: Socket,
  line: Line,
  signal: AbortSignal,
  heard?: Heard,
  speak = talk,
  observe?: Observe,
): Promise<void> => {
  let model: Talk | undefined
  let ended = false
  let sending = false
  let audio: Uint8Array[] = []
  let tail = new Uint8Array()
  let failure: unknown
  let stop = () => {
    if (ended) return
    ended = true
    model?.close()
    try {
      socket.close()
    } catch (error) {
      // A readable that reached EOF has already closed its socket.
      if (!(error instanceof Deno.errors.BadResource)) throw error
    }
  }
  let fail = (error: unknown) => {
    failure = error
    stop()
  }
  signal.addEventListener('abort', stop, { once: true })
  let send = setInterval(async () => {
    if (sending || ended || !audio.length) return
    sending = true
    try {
      let bytes = packet(PCM, pcm(audio.shift()!))
      while (bytes.length) bytes = bytes.subarray(await socket.write(bytes))
    } catch (error) {
      if (!ended) fail(error)
    } finally {
      sending = false
    }
  }, 20)
  try {
    if (signal.aborted) return
    for await (let { type, body } of packets(socket.readable)) {
      if (type == HANGUP) break
      if (type == FAILURE) {
        throw new Error('The phone system ended its media stream.')
      }
      if (!model) {
        if (type != TALK_ID || body.length != 16) {
          throw new Error('AudioSocket did not start with its call identifier.')
        }
        model = speak({
          provider: OPENAI,
          key: line.key,
          model: line.model ?? 'gpt-live-1.2',
          voice: line.voice,
          fallback: false,
          open: opening(),
          observe,
          format: { encoding: 'mulaw', rate: 8000 },
          instructions: line.instructions,
          opens: line.greeting && exactly(line.greeting),
          told: {
            audio: (bytes) => {
              let joined = new Uint8Array(tail.length + bytes.length)
              joined.set(tail)
              joined.set(bytes, tail.length)
              let i = 0
              for (; i + FRAME <= joined.length; i += FRAME) {
                audio.push(joined.subarray(i, i + FRAME))
              }
              tail = joined.subarray(i)
            },
            over: () => {
              audio = []
              tail = new Uint8Array()
            },
            call: () => Promise.resolve('Tools are unavailable on this line.'),
            delegate: () =>
              Promise.resolve(
                'Answer using only the approved material for this call. If it does not answer the question, say so.',
              ),
            heard: heard && ((words) => heard('caller', words)),
            said: heard && ((words) => heard('agent', words)),
            lost: (why) =>
              fail(new Lost(`Phone voice lost: ${why.message}`, why)),
            refused: (reason) =>
              fail(new Error(`Phone voice refused: ${reason}`)),
          },
        })
      } else if (type == PCM) model.send(mulaw(body))
    }
  } catch (error) {
    if (!ended) throw error
  } finally {
    clearInterval(send)
    signal.removeEventListener('abort', stop)
    stop()
  }
  if (failure) throw failure
}

/** Keep the loopback media socket open while this role is running. */
export let service = async (
  host: Host,
  { audioSocket: line }: Options = {},
  signal: AbortSignal = AbortSignal.abort(),
): Promise<void> => {
  if (signal.aborted || !line) return
  if (!line.key || !line.instructions.trim()) {
    throw new Error(
      'The phone voice needs a model key and approved instructions.',
    )
  }
  // A replacement can bind before the process holding this role stops.
  let at = {
    hostname: '127.0.0.1',
    port: line.port,
    reusePort: true,
  }
  let listener = Deno.listen(at)
  let stop = () => listener.close()
  signal.addEventListener('abort', stop, { once: true })
  try {
    for await (let socket of listener) {
      void call(socket, line, signal, undefined, talk, host.observed)
        .catch((error) => {
          if (host.report) host.report(error)
          else console.error(error)
        })
    }
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
