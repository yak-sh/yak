let encoder = new TextEncoder()
let encode = (value) =>
  btoa(value).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
let decode = (value) => atob(value.replaceAll('-', '+').replaceAll('_', '/'))
let key = (secret) => {
  if (!secret) throw new Error('RSVP_SESSION_KEY is not configured')
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

export async function hashed(value) {
  let bytes = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return [...new Uint8Array(bytes)].map((byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

export async function signed(
  party,
  secret,
  now = Date.now(),
  purpose = 'jolly_rsvp',
) {
  let payload = encode(
    JSON.stringify({
      party,
      expires: now + 30 * 86400000,
      ...(purpose !== 'jolly_rsvp' ? { purpose } : {}),
    }),
  )
  let signature = await crypto.subtle.sign(
    'HMAC',
    await key(secret),
    encoder.encode(payload),
  )
  return payload + '.' +
    encode(String.fromCharCode(...new Uint8Array(signature)))
}

export async function household(
  cookie,
  secret,
  now = Date.now(),
  purpose = 'jolly_rsvp',
) {
  let token = cookie?.split(/;\s*/).find((pair) =>
    pair.startsWith(purpose + '=')
  )?.slice(purpose.length + 1)
  if (!token) return null
  let [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra) return null
  let bytes, claims
  try {
    bytes = Uint8Array.from(decode(signature), (char) => char.charCodeAt(0))
    claims = JSON.parse(decode(payload))
  } catch {
    return null
  }
  if (
    typeof claims.party !== 'string' || !(claims.expires > now) ||
    (claims.purpose ?? 'jolly_rsvp') !== purpose
  ) return null
  let valid = await crypto.subtle.verify(
    'HMAC',
    await key(secret),
    bytes,
    encoder.encode(payload),
  )
  return valid ? claims.party : null
}

export let cookie = (token, purpose = 'jolly_rsvp') =>
  `${purpose}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${
    token ? 2592000 : 0
  }`
