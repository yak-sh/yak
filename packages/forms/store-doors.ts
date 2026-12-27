// The doors an app's store answers for its forms: a sign-up held in a
// conversation, a person's calendar by its token, and the forms themselves.
// The host lets in only the kernel, which vouches for the person.
import type { Handler, Route } from '@yaks/api/routed'
import { FORM } from './routes.ts'
import type { SignupHost } from './signup.ts'

/** What a store lends the doors of its forms. */
export type FormDoorsHost = {
  signup: () => SignupHost
  /** answers one form (./routes.ts `door`) */
  form: Handler
}

/** The doors a store answers for its forms. */
export let formDoors = (host: FormDoorsHost): Route[] => [
  {
    method: '*',
    path: '/signup',
    handle: async (request) =>
      (await import('./signup.ts')).signupIn(request, host.signup()),
  },
  {
    method: '*',
    path: '/calendar',
    handle: async (request) =>
      (await import('./feed.ts')).calendarIn(request, host.signup()),
  },
  { method: '*', path: `${FORM}*`, handle: host.form },
]
