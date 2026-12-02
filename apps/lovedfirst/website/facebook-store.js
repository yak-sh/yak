export let id = (v) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)
export let hash = (v) => /^[0-9a-f]{64}$/.test(v)

export let query = async (app, q) => {
  let res = await app.fetch('/query?' + new URLSearchParams({ q }))
  if (!res.ok) throw res
  return await res.json()
}

export let get = async (app, eid, fields) =>
  (await query(app, '.entity.eid=' + eid + '&' + fields))[0]

export let apply = async (app, entities, key) => {
  let header = { 'content-type': 'application/json' }
  if (key) header['idempotency-key'] = key
  let res = await app.fetch('/apply', {
    method: 'POST',
    headers: header,
    body: JSON.stringify({ entities }),
  })
  if (!res.ok) throw res
  return res
}

export let row = (eid, words) => ({ entity: { eid }, ...words })

export let at = (name, value) => '.' + name + '=' + encodeURIComponent(value)

export let guard = async (source, revision, components) => {
  let bytes = new TextEncoder().encode(revision)
  let token = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    .toHex()
  return row(source, {
    ...components,
    $was: { facebook_post: { revision: token } },
  })
}
