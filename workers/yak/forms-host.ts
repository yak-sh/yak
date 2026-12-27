// What an app's store gives @yaks/forms: its clock, the app it writes a
// sign-up and its letters as, where the app's pages are, the address an app's
// own people keep (@yaks/people), which of them a signed-in person is
// (recognized.ts), and how the sender first came to the app, which the edge
// hands on (@yaks/visits/arrival).
import { type Bundle, signed } from '@yaks/graph'
import type { Options } from '@yaks/forms/graph'
import type { SignupHost } from '@yaks/forms/signup'
import { emailOf } from '@yaks/people/row'
import type { Namespace } from '@yaks/durable-object/door'
import type { Stored } from './facets/store.ts'
import { stamp } from './directory.ts'
import { ARRIVED_HEADER } from '@yaks/platform/names'
import { siteOf } from '@yaks/platform/app-letters'
import { arrived, unpacked } from '@yaks/visits/arrival'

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
  // only the apps that do (@yaks/operator/operator-signup) and wake no other store.
  held: async () => {
    let { STORE } = at.env
    if (!STORE || !at.app || at.context) return
    await formed({ STORE }, at.app, at.now())
  },
})

/** What the store `at` lends a sign-up held in it by text, and its people's
 * private calendars (@yaks/forms/signup, @yaks/forms/feed). */
export let signupHost = (
  at: Pick<Stored, 'app' | 'env' | 'graph' | 'now'>,
): SignupHost => {
  let people = () => import('./recognized.ts')
  let recognized = async (person: string) =>
    (await people()).recognized(at, person)
  let proved = async (person: string) => (await people()).proved(at, person)
  return {
    graph: at.graph,
    app: at.app,
    now: at.now,
    recognized,
    proved,
    // A text claims a phone; only what the platform proved joins the app's own
    // people.
    known: async (person) => {
      let [row, { phone }, { withPhone }] = await Promise.all([
        recognized(person),
        proved(person),
        import('@yaks/people'),
      ])
      return phone ? withPhone(row, phone) : {}
    },
  }
}

/** Mark in the directory that the app `app` holds a form. */
export let formed = (
  env: { STORE: Namespace },
  app: string,
  now: number,
): Promise<unknown> =>
  stamp(env, {
    entities: [{
      entity: { eid: app },
      forms: { at: new Date(now).toISOString() },
    }],
  })
