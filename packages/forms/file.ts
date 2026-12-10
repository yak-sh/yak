import { uploading } from '@yaks/blob/browser'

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
let refusal = (text: string) => {
  try {
    let said = JSON.parse(text)
    return said.message || said.error?.message || text
  } catch {
    return text || 'That file did not upload. Try again.'
  }
}

// A part cut off by the connection is sent again, twice; a refusal is not.
let again = async <T>(call: () => Promise<T>): Promise<T> => {
  for (let tries = 1;; tries++) {
    try {
      return await call()
    } catch (error) {
      if (error instanceof Refused || tries == 3) throw error
    }
  }
}

/** The default upload: the chosen file's bytes to the form app's blob door,
 * in parts whatever its size (@yaks/blob/browser), each part tried again on
 * its own: a stranger's connection, or a filter on it, can fail a file sent
 * whole every time it is tried. */
export let upload = async (
  at: string,
  question: string,
  file: File,
  { request = fetch, progress }: Sending = {},
): Promise<{ eid: string } | string> => {
  let door = new URL(blobAt(at, question))
  let ask = async (path: string, init: RequestInit) => {
    let url = new URL(door)
    url.pathname = door.pathname.replace(/blob$/, path)
    let r = await request(url.href, init)
    if (r.ok) return r.json()
    let text = (await r.text()).trim()
    // A server failure may pass; it is tried again.
    if (r.status >= 500) throw new Error(refusal(text))
    throw new Refused(refusal(text), r.status)
  }
  try {
    let sent = await uploading(ask, again)(file, {
      parts: true,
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
