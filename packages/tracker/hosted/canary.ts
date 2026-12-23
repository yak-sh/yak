// A deploy's side of its canary: published at the tracker's own doors, asked
// after until it is grouped, and reported when it never is (./worker.ts).
import { canaryHeaders } from './auth.ts'

/** The tracker's answer that this build's canary failed, not still on its way. */
export class Failed extends Error {}

export type Canary = {
  /** Whether it arrived; throws {@link Failed} when the tracker says it failed. */
  arrived: () => Promise<boolean>
  /** Tell the tracker it did not arrive. */
  report: () => Promise<void>
}

// A fresh receipt proves this publication reached grouping, not an older one.
export let canary = (
  url: string,
  hash: string,
  secret: string,
  send: typeof fetch = fetch,
  timeout: (ms: number) => AbortSignal = AbortSignal.timeout,
  now: () => number = Date.now,
): Canary => {
  let eid: string | undefined
  let nonce = crypto.randomUUID()
  let at: string | undefined
  let next = -Infinity
  let door = (path: string) => {
    let address = new URL(path, url)
    address.searchParams.set('scope', 'platform')
    address.searchParams.set('hash', hash)
    return address
  }
  return {
    arrived: async (): Promise<boolean> => {
      if (now() >= next) {
        at ??= new Date(now()).toISOString()
        next = now() + 30_000
        let publication = door('/canary')
        publication.searchParams.set('nonce', nonce)
        publication.searchParams.set('at', at)
        let response = await send(publication, {
          method: 'POST',
          headers: await canaryHeaders(secret, hash, now()),
          signal: timeout(5000),
        })
        if (response.ok) eid = (await response.json() as { eid?: string }).eid
      }
      if (!eid) return false
      let probe = door('/canary')
      probe.searchParams.set('eid', eid)
      let response = await send(probe, {
        headers: await canaryHeaders(secret, hash, now()),
        signal: timeout(5000),
      })
      if (!response.ok) return false
      let answer = await response.json() as {
        failed?: boolean
        arrived?: boolean
      }
      if (answer.failed) throw new Failed('tracker canary failed')
      return answer.arrived === true
    },
    // The tracker reads why itself; the build says only which canary.
    report: async () => {
      let missing = door('/canary/missing')
      missing.searchParams.set('nonce', nonce)
      let response = await send(missing, {
        method: 'POST',
        headers: await canaryHeaders(secret, hash, now()),
        signal: timeout(30_000),
      })
      if (!response.ok) {
        throw Error(
          `tracker canary missing, and reporting it failed: ${response.status}`,
        )
      }
    },
  }
}
