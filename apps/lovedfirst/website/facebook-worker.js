import { finish, start } from './facebook-job.js'
import { get, id } from './facebook-store.js'

let retry = async ({ app, call, source }) => {
  if (!id(source)) {
    return Response.json({ error: 'Invalid Page post.' }, { status: 400 })
  }
  let held = await get(app, source, '*')
  let post = held?.facebook_post
  let previous = held?.facebook_job_current?.job
  let job = previous
    ? await get(app, previous, '?facebook_job_done')
    : undefined
  if (!post || post.removed || previous && !job?.facebook_job_done?.problem) {
    return Response.json({
      error: 'Only a failed Facebook import can be retried.',
    }, { status: 400 })
  }
  return await start({
    app,
    call,
    source,
    revision: post.revision,
    retry: true,
  })
}

let routes = {
  '/queue-facebook-post': start,
  '/finish-facebook-post': finish,
  '/retry-facebook-post': retry,
}

export let facebook = async (request, env) => {
  let path = new URL(request.url).pathname
  let route = routes[path.slice(path.lastIndexOf('/'))]
  let call = request.headers.get('x-yak-command-call')
  if (!route || !call || request.method !== 'POST') return null
  let args = await request.json()
  try {
    return await route({
      ...args,
      app: env.APP,
      call,
      schedule: request.headers.get('x-yak-command-source'),
    })
  } catch (error) {
    if (error instanceof Response) return error
    throw error
  }
}
