// The cookies this app signed for itself before households had passes. The last
// of them ends 30 days after that release; until then a page trades one that
// came from an invitation link for the household's pass (worker.js), and one that
// came from a typed address answers for the replies alone. After that, delete this file, its uses and
// the RSVP_SESSION_KEY connection (T-12994).
let NAMES = ['jolly_album', 'jolly_rsvp']
let bytes = (value) =>
  Uint8Array.from(
    atob(value.replaceAll('-', '+').replaceAll('_', '/')),
    (char) => char.charCodeAt(0),
  )

let partyIn = async (cookie, name, secret, now) => {
  let token = cookie.split(/;\s*/).find((pair) => pair.startsWith(name + '='))
    ?.slice(name.length + 1)
  let [payload, signature, extra] = token?.split('.') ?? []
  if (!payload || !signature || extra) return null
  try {
    let key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    )
    let valid = await crypto.subtle.verify(
      'HMAC',
      key,
      bytes(signature),
      new TextEncoder().encode(payload),
    )
    let claims = JSON.parse(new TextDecoder().decode(bytes(payload)))
    return valid && typeof claims.party === 'string' && claims.expires > now &&
        (claims.purpose ?? 'jolly_rsvp') === name
      ? claims.party
      : null
  } catch {
    return null
  }
}

export let oldHousehold = async (req, secret, now = Date.now()) => {
  let cookie = req.headers.get('cookie')
  if (!secret || !cookie) return null
  let [album, rsvp] = await Promise.all(
    NAMES.map((name) => partyIn(cookie, name, secret, now)),
  )
  return album || rsvp ? { party: rsvp ?? album, album } : null
}

export let dropOld = (headers) => {
  for (let name of NAMES) {
    headers.append(
      'set-cookie',
      `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    )
  }
}
