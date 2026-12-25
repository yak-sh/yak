import { assertAlmostEquals, assertEquals } from '@std/assert'
import { cleanup, test } from '@yaks/testing'
import { type Bundle, type Comp, sha256 } from '@yaks/graph'
import { uploading } from '@yaks/blob/browser'
import { referenceFiles } from '@yaks/selling/reference-files'
import { identityEid } from '@yaks/graph/identity'
import { KERNEL } from '@yaks/store/meta'
import { objectBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { executing, vale } from './models-probe.ts'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import { meta } from './speaks.ts'

let imagePosts: { url: string; body: Record<string, unknown> }[] = []
let referencePng =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='
let referenceArt = Uint8Array.from(atob(referencePng), (c) => c.charCodeAt(0))
let imageForm = async (url: string | URL | Request, init?: RequestInit) => {
  let form = await new Request(url, init).formData()
  let images = await Promise.all(
    form.getAll('image[]').map(async (value) => {
      if (!(value instanceof File)) {
        throw Error('Expected an uploaded reference')
      }
      return new Uint8Array(await value.arrayBuffer()).toBase64()
    }),
  )
  form.delete('image[]')
  return { ...Object.fromEntries(form), images }
}
let imageApp = await vale(() => ({}), {
  env: {
    OPENAI_API_KEY: 'fixture-only',
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
    MODEL_FETCH: async (url, init) => {
      if (!init?.body) {
        return Promise.resolve(
          new Response(
            'Context Window | 100,000 tokens\nUnit Pricing | $0.15 per M input tokens, $0.5 per M output tokens',
          ),
        )
      }
      imagePosts.push({
        url: String(url),
        body: await imageForm(url, init),
      })
      return Promise.resolve(Response.json({
        data: [{ b64_json: referencePng }],
        usage: {
          input_tokens_details: { text_tokens: 10, image_tokens: 10_000 },
          output_tokens: 823,
        },
      }))
    },
  },
})
let imageSpace = (await imageApp.dir.space('ada'))!
let reference = await artifactStore(
  objectBlobs(imageApp.env.BLOBS, blobPrefix(imageSpace, imageApp.app)),
)(referenceArt, 'image/png')

let uploadPng =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
let upload = await artifactStore(
  objectBlobs(imageApp.env.BLOBS, blobPrefix(imageSpace, imageApp.app)),
)(Uint8Array.from(atob(uploadPng), (c) => c.charCodeAt(0)), 'image/png')
await imageApp.send('/apply', [{
  entity: { eid: upload.address },
  blob: { bytes: upload.size },
}])

let imageTurn = (
  session: string,
  artifact: string,
  previous = artifact,
): Bundle[] => [
  { entity: { eid: session }, session: {} },
  { entity: { eid: reference.address }, artifact: reference },
  {
    entity: { eid: crypto.randomUUID() },
    entry: { session, seq: 1 },
    content: { body: 'Character sheet: keep appearance' },
    attachment: { artifact, audience: 'model' },
  },
  {
    entity: { eid: crypto.randomUUID() },
    entry: { session, seq: 2 },
    content: { body: 'Previous page: use different composition' },
    attachment: { blob: previous, audience: 'model' },
  },
  {
    entity: { eid: crypto.randomUUID() },
    entry: { session, seq: 3 },
    content: { body: 'Draw the next story page' },
    using: { model: 'gpt-image' },
    sending: { input: { quality: 'low', size: '1024x1024' } },
  },
]

test(
  'an app transcript sends explicit reference pixels and settles measured usage above its quote',
  async () => {
    cleanup(imageApp.close)
    let session = crypto.randomUUID()
    let res = await imageApp.send(
      '/apply',
      imageTurn(session, reference.address, upload.address),
    )
    assertEquals(res.status, 200, await res.text())
    await imageApp.settled()
    assertEquals(imagePosts.length, 1)
    assertEquals(imagePosts[0].url.endsWith('/images/edits'), true)
    assertEquals(imagePosts[0].body.model, 'gpt-image-2.6-sunburst')
    assertEquals(imagePosts[0].body.images, [referencePng, uploadPng])
    assertEquals(
      String(imagePosts[0].body.prompt).includes(
        'Character sheet: keep appearance',
      ),
      true,
    )
    let [answer] = await imageApp.read(
      `.entry.session=${session} .attachment .output&*`,
    )
    assertEquals(
      (answer?.attachment as Comp)?.artifact,
      reference.address,
    )
    assertAlmostEquals(
      (await imageApp.spent()).meter!.models,
      (10 * 5 + 10_000 * 8 + 823 * 30) / 1e6,
    )
    let next = 'gpt-image-2.7-sunburst'
    let price = { input: 9, image_input: 2, output: 24 }
    await meta(imageApp.env).apply([{
      entity: { eid: identityEid('model', [next]) },
      model: { name: next, vendor: 'openai' },
      price,
    }], KERNEL)
    let newer = await imageApp.send(
      '/apply',
      imageTurn(crypto.randomUUID(), reference.address, upload.address),
    )
    assertEquals(newer.status, 200, await newer.text())
    await imageApp.settled()
    assertEquals(imagePosts[1].body.model, next)
    assertAlmostEquals(
      (await imageApp.spent()).meter!.models,
      (10 * (5 + 9) + 10_000 * (8 + 2) + 823 * (30 + 24)) / 1e6,
    )
    // Knowing another app's address cannot read its pixels. An artifact row
    // alone grants no access outside the executing app's scoped blob store.
    let missing = crypto.randomUUID()
    let foreign = await artifactStore(
      objectBlobs(imageApp.env.BLOBS, 'other/app/blobs/'),
    )(Uint8Array.from([...referenceArt, 0]), 'image/png')
    let rows = imageTurn(missing, foreign.address)
    rows[1] = { entity: { eid: foreign.address }, artifact: foreign }
    let denied = await imageApp.send('/apply', rows)
    assertEquals(denied.status, 200, await denied.text())
    await imageApp.settled()
    assertEquals(imagePosts.length, 2)
    assertEquals(
      (await imageApp.read(`.entry.session=${missing} .refusal`)).length,
      1,
    )
  },
)

let privatePhoto = async (fetch: typeof globalThis.fetch) => {
  let app = await vale(() => ({}), {
    env: {
      OPENAI_API_KEY: 'customer-image-key',
      OPENAI_MODELS_KEY: 'customer-model-key',
      OPENAI_OPERATOR_API_KEY: 'operator-key',
      OPENAI_API: 'https://other.invalid',
      VAULT: d1() as unknown as D1Like,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(8))),
      MODEL_FETCH: fetch,
    },
  })
  cleanup(app.close)
  let { dispatched, quiet } = executing(app.env, app.settled, fetch)
  let space = (await app.dir.space('ada'))!
  let files = referenceFiles({
    bucket: app.env.BLOBS,
    scope: blobPrefix(space, app.app),
    find: () => Promise.resolve(undefined),
    keep: async (eid, artifact) => {
      let sent = await app.kernel('/apply', [{ entity: { eid }, artifact }])
      assertEquals(sent.status, 200, await sent.text())
    },
  })
  let send = uploading(async (path, init) => {
    let url = '/pay/references/' + sha256('story') + '/' + path
    let request = new Request('https://seller.invalid' + url, init)
    let response = await files(request, url)
    assertEquals(response.status, 200)
    return await response.json()
  })
  let bytes = Uint8Array.from(atob(uploadPng), (c) => c.charCodeAt(0))
  let photo = await send(new Blob([bytes], { type: 'image/png' }), {
    parts: true,
  })
  let apply = async (rows: Bundle[]) => {
    let response = await app.send('/apply', rows)
    assertEquals(response.status, 200, await response.text())
    await quiet()
  }
  // What each hosted call froze: its photos by their source, never their
  // bytes.
  let frozen = () =>
    Promise.all(dispatched.map(async (job) => {
      let object = await app.env.MODEL_RECEIPTS!.get(job.request)
      let text = new TextDecoder().decode(await object!.arrayBuffer())
      assertEquals(text.includes(uploadPng), false)
      return JSON.parse(text).request.items.filter(
        (item: { kind: string }) => item.kind == 'image',
      ).map((item: { source?: string; bytes?: string }) => [
        !!item.source,
        item.bytes,
      ])
    }))
  return { app, photo, apply, frozen }
}

test('private edits run hosted on the customer image project, reading the photo again rather than freezing it', async () => {
  let posts: [string, string | null, unknown][] = []
  let { app, photo, apply, frozen } = await privatePhoto(async (url, init) => {
    let req = new Request(url, init)
    if (req.method == 'GET') return Promise.resolve(new Response(''))
    posts.push([
      req.url,
      req.headers.get('authorization'),
      (await imageForm(req)).images,
    ])
    return Promise.resolve(Response.json({
      data: [{ b64_json: referencePng }],
      usage: {
        input_tokens_details: { text_tokens: 10, image_tokens: 1 },
        output_tokens: 823,
      },
    }))
  })
  let ask = async (zdr = true, provider = 'openai') => {
    let session = crypto.randomUUID()
    let [start, , picture, , prompt] = imageTurn(session, photo.attachment)
    let rows = [start, picture, {
      ...prompt,
      using: { model: 'gpt-image-2.6-sunburst', provider, zdr },
    }]
    await apply(rows)
    return app.read(`.entry.session=${session}&*`)
  }
  let ordinary = await ask(false)
  assertEquals(ordinary.some((row) => !!row.refusal), true)
  assertEquals(posts.length, 0)
  let entries = await ask()
  assertEquals(await frozen(), [[[true, undefined]]])
  assertEquals(posts, [[
    'https://api.openai.com/v1/images/edits',
    'Bearer customer-image-key',
    [uploadPng],
  ]])
  assertEquals(entries.some((row) => !!row.output && !!row.attachment), true)
  let unsupported = await ask(true, 'anthropic')
  assertEquals(unsupported.some((row) => !!row.refusal), true)
  for (let key of ['OPENAI_API_KEY', 'OPENAI_MODELS_KEY'] as const) {
    let saved = app.env[key]
    delete app.env[key]
    try {
      let unconfigured = await ask()
      assertEquals(unconfigured.some((row) => !!row.refusal), true)
    } finally {
      app.env[key] = saved
    }
  }
  assertEquals(posts.length, 1)
})

test('Astra rereads private originals using the customer model project without stored Responses or frozen copies', async () => {
  let requests: Request[] = [], counts: Request[] = []
  let { app, photo, apply, frozen } = await privatePhoto((input, init) => {
    let req = new Request(input, init)
    if (req.method == 'GET') return Promise.resolve(new Response(''))
    if (req.url.endsWith('/input_tokens')) {
      counts.push(req)
      return Promise.resolve(Response.json({ input_tokens: 100 }))
    }
    requests.push(req)
    let events = [{
      type: 'response.output_item.done',
      item: {
        type: 'message',
        content: [{ type: 'output_text', text: 'What happens next?' }],
      },
    }, {
      type: 'response.completed',
      response: {
        id: 'reply-' + requests.length,
        model: 'gpt-6.3-astra',
        status: 'completed',
        usage: {
          input_tokens: 100,
          output_tokens: 10,
          input_tokens_details: { cache_write_tokens: 0 },
        },
      },
    }]
    return Promise.resolve(
      new Response(
        events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(
          '',
        ),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
    )
  })
  let session = crypto.randomUUID()
  let turn = (body: string, at = session) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session: at },
    using: { model: 'astra', zdr: true },
    sending: { tokens: 32 },
    content: { body },
  })
  // The free plan holds a private turn to the cheaper models too.
  let free = crypto.randomUUID()
  await apply([{ entity: { eid: free }, session: {} }, turn('Hello.', free)])
  let [refused] = await app.read(`.entry.session=${free}&.refusal&*`)
  assertEquals((refused.refusal as Comp).code, 'limit')
  assertEquals([requests.length, counts.length], [0, 0])
  await app.dir.stamp({
    entities: [{
      entity: { eid: (await app.dir.space('ada'))!.eid },
      plan: { tier: 'plus' },
    }],
  })
  let [start, , picture] = imageTurn(session, photo.attachment)
  await apply([start, picture, turn('Tell me a story.')])
  await apply([turn('Add a bridge.')])
  let asks = await app.read(`.entry.session=${session} .ask&*`)
  assertEquals(asks.length, 2)
  assertEquals(asks.every((row) => !!row.cost), true)
  assertEquals(await frozen(), [[[true, undefined]], [[true, undefined]]])
  assertEquals(requests.length, 2)
  assertEquals(counts.length, 2)
  for (let req of [...requests, ...counts]) {
    let count = counts.includes(req)
    assertEquals(
      req.url,
      'https://api.openai.com/v1/responses' + (count ? '/input_tokens' : ''),
    )
    assertEquals(req.headers.get('authorization'), 'Bearer customer-model-key')
    let body = await req.json()
    assertEquals(body.store, count ? undefined : false)
    assertEquals(body.previous_response_id, undefined)
    assertEquals(body.background, undefined)
    assertEquals(
      JSON.stringify(body.input).includes('data:image/png;base64,' + uploadPng),
      true,
    )
  }
})
