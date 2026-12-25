import { fromBase64, fromBase64url, system, toBase64 } from '@yaks/fp'
import type { Lent, MediaReceipt, Request as Asked } from '@yaks/model'
import { equal, ok, test, throws } from '@yaks/testing'
import { NANO_BANANA, vertex } from './mod.ts'
import { native } from './provider.ts'

const FLASH = 'gemini-3.5-flash-lite'
const VEO = 'veo-3.1-fast-generate-001'
const PROJECT = 'vertex-test-project'
const TOKEN = 'https://oauth2.googleapis.com/token'
const MODEL =
  `https://aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/global/publishers/google/models/`
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9WQAAAAASUVORK5CYII='
const MP4 = toBase64(
  new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypmp42')]),
)
let pair = await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 1024,
    publicExponent: Uint8Array.of(1, 0, 1),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
)
let pkcs8 = toBase64(
  new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)),
)
let credential = (keyId = 'test') =>
  JSON.stringify({
    type: 'service_account',
    project_id: PROJECT,
    client_email: 'vertex-service@example.invalid',
    private_key_id: keyId,
    private_key:
      `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----\n`,
    token_uri: 'https://untrusted.example.invalid',
  })

let fixture = (answer: (path: string, body: unknown) => Response) => {
  let tokens = 0, calls = 0
  let keyed = { key: credential() }
  let receipts = new Map<string, MediaReceipt>()
  let kept: string[] = []
  let lent: Lent = {
    fetch: async (input, init) => {
      let url = String(input)
      if (url == TOKEN) {
        tokens++
        let body = init?.body as URLSearchParams
        let [header, claims, signature] = body.get('assertion')!.split('.')
        let read = (value: string) =>
          JSON.parse(new TextDecoder().decode(fromBase64url(value)))
        equal(read(header).alg, 'RS256')
        equal(read(claims).iss, 'vertex-service@example.invalid')
        equal(read(claims).aud, TOKEN)
        equal(
          read(claims).scope,
          'https://www.googleapis.com/auth/cloud-platform',
        )
        equal(
          await crypto.subtle.verify(
            'RSASSA-PKCS1-v1_5',
            pair.publicKey,
            fromBase64url(signature),
            new TextEncoder().encode(header + '.' + claims),
          ),
          true,
        )
        return Response.json({ access_token: 'vertex-token', expires_in: 3600 })
      }
      calls++
      equal(url.startsWith(MODEL), true)
      equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer vertex-token',
      )
      // Deno's fetch fails a large gzip body, and the media in it is paid for.
      equal(new Headers(init?.headers).get('accept-encoding'), 'identity')
      return answer(url.slice(MODEL.length), JSON.parse(String(init?.body)))
    },
    env: () => undefined,
    key: () => Promise.resolve(undefined),
    refresh: () => Promise.resolve(undefined),
    store: (bytes, media_type) => {
      kept.push(toBase64(bytes))
      return Promise.resolve({
        address: 'image-artifact',
        media_type,
        size: bytes.length,
      })
    },
    receipts: {
      read: (id) => Promise.resolve(receipts.get(id)),
      save: (receipt) => {
        receipts.set(receipt.call, receipt)
        return Promise.resolve()
      },
    },
  }
  return {
    lent,
    keyed,
    kept,
    receipts,
    model: vertex({ ...lent, key: () => keyed.key, poll: 0 }),
    counts: () => [tokens, calls],
  }
}

let ask = (model: string): Asked => ({
  model,
  items: [{ kind: 'user', text: 'a blue cup' }],
  tools: [],
})

let frames = (...values: unknown[]) =>
  new Response(
    values.map((value) => 'data: ' + JSON.stringify(value) + '\n\n').join(''),
  )

test('Vertex streams text and rotates its vault-backed OAuth credential', async () => {
  let f = fixture((path, body) => {
    equal(path, FLASH + ':streamGenerateContent?alt=sse')
    equal((body as { contents: unknown }).contents, [{
      role: 'user',
      parts: [{ text: 'a blue cup' }],
    }])
    return frames({
      responseId: 'text-1',
      candidates: [{
        content: {
          parts: [{ thought: true, text: 'thinking' }, { text: 'blue ' }],
        },
      }],
    }, {
      candidates: [{
        content: { parts: [{ text: 'cup' }] },
        finishReason: 'STOP',
      }],
      usageMetadata: {
        promptTokenCount: 8,
        candidatesTokenCount: 2,
        thoughtsTokenCount: 1,
      },
    })
  })
  let deltas: string[] = []
  let first = await f.model({
    ...ask(FLASH),
    onText: ({ text }) => deltas.push(text),
  })
  equal(deltas, ['blue ', 'cup'])
  equal(first.items, [{ kind: 'assistant', text: 'blue cup' }])
  equal(first.usage?.output_tokens, 3)
  await f.model(ask(FLASH))
  equal(f.counts(), [1, 2])
  f.keyed.key = credential('rotated')
  await f.model(ask(FLASH))
  equal(f.counts(), [2, 3])
})

test('Nano Banana 3 persists and recovers an image with the original call and metered cost', async () => {
  let f = fixture((path, body) => {
    equal(path, NANO_BANANA + ':generateContent')
    equal((body as { generationConfig: unknown }).generationConfig, {
      maxOutputTokens: 4096,
      responseModalities: ['IMAGE'],
      imageConfig: {
        imageSize: '1024x1024',
        background: 'TRANSPARENT',
        imageOutputOptions: { mimeType: 'image/png' },
      },
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
    })
    return Response.json({
      responseId: 'image-1',
      candidates: [{
        content: {
          parts: [{ inlineData: { data: PNG, mimeType: 'image/png' } }],
        },
        finishReason: 'STOP',
      }],
      usageMetadata: {
        promptTokenCount: 10,
        candidatesTokenCount: 1120,
        candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }],
      },
    })
  })
  let req: Asked = {
    ...ask(NANO_BANANA),
    call: 'image-call',
    input: {
      size: '1024x1024',
      quality: 'low',
      output_format: 'png',
      background: 'transparent',
    },
    onMedia: (receipt) => {
      ok(f.receipts.has(receipt.call))
      return Promise.resolve()
    },
  }
  equal(f.model.quote?.(req, 0.01), null)
  ok(f.model.quote?.(req, 1)?.dollars)
  let reply = await f.model(req)
  equal(reply.artifacts?.[0]?.call, 'image-call')
  equal(reply.costReported, false)
  equal(Math.round(reply.cost! * 1e6), 33615)
  equal(f.kept, [PNG])
  equal(await f.model.recover?.('image-call'), reply)
  equal(f.counts(), [1, 1])
})

test('Veo films this turn from its first frame, asks after it until done and charges its seconds', async () => {
  let op = MODEL + VEO + '/operations/op-1'
  let polls = 0
  let f = fixture((path, body) => {
    if (path == VEO + ':predictLongRunning') {
      equal(body, {
        instances: [{
          prompt: 'a blue cup',
          image: { bytesBase64Encoded: PNG, mimeType: 'image/png' },
        }],
        parameters: {
          sampleCount: 1,
          durationSeconds: 4,
          resolution: '1080p',
          generateAudio: false,
        },
      })
      return Response.json({ name: op })
    }
    equal([path, body], [VEO + ':fetchPredictOperation', { operationName: op }])
    if (++polls == 1) return new Response('busy', { status: 503 })
    return Response.json(
      polls == 2 ? { name: op } : {
        name: op,
        done: true,
        response: {
          videos: [{ bytesBase64Encoded: MP4, mimeType: 'video/mp4' }],
        },
      },
    )
  })
  let req: Asked = {
    ...ask(VEO),
    items: [
      { kind: 'user', text: 'a red cup' },
      { kind: 'assistant', text: 'Generated media' },
      { kind: 'user', text: 'a blue cup' },
      {
        kind: 'image',
        bytes: fromBase64(PNG),
        mediaType: 'image/png',
        label: 'cup.png',
      },
    ],
    call: 'video-call',
    input: { duration: 4, resolution: '1080p', audio: false },
  }
  equal(f.model.quote?.(req, 0.39), null)
  equal(f.model.quote?.(req, 1), { dollars: 0.4, tokens: 0 })
  let reply = await f.model(req)
  equal([reply.artifacts?.[0]?.call, reply.cost, polls], ['video-call', 0.4, 3])
  equal(f.kept, [MP4])
  equal(await f.model.recover?.('video-call'), reply)
})

test('Veo refuses what it cannot film, and says why an operation failed', async () => {
  let done: unknown
  let f = fixture((path) =>
    Response.json(
      path.endsWith(':predictLongRunning')
        ? { name: 'op' }
        : { name: 'op', done: true, ...done as object },
    )
  )
  let refused = async (input: Record<string, unknown>, said: string) =>
    await throws(() => f.model({ ...ask(VEO), input }), said)
  await refused({ duration: 5 }, 'A Veo duration is 4, 6 or 8 seconds')
  await refused({ resolution: '8k' }, `${VEO} renders 720p, 1080p, 4k`)
  await refused({ fps: 24 }, 'Unsupported Veo option: fps')
  equal(f.counts(), [0, 0])
  done = { error: { code: 8, message: 'Quota exceeded' } }
  await refused({}, 'Vertex AI refused the request (HTTP 429): Quota exceeded')
  done = { response: { raiMediaFilteredReasons: ['Faces'] } }
  await refused({}, 'Vertex AI filtered the video: Faces')
})

test('Lyria sets this turn to music, keeps its words and charges the song', async () => {
  let mp3 = toBase64(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]))
  let finishReason = 'STOP'
  let f = fixture((path, body) => {
    equal([path, body], ['lyria-3-pro-preview:generateContent', {
      contents: [{ role: 'user', parts: [{ text: 'a blue cup' }] }],
      generationConfig: { responseModalities: ['AUDIO', 'TEXT'] },
    }])
    let parts = finishReason == 'STOP'
      ? [
        { text: 'A slow harp.' },
        { inlineData: { mimeType: 'audio/mpeg', data: mp3 } },
      ]
      : []
    return Response.json({
      responseId: 'song-1',
      candidates: [{ content: { parts }, finishReason }],
    })
  })
  let req: Asked = {
    ...ask('lyria-3-pro-preview'),
    modalities: ['text', 'audio'],
    call: 'song-call',
  }
  equal(f.model.quote?.(req, 0.07), null)
  equal(f.model.quote?.(req, 1), { dollars: 0.08, tokens: 0 })
  let reply = await f.model(req)
  equal([reply.artifacts?.[0]?.call, reply.cost], ['song-call', 0.08])
  equal(reply.items, [{ kind: 'assistant', text: 'A slow harp.' }])
  equal(f.kept, [mp3])
  equal(await f.model.recover?.('song-call'), reply)
  finishReason = 'RECITATION'
  await throws(
    () => f.model(req),
    'Vertex AI stopped the request: RECITATION',
  )
})

test('Vertex direct text limits output to the host budget before buying', async () => {
  let f = fixture((path, body) => {
    equal(path, FLASH + ':streamGenerateContent?alt=sse')
    equal(
      (body as { generationConfig: { maxOutputTokens: number } })
        .generationConfig.maxOutputTokens,
      32,
    )
    return frames({
      candidates: [{
        content: { parts: [{ text: 'hello' }] },
        finishReason: 'STOP',
      }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
    })
  })
  let settled: unknown[] = []
  let door = native(f.lent, f.keyed, {
    hold: (quote) => {
      ok(quote(1))
      return Promise.resolve({
        value: { tokens: 32, dollars: 0.003 },
        settle: (dollars, reported) => {
          settled.push(dollars, reported)
          return Promise.resolve()
        },
      })
    },
  })
  equal(door.serves?.(NANO_BANANA), false)
  let result = await door.run(FLASH, { prompt: 'say hello' }) as {
    response: string
  }
  equal(result.response, 'hello')
  equal(settled, [0.000008, false])
})

test('Vertex says why a request was refused, and names no project', async () => {
  let status = 400
  let f = fixture(() =>
    Response.json([{ error: { message: 'Prompt too long' } }], { status })
  )
  await throws(
    () => f.model(ask(FLASH)),
    'Vertex AI refused the request (HTTP 400): Prompt too long',
  )
  status = 403
  let error = await f.model(ask(FLASH)).catch((e) => e)
  equal(error.message, 'Vertex AI refused the request (HTTP 403)')
})

test('Vertex sends no model request when the service account is unconfigured', async () => {
  let f = fixture(() => Response.error())
  f.keyed.key = ''
  await throws(
    () => f.model(ask(FLASH)),
    'Vertex AI needs a scoped service account key',
  )
  equal(f.counts(), [0, 0])
})

test('a generation is sent once and a token exchange once more, each failure heard', async () => {
  let down = () => new Response('', { status: 503 })
  for (let signedIn of [true, false]) {
    let f = fixture(down)
    let tokens = 0, failed = 0
    let model = vertex({
      ...f.lent,
      key: () => f.keyed.key,
      clock: { ...system, pause: () => Promise.resolve() },
      observe: ({ kind }) => void (kind == 'attempt-failed' && failed++),
      fetch: (input, init) => {
        if (signedIn || String(input) != TOKEN) return f.lent.fetch(input, init)
        tokens++
        return Promise.resolve(down())
      },
    })
    let error = await model(ask(FLASH)).catch((e) => e)
    equal([error.code, error.counted], ['http_503', true])
    equal(
      [f.counts()[1], tokens, failed],
      signedIn ? [1, 0, 1] : [0, 2, 2],
    )
  }
})
