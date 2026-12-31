// A service that takes a short-lived token its caller signs, in place of the
// key itself (App Store Connect), as data: which of the integration's fields
// the token is made of. The key signs here and is never sent.
import { signedToken } from '@yaks/oauth'

/** The fields a token is signed with, by name, and the audience it names. */
export type Signs = {
  /** the field holding the key's id */
  id: string
  /** the field holding who issues the token */
  issuer: string
  /** the field holding the PKCS #8 private key */
  key: string
  /** the audience the service takes a token for */
  audience: string
}

/** The header a request carries, signed at `now` from the credential's
 * `values`; none where one of them is missing. */
export let signedHeaders = async (
  { id, issuer, key, audience }: Signs,
  values: Record<string, string> = {},
  now?: number,
): Promise<Record<string, string> | undefined> => {
  let [kid, iss, pem] = [id, issuer, key].map((f) => values[f]?.trim())
  if (!kid || !iss || !pem) return undefined
  let token = await signedToken(
    { id: kid, issuer: iss, pem },
    { aud: audience },
    now,
  )
  return { authorization: `Bearer ${token}` }
}
