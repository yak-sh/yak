// Which household a visitor answers for. A household's way in is a pass, which
// the platform checks on every request and names in `x-yak-passes`; its
// `household{party, opens}` says whose it is. `opens: 'album'` comes from the
// invitation link, and `'replies'` from an email address alone, which anyone
// may know, so it never opens the photos.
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

export let household = async (req, env) => {
  let ids = (req.headers.get('x-yak-passes') || '').split(',').filter(Boolean)
  let rows = ids.length
    ? await read(env.APP, `.entity.eid=${ids.join(',')} .household`)
    : []
  // The newest pass comes first in the header.
  let held = ids.flatMap((id) => rows.filter((row) => row.entity.eid === id))
    .map((row) => row.household)
  if (held.length) {
    return {
      party: held[0].party,
      album: held.find(({ opens }) => opens === 'album')?.party ?? null,
      door: env.STORE,
    }
  }
  let old = await oldHousehold(req, env.RSVP_SESSION_KEY)
  return old && { ...old, door: env.APP, old: true }
}

/** The link that gives a browser this household's pass and lands on `page`. */
export let linkFor = async (env, party, opens, page = '') => {
  let query = `.household.party=${JSON.stringify(party)} ` +
    `.household.opens=${opens} .limit=1`
  let [row] = await read(env.APP, query)
  if (!row) {
    let guests = `.guest.party=${JSON.stringify(party)}`
    let made = await write(env.APP, [{
      household: { party, opens },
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
