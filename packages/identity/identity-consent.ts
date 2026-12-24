import { opened, seal } from '@yaks/platform/seal'

// The consent form's own token: this person, this authorize request, the next
// hour, sealed for nothing but this (lib/token.ts). The Allow button is the
// one form here that grants a stranger a year of access, so it does not rest
// on the origin check alone: a POST that did not come from the page drawn for
// this person and this request is refused (T-37874).
let CONSENT = 60 * 60

type Consent = { person: string; q: string; exp: number }

export let consenting = (
  secret: string,
  person: string,
  q: string,
): Promise<string> =>
  seal(
    'consent',
    {
      person,
      q,
      exp: Math.floor(Date.now() / 1000) + CONSENT,
    } satisfies Consent,
    secret,
  )

export let consented = async (
  secret: string,
  person: string,
  q: string,
  token: string,
): Promise<boolean> => {
  let c = token ? await opened<Consent>('consent', token, secret) : null
  return !!c && c.person == person && c.q == q &&
    typeof c.exp == 'number' && c.exp * 1000 > Date.now()
}
