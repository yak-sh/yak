import { household } from './session.js'

let eid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
let photoPath = /^\/photos\/file\/([0-9a-f-]+)\/([0-9a-f]{64})\/([0-9a-f]{64})$/
let pageSize = 40

let reply = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  })

let read = async (env, query) => {
  let response = await env.APP.fetch(
    '/query?' + new URLSearchParams({ q: query }),
  )
  if (!response.ok) {
    throw new Error(`Wedding photo query failed (${response.status})`)
  }
  return await response.json()
}

let current = async (request, env) => {
  let person = request.headers.get('x-yak-person')
  if (!person || !eid.test(person)) return null
  let role = request.headers.get('x-yak-role')
  let party = await household(
    request.headers.get('cookie'),
    env.RSVP_SESSION_KEY,
    Date.now(),
    'jolly_album',
  )
  if (!party && !['viewer', 'editor', 'owner'].includes(role)) return null
  return { person, party, owner: role === 'owner' }
}

let profile = async (env, person) => {
  let [at] = await read(env, `.photo_guest.account=${person} .limit=1`)
  return at?.photo_guest.guest
}

let choices = async (env, who) => {
  if (!who.party && !who.owner) return []
  let query = who.party ? `.guest.party=${JSON.stringify(who.party)}` : '.guest'
  return (await read(env, query + ' .order=guest.order .limit=500'))
    .map(({ entity, guest }) => ({
      id: entity.eid,
      name: [guest.first_name, guest.last_name].filter(Boolean).join(' '),
    }))
}

let mine = async (env, person) => {
  if (!person) return new Set()
  let rows = await read(
    env,
    `.identified.person=${person} .face .fields=face.photo .limit=5000`,
  )
  return new Set(rows.map(({ face }) => face.photo))
}

let projected = ({ entity, wedding_photo }, matches) => ({
  id: entity.eid,
  blob: wedding_photo.blob,
  representation: wedding_photo.representation,
  width: wedding_photo.width,
  height: wedding_photo.height,
  name: wedding_photo.path.split('/').at(-1),
  mine: matches.has(wedding_photo.blob),
})

let matchedPage = async (env, query, matches) => {
  let blobs = [...matches]
  let requests = []
  for (let at = 0; at < blobs.length; at += 100) {
    requests.push(read(
      env,
      query + ' .wedding_photo.blob=' +
        blobs.slice(at, at + 100).join(','),
    ))
  }
  let rows = (await Promise.all(requests)).flat()
  return rows.sort((a, b) => a.wedding_photo.order - b.wedding_photo.order)
}

let catalog = async (url, env, who) => {
  let id = url.searchParams.get('id')
  if (id) {
    if (!eid.test(id)) return reply({}, 400)
    let [row] = await read(env, `.entity.eid=${id} .wedding_photo`)
    if (!row) return reply({}, 404)
    let matches = await mine(env, await profile(env, who.person))
    let order = row.wedding_photo.order
    let before =
      `.wedding_photo .wedding_photo.order<${order} .order=-wedding_photo.order .limit=1`
    let after =
      `.wedding_photo .wedding_photo.order>${order} .order=wedding_photo.order .limit=1`
    let related = url.searchParams.has('mine')
      ? (query) => matchedPage(env, query, matches)
      : (query) => read(env, query)
    let [prior, later] = await Promise.all([related(before), related(after)])
    return reply({
      photo: projected(row, matches),
      editor: who.owner,
      previous: prior.at(-1)?.entity.eid ?? null,
      next: later[0]?.entity.eid ?? null,
    })
  }
  let after = url.searchParams.get('after')
  if (after && !eid.test(after)) {
    return reply({ error: 'Invalid photo cursor.' }, 400)
  }
  let own = url.searchParams.has('mine')
  let person = await profile(env, who.person)
  let query =
    `.wedding_photo .order=wedding_photo.order .limit=${pageSize + 1}` +
    (after ? ' .after=' + after : '')
  let [rows, matches, options] = await Promise.all([
    own ? [] : read(env, query),
    mine(env, person),
    after || person ? [] : choices(env, who),
  ])
  if (own) rows = await matchedPage(env, query, matches)
  let photos = rows.slice(0, pageSize).map((row) => projected(row, matches))
  return reply({
    photos,
    next: rows.length > pageSize ? photos.at(-1).id : null,
    editor: who.owner,
    person,
    choices: options,
  })
}

let link = async (request, env, who, url) => {
  if (request.headers.get('origin') !== url.origin) return reply({}, 403)
  let data = await request.json().catch(() => null)
  let id = data?.guest
  if (typeof id !== 'string' || !eid.test(id)) return reply({}, 400)
  let current = await profile(env, who.person)
  if (current && current !== id) {
    return reply({ error: 'A guest is already linked.' }, 409)
  }
  if (!(await choices(env, who)).some((guest) => guest.id === id)) {
    return reply({}, 403)
  }
  let response = await env.APP.fetch('/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      entities: [{
        photo_guest: { account: who.person, guest: id },
      }],
    }),
  })
  if (!response.ok) {
    throw new Error(`Wedding guest link failed (${response.status})`)
  }
  return reply({ ok: true })
}

let photo = async (request, env, url, [, id, blob, representation]) => {
  let [row] = await read(env, `.entity.eid=${id} .wedding_photo`)
  let path = row?.wedding_photo
  if (!path || path.blob !== blob || path.representation !== representation) {
    return reply({}, 404)
  }
  let query = new URLSearchParams()
  let width = url.searchParams.get('width')
  if (width) query.set('width', width)
  if (url.searchParams.has('download')) query.set('download', '')
  let headers = new Headers()
  for (let name of ['range', 'if-none-match', 'if-range']) {
    let value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  let answer = await env.APP.fetch(
    `/blob/${path.blob}/${path.representation}?${query}`,
    { method: request.method, headers, redirect: 'manual' },
  )
  let head = new Headers(answer.headers)
  head.set(
    'cache-control',
    answer.ok || answer.status === 304
      ? 'private, max-age=31536000, immutable'
      : 'private, no-store',
  )
  head.append('vary', 'Cookie, Authorization')
  head.delete('set-cookie')
  if (query.has('download')) {
    let filename = encodeURIComponent(path.path.split('/').at(-1))
      .replace(/[!'()*]/g, (char) => '%' + char.charCodeAt(0).toString(16))
    head.set('content-disposition', "attachment; filename*=UTF-8''" + filename)
  }
  return new Response(answer.body, { status: answer.status, headers: head })
}

export let gallery = async (request, env, path) => {
  let match = photoPath.exec(path)
  let list = path === '/photos/catalog'
  let claim = path === '/photos/profile'
  if (!list && !claim && !match) return null
  let url = new URL(request.url)
  let who = await current(request, env)
  if (!who) {
    let status = request.headers.has('x-yak-person') ? 403 : 401
    return reply({}, status)
  }
  if (list && request.method === 'GET') return await catalog(url, env, who)
  if (claim && request.method === 'POST') {
    return await link(request, env, who, url)
  }
  if (match && eid.test(match[1]) && ['GET', 'HEAD'].includes(request.method)) {
    return await photo(request, env, url, match)
  }
  return reply({}, 404)
}
