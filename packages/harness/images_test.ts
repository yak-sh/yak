import * as fs from '@yaks/file/io'
import { memory as files } from '@yaks/file/memory'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { local } from './local.ts'
import { responses } from '@yaks/openai'
import { responses as router } from '@yaks/openrouter'
import { artifactStore } from '@yaks/blob/identify'
import { fileBlobs } from '@yaks/file/blobs'
import { routes as blobRoutes } from '@yaks/blob/routes'
import { compose } from '@yaks/cli/host'
import { identityEid } from '@yaks/graph'

import { hosted } from './store.ts'
import { at } from './testing.ts'
import { memory } from './memory.ts'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='

test('the harness and blob door share the graph artifact store', async () => {
  let place = files()
  let config = at()
  config.plugins = config.plugins!.map((p) =>
    p == '@yaks/blob'
      ? { use: p, with: { store: { via: 'file', dir: place } } }
      : p
  )
  let host = await compose(config, ['graph'], undefined)
  try {
    let h = hosted(host)
    let bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
    let artifact = await artifactStore(h.artifacts)(bytes, 'image/png')
    await h.g.apply([{ entity: { eid: artifact.address }, artifact }])
    let get = blobRoutes(host).find((r) => r.method == 'GET')!
    let redirect = await get.handle(
      new Request(`http://host/blob/${artifact.address}`),
    )
    assertEquals(redirect.status, 302)
    let response = await get.handle(
      new Request(redirect.headers.get('location')!),
    )
    assertEquals(response.status, 200)
    assertEquals(response.headers.get('content-type'), 'image/png')
    assertEquals(new Uint8Array(await response.arrayBuffer()), bytes)
    assertEquals(await fs.readFile(`${place}/${artifact.address}`), bytes)
  } finally {
    await host.close()
  }
})

test('generated artifacts keep payloads out of transcript and requests', async () => {
  let h = memory()
  let requests: string[] = []
  let image = {
    type: 'image_generation_call',
    id: 'ig_1',
    status: 'completed',
    result: png,
    output_format: 'png',
  }
  let model = responses({
    credential: () => ({ token: 'test', base: 'https://api.openai.com/v1' }),
    images: { store: artifactStore(h.artifacts) },
    fetch: ((_url, init) => {
      requests.push(String(init?.body))
      let frames = [
        { type: 'response.output_item.done', item: image },
        { type: 'response.output_item.done', item: { ...image, id: 'ig_2' } },
        {
          type: 'response.completed',
          response: { id: 'r1', status: 'completed', model: 'gpt-4.1' },
        },
      ]
      return Promise.resolve(
        new Response(
          frames.map((f) => 'data: ' + JSON.stringify(f) + '\n\n').join(''),
          { headers: { 'content-type': 'text/event-stream' } },
        ),
      )
    }) as typeof fetch,
  })
  let a = await local({ h, model, name: 'gpt-4.1', tools: [] })
  try {
    let id = await a.start('draw')
    await a.idle(id)
    let entries = await a.transcript(id)
    assertEquals(entries.filter((e) => e.attachment).length, 2)
    assert(!JSON.stringify(entries).includes(png))
    let artifacts = await a.h.g.read('.artifact&*')
    assertEquals(artifacts.length, 1)
    let artifact = artifacts[0].artifact as { address: string; size: number }
    assertEquals(
      await h.artifacts.get(artifact.address),
      Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
    )
    await a.send(id, 'again')
    await a.idle(id)
    assert(!requests.some((r) => r.includes(png)))
  } finally {
    await a.close()
  }
})

test('host store failure returns no artifact and retry repairs partial bytes', async () => {
  let dir = files()
  try {
    let store = artifactStore(fileBlobs(dir))
    let bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
    let first = await store(bytes, 'image/png')
    await fs.writeFile(dir + '/' + first.address, bytes.slice(0, 2))
    assertEquals(await store(bytes, 'image/png'), first)
    assertEquals(await fs.readFile(dir + '/' + first.address), bytes)
    await fs.writeTextFile(dir + '/not-dir', 'file')
    await assertRejects(() =>
      artifactStore(fileBlobs(dir + '/not-dir'))(bytes, 'image/png')
    )
  } finally {
    await fs.remove(dir, { recursive: true })
  }
})

test('a model row sends OpenRouter audio to the graph as an artifact', async () => {
  let h = memory()
  let bytes = new TextEncoder().encode('ID3music')
  let data = btoa(String.fromCharCode(...bytes))
  let model = router({
    key: () => 'test',
    speech: [],
    media: { store: artifactStore(h.artifacts) },
    fetch: (_url, init) => {
      let request = JSON.parse(String(init?.body))
      assertEquals(request.modalities, ['text', 'audio'])
      return Promise.resolve(
        new Response(
          'data: ' + JSON.stringify({
            id: 'song-1',
            usage: { cost: 0 },
            choices: [{
              delta: { audio: { data, transcript: 'Forest theme' } },
            }],
          }) + '\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        ),
      )
    },
  })
  let a = await local({
    h,
    provider: 'openrouter',
    name: 'google/lyria-3-clip-preview',
    providers: { openrouter: model },
    tools: [],
  })
  try {
    await h.g.apply([{
      entity: {
        eid: identityEid('model', ['google/lyria-3-clip-preview']),
      },
      model: {
        name: 'google/lyria-3-clip-preview',
        modalities: ['text', 'audio'],
      },
    }])
    let id = await a.start('Music for a quiet forest')
    await a.idle(id)
    let artifacts = await h.g.read('.artifact&*')
    assertEquals(artifacts.length, 1)
    let artifact = artifacts[0].artifact as {
      address: string
      media_type: string
      size: number
    }
    assertEquals(artifact.media_type, 'audio/mpeg')
    assertEquals(await h.artifacts.get(artifact.address), bytes)
    assert((await a.transcript(id)).some((e) => e.attachment))
  } finally {
    await a.close()
  }
})
