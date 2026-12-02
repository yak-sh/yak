let notFound = () => new Response(null, { status: 404 })
let miss = () =>
  new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
let hashAt = /\/gallery-media\/([0-9a-f]{64})$/

let galleryMedia = async (request, env, hash) => {
  let query = new URLSearchParams({
    q: [
      '.lovedfirst_media.admin_blob=' + hash,
      '.limit=1',
    ].join('&'),
  })
  let lookup = await env.APP.fetch('/query?' + query)
  if (!lookup.ok) return lookup
  let rows = await lookup.json()
  if (!rows.length) return miss()

  let headers = new Headers()
  let range = request.headers.get('range')
  if (range) headers.set('range', range)
  let width = new URL(request.url).searchParams.get('width')
  let variant = width === null ? '' : '?' + new URLSearchParams({ width })
  let file = await env.APP.fetch('/blob/' + hash + variant, {
    method: request.method,
    headers,
  })
  if (file.status === 302) {
    let location = new URL(file.headers.get('location'), request.url)
    let path = location.pathname.match(/\/api(\/blob\/[\w./-]+)$/)?.[1]
    if (!path) return miss()
    file = await env.APP.fetch(path + location.search, {
      method: request.method,
      headers,
    })
  }
  let response = new Response(file.body, file)
  response.headers.set('cache-control', 'no-store')
  return response
}

export default {
  fetch(request, env) {
    let path = new URL(request.url).pathname
    let hash = path.match(hashAt)?.[1]
    if (hash && ['GET', 'HEAD'].includes(request.method)) {
      return galleryMedia(request, env, hash)
    }
    if (request.headers.get('x-yak-role') === 'viewer') {
      return new Response(null, { status: 403 })
    }
    return notFound()
  },
}
