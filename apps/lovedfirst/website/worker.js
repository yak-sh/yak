import { facebook } from './facebook-worker.js'
import { events } from './events-worker.js'
import { mediaFile } from './media-file.js'

let page = '61563538588702'
let connection = 'f9b7dee6-a9a9-8bee-86b7-b7ec504957d7'

export default {
  async fetch(request, env) {
    let file = await mediaFile(request, env)
    if (file) return file
    let imported = await facebook(request, env)
    if (imported) return imported
    let eventResponse = await events(request, env)
    if (eventResponse) return eventResponse
    if (
      request.method !== 'POST' ||
      !new URL(request.url).pathname.endsWith('/sync-facebook-news') ||
      !request.headers.has('x-yak-command-call')
    ) return new Response(null, { status: 404 })

    if (!env.FACEBOOK) {
      return Response.json({ text: 'Waiting for Facebook to connect.' })
    }

    return await env.APP.fetch('/command', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        at: 'connection:' + connection,
        name: 'sync_page_posts',
        args: { page, original_media: true, on_import: 'queue_facebook_post' },
      }),
    })
  },
}
