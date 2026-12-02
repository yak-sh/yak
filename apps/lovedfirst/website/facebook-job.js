import { assetsOf, hashOf, planOf, promptFor } from './facebook-plan.js'
import { apply, get, guard, hash, id, query, row } from './facebook-store.js'
import { projectPost, retractPost } from './facebook-project.js'

let model = 'gpt-6-luna'
let mime = new Set(['image/jpeg', 'image/png', 'image/webp'])

let imagesOf = (post) =>
  assetsOf(post)
    .filter((m) => m.kind === 'photo' && mime.has(m.mime) && hash(hashOf(m)))

let replies = '.entry.session='
let answerOf = (app, job) =>
  query(
    app,
    replies + job +
      '&(.output.source|.refusal|.usage)&?content&?refusal&?usage&?output',
  )

let feedbackOf = async (app) => {
  let [notes, edits] = await Promise.all([
    query(
      app,
      '.facebook_feedback.note&.order=-updated.at&.limit=6&.fields=facebook_feedback',
    ),
    query(
      app,
      '(.facebook_news.override|.facebook_news.edited_title=true|.facebook_news.edited_text=true)' +
        '&.facebook_news.withdrawn!=true&.order=-updated.at&.limit=4&?website_news&?facebook_news',
    ),
  ])
  return {
    notes: notes.map(({ facebook_feedback }) => facebook_feedback.note),
    edits: edits.map(({ website_news: story, facebook_news: review }) => ({
      reason: review.reason,
      editorSaysNews: review.override,
      title: review.edited_title ? story?.title?.slice(0, 180) : undefined,
      caption: review.edited_text ? story?.text?.slice(0, 400) : undefined,
    })),
  }
}

export let start = async ({ app, call, source, revision, retry = false }) => {
  if (!id(source) || !hash(revision)) {
    return Response.json({ error: 'Invalid Page post.' }, { status: 400 })
  }
  let kept = await get(app, source, '*')
  let post = kept?.facebook_post
  if (!post || post.revision !== revision) {
    return Response.json({ text: 'Replaced by a newer Page post.' })
  }
  if (post.removed) return await retractPost({ app, call, source, kept })
  if (!retry && kept.facebook_job_current?.revision === revision) {
    return Response.json({ text: 'Job already queued.' })
  }

  let [finish] = await query(app, '.tool.name=finish_facebook_post')
  if (!finish) {
    throw new Error('The Facebook job completion command is missing.')
  }
  let { body, instructions } = promptFor(post, await feedbackOf(app))
  let job = crypto.randomUUID()
  let every = '1m'
  let images = imagesOf(post)
  return await apply(app, [
    await guard(source, revision, {
      facebook_job_current: { job, revision },
      facebook_review: null,
    }),
    row(job, { session: {}, facebook_job: { source, revision, model } }),
    ...images.map((image, i) =>
      row('$image' + i, {
        entry: { session: job, seq: i + 1 },
        facebook_private: {},
        attachment: { blob: hashOf(image), audience: 'model' },
        content: { body: 'Photo ' + (i + 1) },
      })
    ),
    row('$ask', {
      entry: { session: job, seq: images.length + 1 },
      facebook_private: {},
      using: { provider: 'openai', model, effort: 'none' },
      sending: { instructions, tokens: 1400, tools: [] },
      content: { body },
    }),
    row('$complete', {
      call: { to: finish.entity.eid, source, args: { job } },
      wake: {
        every,
        note: 'Apply the Facebook Operator job once its model answers.',
      },
    }),
  ], call)
}

let tokensOf = (replies, key) =>
  replies.reduce((n, r) => n + (r.usage?.[key] || 0), 0)

export let finish = async ({ app, call, schedule, job }) => {
  if (!id(job) || !id(schedule)) {
    return Response.json({ error: 'Invalid job.' }, { status: 400 })
  }
  let held = await get(app, job, '*')
  let { source, revision } = held?.facebook_job ?? {}
  if (!id(source) || !hash(revision)) {
    return Response.json({ error: 'Job missing.' }, { status: 404 })
  }
  let kept = await get(app, source, '*')
  let { facebook_post: post, facebook_job_current: current } = kept ?? {}
  let settled = row(schedule, { wake: null })
  if (
    !post || post.removed || post.revision !== revision ||
    current?.job !== job || held.facebook_job_done
  ) {
    return await apply(app, [settled], call)
  }
  let entries = await answerOf(app, job)
  let reply = entries.findLast((r) => r.output?.source && r.content?.body)
  let refused = entries.findLast((r) => r.refusal)
  if (!reply && !refused) {
    return Response.json({ text: 'Pending model response.' })
  }

  let plan, problem
  if (reply) {
    try {
      plan = planOf(reply.content.body)
    } catch {
      problem = 'The Operator returned unreadable fields. Retry the import.'
    }
  } else {
    problem = 'The Operator could not read this post. Retry the import.'
  }
  let input = tokensOf(entries, 'input_tokens')
  let output = tokensOf(entries, 'output_tokens')
  let changes = plan
    ? await projectPost(app, source, post, plan, imagesOf(post))
    : []
  return await apply(app, [
    settled,
    await guard(source, revision, {
      facebook_review: plan
        ? {
          reason: plan.reason,
          title: plan.title,
          caption: plan.caption,
          problem: null,
        }
        : { problem },
    }),
    row(job, {
      facebook_job_done: { input, output, ...(problem ? { problem } : {}) },
    }),
    ...changes,
  ], call)
}
