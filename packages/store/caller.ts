// Who is calling an app's Worker, as yaks.app vouched for them: a signed-in
// person, the browser (instrument) a visitor uses, and the browsers a person
// has signed in from, which keep what they made before signing in theirs.
import { owns } from '@yaks/member'
import { Refusal } from './mod.ts'

/** The caller yaks.app vouched for. */
export type Who = {
  person?: string | null
  via?: string | null
  browsers?: string[]
}

let uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

/** The caller of `request`, from the platform's vouch headers. */
export let who = (request: Request): Who => {
  let person = request.headers.get('x-yak-person')
  return {
    person,
    via: request.headers.get('x-yak-via'),
    ...(person
      ? {
        browsers: (request.headers.get('x-yak-browsers') ?? '').split(',')
          .map((id) => id.trim()).filter((id) => uuid.test(id)),
      }
      : {}),
  }
}

/** Whether `caller` may read a row kept for `access`: its owner, or the
 * visitor whose browser started it. */
export let allowed = (
  access: { owner?: string; via?: string },
  caller: Who,
): boolean =>
  owns({ by: access.owner, via: access.via }, {
    by: caller.person,
    via: caller.via,
    browsers: caller.browsers,
  })

/** Who a new private row is kept for: the person, else their browser. */
export let principal = (caller: Who): { owner?: string; via?: string } => {
  if (!caller.person && !caller.via) {
    throw new Refusal('Open this page again to start a saved draft.', 401)
  }
  return {
    ...(caller.person ? { owner: caller.person } : {}),
    ...(caller.via ? { via: caller.via } : {}),
  }
}
