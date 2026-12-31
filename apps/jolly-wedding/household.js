// Which household a visitor answers for. A household's way in is a pass, which
// the platform checks on every request and names in `x-yak-passes`; its
// `household{party}` says whose it is. Only an invitation link gives one: the
// link sent long ago, or the one mailed to an address on the list
// (link-mail.js).
import { oldHousehold } from './old-cookie.js'

export let read = async (door, query) => {
  let answer = await door.fetch('/query?' + new URLSearchParams({ q: query }))
  if (!answer.ok) throw new Error(`Wedding read failed (${answer.status})`)
  return answer.json()
}

export let write = (door, entities) =>
  door.fetch('/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entities }),
  })

export let hashed = async (value) => {
  let bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  )
  return [...new Uint8Array(bytes)].map((byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

/** The invitation holding this `code` or `email`, which are kept hashed. */
export let invitation = async (env, field, value) => {
  if (typeof value !== 'string' || !value || value.length > 1024) return null
  let found = await read(
    env.APP,
    `.invitation.${field}=${await hashed(value)} ?link_asks .limit=2`,
  )
  return found.length === 1 ? found[0] : null
}

export let household = async (req, env) => {
  let ids = (req.headers.get('x-yak-passes') || '').split(',').filter(Boolean)
  let rows = ids.length
    ? await read(env.APP, `.entity.eid=${ids.join(',')} .household`)
    : []
  // The newest pass comes first in the header.
  let held = ids.flatMap((id) => rows.filter((row) => row.entity.eid === id))
    .map((row) => row.household)
  if (held.length) {
    return { party: held[0].party, album: held[0].party, door: env.STORE }
  }
  let old = await oldHousehold(req, env.RSVP_SESSION_KEY)
  return old && { ...old, door: env.APP, old: true }
}

/** The link that gives a browser this household's pass and lands on `page`. */
export let linkFor = async (env, party, page = '') => {
  let query = `.household.party=${JSON.stringify(party)} .limit=1`
  let [row] = await read(env.APP, query)
  if (!row) {
    let guests = `.guest.party=${JSON.stringify(party)}`
    let made = await write(env.APP, [{
      household: { party },
      pass: { read: guests, write: guests },
    }])
    if (!made.ok) throw new Error(`Wedding pass failed (${made.status})`)
    ;[row] = await read(env.APP, query)
  }
  let answer = await env.APP.fetch(
    `/pass/${row.entity.eid}?` + new URLSearchParams({ page }),
  )
  if (!answer.ok) throw new Error(`Wedding link failed (${answer.status})`)
  return new URL((await answer.json()).link)
}
