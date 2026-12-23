// The platform tracker's word that its change feed moved, over one socket on
// the feed's own door. It says only that something moved: what did is the
// feed's next read (./changes.ts), so a frame lost with a connection costs a
// wait for the poll and never a bug.
import { type Clock, system } from '@yaks/fp'
import { address, platform, type Remote } from './remote.ts'
import { sign } from './ticket.ts'

/** The part of a WebSocket a follower uses. */
export type Line = Pick<
  WebSocket,
  'send' | 'close' | 'onopen' | 'onmessage' | 'onclose' | 'onerror'
>
export type Connect = (url: string, headers: Record<string, string>) => Line

// Deno's WebSocket takes headers, which keep the ticket out of the address.
let connect: Connect = (url, headers) =>
  new (WebSocket as unknown as {
    new (url: string, init: { headers: Record<string, string> }): Line
  })(url, { headers })

/** How often an open line is asked the time, and how long it may take to
 * open or to answer, in ms: one that says nothing for that long is over. */
export let PROBE = 30_000

/** Follow the change feed: `heard` runs as the line opens, since the feed may
 * have moved before, and each time the tracker says it moved. Rejects once
 * the line is over, for its caller to open another; resolves at `signal`. */
export let follow = (
  remote: Remote,
  open: Connect = connect,
  clock: Clock = system,
) =>
async (heard: () => void, signal: AbortSignal): Promise<void> => {
  let url = address(remote, 'changes', new URLSearchParams())
  url.protocol = url.protocol.replace('http', 'ws')
  let ticket = await sign({
    scope: platform,
    person: 'box-tracker',
    admin: true,
    exp: Math.floor(clock.now() / 1000) + 60,
  }, remote.secret!)
  if (signal.aborted) return
  let line = open(url.href, { authorization: `Bearer ${ticket}` })
  let over = Promise.withResolvers<void>()
  let stop = () => over.resolve()
  signal.addEventListener('abort', stop, { once: true })
  let spoke = false, cancel = () => {}
  let watch = () => {
    spoke = false
    cancel = clock.after(PROBE, () => {
      if (!spoke) return over.reject(Error('The change feed went quiet'))
      watch()
      line.send(JSON.stringify({ clock: clock.now() }))
    })
  }
  watch()
  line.onopen = () => {
    spoke = true
    heard()
  }
  line.onmessage = ({ data }) => {
    spoke = true
    if (JSON.parse(String(data)).changed) heard()
  }
  // Neither event's words are passed on: they can carry the address.
  line.onclose = line.onerror = () =>
    over.reject(Error('The change feed closed'))
  try {
    await over.promise
  } finally {
    cancel()
    signal.removeEventListener('abort', stop)
    line.onopen = line.onmessage = line.onclose = null
    // An error after this is the close of a line already given up.
    line.onerror = () => {}
    line.close()
  }
}
