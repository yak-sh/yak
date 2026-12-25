// The person's own pages (their settings, the friends dock) lend @yaks/draft
// yaks.app's authenticated text-only door (workers/yak settings-draft.ts),
// each under a scope of its own.
import {
  type BrowserDrafts,
  browserDrafts,
  type BrowserOpts,
} from '@yaks/draft/browser'
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { credentialDraftPlace } from './credential-draft-place.ts'

// A session that ended sends the door's fetch on to the sign-in page, whose
// HTML is no answer: the person is asked to sign in again.
let signedOut = (response: Response) =>
  response.redirected && new URL(response.url).pathname == '/login'
    ? new CallError(
      'arguments',
      'Sign in again to sync your settings draft. A recovery copy is kept on this device.',
    )
    : null

export let settingsDrafts = (
  opts: BrowserOpts & { scope: string },
): BrowserDrafts => {
  let url = new URL('/manage/account/profile', location.href)
  url.search = new URLSearchParams({ 'settings-draft': '1', scope: opts.scope })
    .toString()
  let report = opts.report ?? ((error: unknown) => {
    queueMicrotask(() => {
      throw error
    })
  })
  let listeners = new Set<(rows: Bundle[]) => void>()
  let rows: Bundle[] = []
  let read = fetch(url, { signal: AbortSignal.timeout(10_000) })
    .then(async (response) => {
      let out = signedOut(response)
      if (out) throw out
      if (response.status != 200) {
        throw new Error(
          'Your settings draft could not sync. A recovery copy is kept on this device.',
        )
      }
      let answer = await response.json() as {
        person: string
        bundles: Bundle[]
      }
      rows = answer.bundles
      for (let hear of listeners) hear(rows)
      return answer
    })
  // Identity may already be supplied; the read still reports its own failure.
  read.catch(report)
  let desk = browserDrafts(
    {
      me: () => read,
      apply: async (bundles) => {
        let response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ bundles }),
          signal: AbortSignal.timeout(10_000),
        })
        let out = signedOut(response)
        if (out) throw out
        if (response.status != 200) {
          throw new Error(
            bundles.some((b) =>
                credentialDraftPlace((b.draft as { place?: unknown })?.place)
              )
              ? 'Your key draft could not sync. The key draft is kept until you close the tab.'
              : 'Your settings draft could not sync. A recovery copy is kept on this device.',
          )
        }
        return response.json()
      },
      subscribe: (_query, hear) => {
        listeners.add(hear)
        hear(rows)
        return () => {
          listeners.delete(hear)
        }
      },
    },
    opts.scope,
    { ...opts, report, volatile: credentialDraftPlace },
  )
  let place = (key: string) => `settings:${opts.scope}:${key}`
  return {
    has: (key) => desk.has(place(key)),
    // Its keys, as its callers name them.
    places: () =>
      desk.places().filter((p) => p.startsWith(place(''))).map((p) =>
        p.slice(place('').length)
      ),
    ready: desk.ready,
    follow: desk.follow,
    text: (key) => desk.text(place(key)),
    type: (key, text) => desk.type(place(key), text),
    restore: (key, text, over) => desk.restore(place(key), text, over),
    flush: (key) => desk.flush(place(key)),
    spend: (key, also, opts) =>
      desk.spend(place(key), also, { ...opts, with: opts?.with?.map(place) }),
    bind: (field, key) => desk.bind(field, place(key)),
    close: () => {
      desk.close()
      listeners.clear()
    },
  }
}
