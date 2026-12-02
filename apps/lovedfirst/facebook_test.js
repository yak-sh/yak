import { assertEquals, assertMatch } from '@std/assert'
import { graph, mint } from '@yaks/graph'
import { plugins as models } from '@yaks/model/graph'
import { kernelDoc } from '@yaks/platform/app-vocab'
import { token } from '@yaks/graph/sha256'
import { ram } from '@yaks/ram'
import { clock, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from '@yaks/session/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import sessionWords from '../../packages/model/vocab.json' with { type: 'json' }
import wakeWords from '../../packages/wake/vocab.json' with { type: 'json' }
import blobWords from '../../packages/blob/vocab.json' with { type: 'json' }
import docWords from '../../packages/doc/vocab.json' with { type: 'json' }
import { facebookVocab } from './facebook-release.js'
import { facebook } from './website/facebook-worker.js'

let string = { type: 'string' }
let ref = { ...string, ref: 'entity' }
let text = (...names) => Object.fromEntries(names.map((name) => [name, string]))
let comp = (properties) => ({ component: true, properties })
let release = facebookVocab({
  $defs: {
    updated: comp(text('at')),
    facebook_post: comp({
      ...text('page', 'id', 'text', 'at', 'permalink'),
      photos: { type: 'array' },
    }),
    lovedfirst_media: comp({
      ...text(
        'title',
        'caption',
        'alt',
        'kind',
        'section',
        'credit',
        'source',
        'blob_hash',
        'admin_blob',
        'display',
        'rights',
        'consent',
      ),
      position: { type: 'number' },
      gallery_hidden: { type: 'boolean' },
    }),
    website_news: comp({
      ...text('title', 'text', 'at'),
      hidden: { type: 'boolean' },
    }),
    fundraiser_page: comp(text('title', 'body')),
    lovedfirst_event: comp({
      ...text('starts', 'ends', 'zone', 'place'),
      share: ref,
    }),
    lovedfirst_campaign: comp({ goal_cents: { type: 'integer' } }),
    lovedfirst_event_photo: comp({ event: ref, media: ref }),
    fundraiser_published: comp(text('at')),
  },
}, true)
let vocab = loadVocab([
  release,
  toolsDoc,
  sessionDoc,
  sessionWords,
  wakeWords,
  {
    $defs: {
      blob: kernelDoc.$defs.blob,
      attachment: kernelDoc.$defs.attachment,
      representation: blobWords.$defs.representation,
    },
  },
  docWords,
])
let date = '2026-12-02T10:00:00.000Z'
let source = mint()
let photo = token('flyer photo'), video = token('video')
let revision = token('initial')
let post = {
  id: '123_456',
  page: '123',
  at: date,
  permalink: 'https://www.facebook.com/123/posts/456',
  text: 'Fundraiser flyer and school video',
  revision,
  media: [
    { id: '1234', kind: 'photo', mime: 'image/jpeg', blob: photo },
    { id: '1235', kind: 'video', mime: 'video/mp4', blob: video },
  ],
}

let fresh = async () => {
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: models(),
    clock: clock(Date.parse(date)),
  })
  let tool = '$finish'
  let editor = mint()
  let write = (rows) =>
    g.apply(rows.map((row) => ({ ...row, $actor: { by: editor } })), {
      trusted: true,
    })
  await write([
    { entity: { eid: '$provider' }, provider: { name: 'openai' } },
    { entity: { eid: '$model' }, model: { name: 'gpt-6-luna' } },
    { entity: { eid: tool }, tool: { name: 'finish_facebook_post' } },
    { entity: { eid: source }, facebook_post: post },
    {
      entity: { eid: photo },
      blob: { bytes: 10 },
      facebook_asset: { public: false },
    },
    {
      entity: { eid: video },
      blob: { bytes: 10 },
      facebook_asset: { public: false },
    },
    {
      entity: { eid: mint() },
      website_news: { title: 'Archive story', text: 'Archive', at: date },
    },
  ])
  let APP = {
    async fetch(path, init) {
      let url = new URL(path, 'https://app.example')
      if (url.pathname === '/query') {
        return Response.json(await g.read(url.searchParams.get('q')))
      }
      return Response.json(await write(JSON.parse(init.body).entities))
    },
  }
  let command = async (path, args, from = source) => {
    let res = await facebook(
      new Request('https://app.example' + path, {
        method: 'POST',
        headers: { 'x-yak-command-call': mint(), 'x-yak-command-source': from },
        body: JSON.stringify(args),
      }),
      { APP },
    )
    assertEquals(res.status, 200, await res.clone().text())
    return res.json()
  }
  return { g, write, command }
}

let { g, write, command } = await fresh()

test('the Facebook job writes one vision turn and reconciles its results through the store', async () => {
  await command('/queue-facebook-post', { source, revision })
  await command('/queue-facebook-post', { source, revision })
  let [jobRow] = await g.read('.facebook_job')
  let job = jobRow.entity.eid
  let [pending] = await g.read('.wake')
  let schedule = pending.entity.eid
  assertEquals((await g.read('.facebook_job')).length, 1)
  assertEquals(
    (await g.read('.entry.session=' + job + '&.attachment'))[0].attachment.blob,
    photo,
  )

  let ask = mint()
  await write([
    {
      entity: { eid: ask },
      entry: { session: job },
      usage: { input_tokens: 900, output_tokens: 220 },
    },
    {
      entity: { eid: mint() },
      entry: { session: job },
      output: { source: ask },
      content: {
        body: JSON.stringify({
          news: false,
          title: 'Flyer share',
          caption: 'A school fundraiser.',
          reason: 'The post shares a flyer.',
          alt: ['A fundraiser flyer'],
          events: [
            {
              kind: 'fundraiser',
              title: 'School meal fundraiser',
              date: '2026-12-14',
              time: '10:00',
              zone: 'Africa/Kampala',
              place: 'Community Hall',
              price: 1000,
              raised: 'School meals',
              flyer: 1,
            },
            {
              kind: 'event',
              title: 'Open house',
              date: '2026-12-17',
              flyer: 1,
            },
          ],
        }),
      },
    },
  ])
  await command('/finish-facebook-post', { job }, schedule)
  await command('/finish-facebook-post', { job }, schedule)
  let stories = await g.read('.website_news&?facebook_news')
  assertEquals(stories.length, 2)
  let story = stories.find((r) => r.facebook_news)
  assertEquals(story.website_news.hidden, true)
  assertEquals(story.facebook_news.reason, 'The post shares a flyer.')
  assertEquals(story.website_news.media, [{
    blob: photo,
    film: false,
    alt: 'A fundraiser flyer',
  }, { blob: video, film: true }])
  assertEquals((await g.read('.facebook_job_done'))[0].facebook_job_done, {
    input: 900,
    output: 220,
  })
  assertEquals((await g.read('.facebook_media')).length, 2)
  assertEquals((await g.read('.facebook_media_link')).length, 2)
  assertEquals((await g.read('.fundraiser_published')).length, 1)
  let events = await g.read(
    '.fundraiser_page&?lovedfirst_event&?facebook_event',
  )
  let complete = events.find((r) =>
    r.fundraiser_page.title === 'School meal fundraiser'
  )
  assertEquals(complete.lovedfirst_event.starts, '2026-12-14T07:00:00.000Z')
  assertEquals(complete.facebook_event.price, 1000)
  let draft = events.find((r) => r.fundraiser_page.title === 'Open house')
  assertEquals(draft.lovedfirst_event.starts, undefined)
  assertMatch(draft.facebook_event.missing.join(' '), /time/)
  assertEquals((await g.read('.lovedfirst_event_photo')).length, 2)

  assertEquals((await g.get([photo]))[0].facebook_asset.public, true)
})
