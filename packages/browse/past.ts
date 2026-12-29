// Historical reads do not land in the live replica: the same eid can be
// open both as it was and as it is.
import { useEffect, useState } from 'react'
import { caught } from '@yaks/client/caught'
import type { PastAnswer } from '@yaks/inspect'
import { base, config } from './live.ts'

let reading = async (
  id: string,
  at: string | undefined,
  signal: AbortSignal,
): Promise<PastAnswer> => {
  let url = new URL('/web/past', base())
  url.searchParams.set('id', id)
  if (at != null) url.searchParams.set('at', at)
  let response = await fetch(url, { signal })
  // Other mounts may not serve this plugin route at all.
  if (
    response.status == 404 ||
    !response.headers.get('content-type')?.includes('application/json') &&
      response.ok
  ) {
    return { state: 'fallback' }
  }
  if (!response.ok) return { state: 'failed' }
  return await response.json() as PastAnswer
}

/** A one-shot historical read for the currently mounted page. */
export let usePast = (eid: string, at?: string): PastAnswer => {
  let key = JSON.stringify([eid, at])
  let [got, set] = useState<{ key: string; answer: PastAnswer }>()
  useEffect(() => {
    if (!config.host) return
    let cancel = new AbortController()
    let done = (answer: PastAnswer) => {
      if (!cancel.signal.aborted) set({ key, answer })
    }
    void reading(eid, at, cancel.signal).then(
      done,
      (error) => {
        if (cancel.signal.aborted) return
        caught(error, 'historical version')
        done({ state: 'failed' })
      },
    )
    return () => cancel.abort()
  }, [eid, at, key])
  if (!config.host) return { state: 'fallback' }
  return got?.key == key ? got.answer : { state: 'pending' }
}
