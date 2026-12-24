// What an app's store gives @yaks/forms: its clock, the app it writes a
// sign-up and its letters as, where the app's pages are, the address an app's
// own people keep (@yaks/people), which of them a signed-in person is
// (recognized.ts), and how the sender first came to the app, which the edge
// hands on (@yaks/visits/arrival).
import { type Bundle, signed } from '@yaks/graph'
import type { Options } from '@yaks/forms/graph'
import { emailOf } from '@yaks/people/row'
import type { Stored } from './graph.ts'
import { stamp } from './directory.ts'
import { ARRIVED_HEADER } from '@yaks/platform/names'
import { arrived, unpacked } from '@yaks/visits/arrival'

/** Where an app's pages are served, from the address its letters leave under:
 * `<space>.<app>@<apex>`, or `<space>@<apex>` for the app that is the
 * space's home. */
/// siteOf('ward.app@yaks.app') -> 'https://ward.yaks.app/app/'
/// siteOf('ward@yaks.app') -> 'https://ward.yaks.app/'
/// siteOf(null) -> undefined
export let siteOf = (mail: string | null): string | undefined => {
  let [, name, apex] =
    /^([a-z0-9-]+(?:\.[a-z0-9-]+)?)@(.+)$/.exec(mail ?? '') ?? []
  let [space, app] = (name ?? '').split('.')
  return space ? `https://${space}.${apex}/${app ? `${app}/` : ''}` : undefined
}

/** The forms plugin's options in the store `at`: a store that holds no app
 * writes nothing. */
export let formsOptions = (
  at: Pick<Stored, 'app' | 'context' | 'env' | 'graph' | 'mail' | 'now'>,
): Options => ({
  now: at.now,
  post: (rows: Bundle[]) =>
    at.app ? at.graph.apply(signed(rows, { by: at.app })) : [],
  site: () => siteOf(at.mail()),
  addressOf: emailOf,
  arrived: (req) => {
    let came = unpacked(req.headers.get(ARRIVED_HEADER))
    return came && arrived(came)
  },
  // Matching a number needs the phone metadata, loaded only by a form that
  // asks who a signed-in person is.
  known: async (person) =>
    (await import('./recognized.ts')).recognized(at, person),
  // The app's directory row says it holds a form, so the sign-up tools ask
  // only the apps that do (operator-signup.ts) and wake no other store.
  held: async () => {
    let { STORE } = at.env
    if (!STORE || !at.app || at.context) return
    await stamp({ STORE }, {
      entities: [{
        entity: { eid: at.app },
        forms: { at: new Date(at.now()).toISOString() },
      }],
    })
  },
})
