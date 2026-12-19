import { opened, signed } from '@yaks/secrets/signed'
import { cookies } from '@yaks/workerd'

let NAME = 'jolly_rsvp'
let LABEL = 'jolly-rsvp'
let DAYS = 30

let key = (secret?: string) => {
  if (!secret) throw new Error('RSVP_SESSION_KEY is not configured')
  return secret
}

export let signin = (party: string, secret?: string, now = Date.now()) =>
  signed(LABEL, { party, expires: now + DAYS * 86400000 }, key(secret))

export let household = async (
  request: Request,
  secret?: string,
  now = Date.now(),
) => {
  let token = cookies(request)[NAME]
  if (!token) return null
  let claims = await opened<{ party?: unknown; expires?: unknown }>(
    LABEL,
    token,
    key(secret),
  )
  return typeof claims?.party === 'string' && Number(claims.expires) > now
    ? claims.party
    : null
}

export let cookie = (token: string) =>
  `${NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${
    token ? DAYS * 86400 : 0
  }`
