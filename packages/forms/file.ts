import { type Ask, uploading } from '@yaks/blob/browser'
import { caught } from '@yaks/client/caught'
import {
  type UploadOptions,
  type UploadQueue,
  uploads,
} from '@yaks/client/uploads'
import { type Clock, system } from '@yaks/fp'

/** Sends a file to its question's app; resolves to its blob reference or refusal. */
export type Upload = (
  at: string,
  question: string,
  file: File,
) => Promise<{ eid: string } | string>

/** How one file goes: the fetch it is sent with, and the share of its bytes
 * the door holds as they arrive, from 0 to 1. */
export type Sending = {
  request?: typeof fetch
  progress?: (share: number) => void
  clock?: Clock
  /** Where the page says it is `online` again (the window). */
  events?: EventTarget
  online?: () => boolean
}

/** The blob door alongside the form, including another app's absolute door. */
export let blobAt = (
  at: string,
  question: string,
  base: string | undefined = globalThis.document?.baseURI ||
    globalThis.location?.href,
): string => {
  let url = new URL(at, base)
  let form = decodeURIComponent(url.pathname.split('/').pop()!)
  url.pathname = url.pathname.replace(/\/form\/[^/]+$/, '/blob')
  url.search = new URLSearchParams({ form, question }).toString()
  url.hash = ''
  return url.href
}

/** A refusal from the door, in its own words where it gave some. */
class Refused extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

/** An answer that may change if asked again: a server failure, or a door
 * busy for now, which may say how long to wait. */
class Busy extends Error {
  constructor(message: string, public status: number, public after?: number) {
    super(message)
  }
  get retry() {
    return { after: this.after }
  }
}
let refusal = (text: string) => {
  try {
    let said = JSON.parse(text)
    return said.message || said.error?.message || text
  } catch {
    return text || 'That file did not upload. Try again.'
  }
}

// A part cut off by the connection is sent again, up to eight times, once
// the page is back online, each wait doubling to fifteen seconds unless the
// door said how long; a refusal is not.
let patient = (
  clock: Clock,
  events: EventTarget | undefined,
  online: () => boolean,
) =>
async <T>(call: () => Promise<T>): Promise<T> => {
  for (let tries = 1;; tries++) {
    try {
      return await call()
    } catch (error) {
      if (error instanceof Refused || tries == 8) throw error
      if (!online() && events) {
        await new Promise((on) =>
          events.addEventListener('online', on, { once: true })
        )
      }
      let wait = error instanceof Busy && error.after != null
        ? error.after
        : Math.min(15_000, 1000 * 2 ** (tries - 1))
      await new Promise((on) => clock.after(wait, () => on(null)))
    }
  }
}

// A door busy for now, or a request that took too long: asked again.
let BUSY = [408, 425, 429]

let doorFor = (at: string, question: string, request: typeof fetch): Ask => {
  let door = new URL(blobAt(at, question))
  return async (path, init) => {
    let url = new URL(door)
    url.pathname = door.pathname.replace(/blob$/, path)
    let r = await request(url.href, init)
    if (r.ok) return r.json()
    let text = (await r.text()).trim()
    // A server failure may pass, and a busy door; each is tried again.
    if (r.status >= 500 && r.status != 501 || BUSY.includes(r.status)) {
      let after = Number(r.headers.get('retry-after'))
      throw new Busy(
        refusal(text),
        r.status,
        after > 0 ? after * 1000 : undefined,
      )
    }
    throw new Refused(refusal(text), r.status)
  }
}

/** Browser storage and transport for a form's pending file answers. */
export type FileOptions =
  & Pick<UploadOptions, 'indexedDB' | 'events' | 'online' | 'clock'>
  & { request?: typeof fetch }

/** One draft's uploads. The stored answer path includes each repeat index.
 * Only its final question id is sent to the form's own blob door. */
export let fileQueue = (
  at: string,
  draft: string,
  { request = fetch, ...options }: FileOptions = {},
): UploadQueue => {
  let address =
    new URL(at, globalThis.document?.baseURI || globalThis.location?.href).href
  return uploads({
    ...options,
    scope: JSON.stringify(['form', address, draft]),
    keepReceipts: true,
    report: (error) => caught(error, 'uploading a form file'),
    ask: (path, init, _, file) => {
      if (!file) throw new Error('The upload has no file metadata')
      let question = JSON.parse(file.path).at(-1)
      return doorFor(address, question, request)(path, init)
    },
  })
}

/** The default upload: the chosen file's bytes to the form app's blob door,
 * in parts whatever its size (@yaks/blob/browser), each part tried again on
 * its own: a stranger's connection, or a filter on it, can fail a file sent
 * whole every time it is tried. */
export let upload = async (
  at: string,
  question: string,
  file: File,
  {
    request = fetch,
    progress,
    clock = system,
    events = 'addEventListener' in globalThis ? globalThis : undefined,
    online = () => globalThis.navigator?.onLine !== false,
  }: Sending = {},
): Promise<{ eid: string } | string> => {
  let ask = doorFor(at, question, request)
  try {
    let sent = await uploading(ask, patient(clock, events, online))(file, {
      parts: true,
      clock,
      progress: (part, parts) =>
        progress?.(Math.min(1, parts.length * part / file.size)),
    })
    progress?.(1)
    return { eid: sent.eid }
  } catch (error) {
    return error instanceof Refused
      ? error.message
      : 'That file did not upload. Check the connection and try again.'
  }
}
