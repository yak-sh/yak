// Speech through an app's ./api/speech/ door (@yaks/serving/app-speech), with Deepgram stood
// in for: text spoken and a recording heard for a member, each charged to the
// space's model budget, and refused once the pilot has spent its share or the
// space its budget.
import { clock, equal, test, tick, until } from '@yaks/testing'
import { preparedPlatform as platform } from './testing.ts'
import { stamp } from './directory.ts'
import { endpoints } from './endpoints.ts'
import { budget } from '@yaks/billing/meter'
import type { Bundle } from '@yaks/graph'
import { DEEPGRAM, ELEVENLABS, Lost, turns } from '@yaks/speech'
import { caught, observer, within } from '@yaks/workerd/defects'
import { speechDoor as doorOver } from '@yaks/serving/app-speech'
import { unread } from '@yaks/serving/speech-account'
import { sampled, speechHost } from './speech.ts'
import { upgrading } from '@yaks/workerd/socket'
import type { Asked } from './apps.ts'
import { begin, connect, grant, integrationEid, need } from '@yaks/connections'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { ctxOf } from './connections.ts'

let speechDoor = doorOver(speechHost)

let left = 199.5
let voices: string[] = []
let deepgram = endpoints(globalThis).open(async (req) => {
  let url = new URL(req.url)
  if (url.pathname == '/v1/projects') {
    return Response.json({ projects: [{ project_id: 'p' }] })
  }
  if (url.pathname.endsWith('/balances')) {
    return Response.json({ balances: [{ amount: left }] })
  }
  // OpenAI's realtime stream, opened as Workers open one, reading a line.
  if (url.pathname == '/v1/realtime') {
    let on: Record<string, ((e: { data?: unknown }) => void)[]> = {}
    let fire = (data: object) =>
      on.message?.forEach((f) => f({ data: JSON.stringify(data) }))
    let auth = req.headers.get('authorization')
    let webSocket = {
      accept: () => {},
      close: () => {},
      addEventListener: (type: string, f: (e: { data?: unknown }) => void) =>
        void (on[type] ??= []).push(f),
      send: (data: string) => {
        let m = JSON.parse(data)
        if (m.type == 'session.update') {
          voices.push(`${m.session.audio.output.voice} ${auth}`)
        }
        if (m.type != 'response.create') return
        queueMicrotask(() => {
          fire({ type: 'response.output_audio.delta', delta: 'BAU=' })
          fire({ type: 'response.done' })
        })
      },
    }
    return Object.assign(new Response(null), { webSocket })
  }
  if (url.pathname == '/v1/speak') {
    voices.push(url.searchParams.get('model')!)
    return new Response(new Uint8Array([1, 2, 3]))
  }
  // ElevenLabs, which says who asked by its own header, or by the bearer
  // token a sign-in to its MCP server took.
  let eleven = req.headers.get('xi-api-key') ??
    req.headers.get('authorization')
  if (url.pathname.startsWith('/v1/text-to-speech/')) {
    voices.push(`${url.pathname.split('/').at(-1)} ${eleven}`)
    return new Response(new Uint8Array([6]))
  }
  if (url.pathname == '/v1/speech-to-text' && eleven == 'platform-key') {
    let form = await req.formData()
    if (form.get('model_id') == 'scribe_v3') {
      return Response.json({
        text: 'Book Friday',
        words: [{
          text: 'Book Friday',
          start: 0,
          end: 120,
          speaker_id: 'speaker_0',
        }],
      })
    }
  }
  if (url.pathname == '/v2/voices') {
    return Response.json({
      voices: [
        { voice_id: 'v1', name: `Ada ${eleven}`, category: 'generated' },
        { voice_id: 'v2', name: 'Stock', category: 'premade' },
      ],
    })
  }
  if (url.pathname == '/v1/text-to-voice/design') {
    let { voice_description } = await req.json()
    return Response.json({
      previews: [{
        generated_voice_id: `g-${voice_description}`,
        audio_base_64: 'AQI=',
        duration_secs: 3,
      }],
    })
  }
  if (url.pathname == '/v1/text-to-voice') {
    let { generated_voice_id, voice_name } = await req.json()
    return Response.json({ voice_id: `${generated_voice_id}-${voice_name}` })
  }
  // OpenRouter's transcriptions, heard with the key of a space's connection.
  if (url.pathname == '/v1/audio/transcriptions') {
    let form = await req.formData()
    return Response.json({
      text: `Book Friday. Done. ${req.headers.get('authorization')}`,
      duration: 4,
      segments: [
        { start: 0, end: 1.5, text: 'Book Friday.', speaker: 0 },
        { start: 2, end: 4, text: `Done. ${form.get('diarize')}`, speaker: 1 },
      ],
      usage: { seconds: 4, cost: 0.0001 },
    })
  }
  // Google's voice, in the project its service account names, which says
  // who asked: 24 kHz PCM over server-sent events.
  if (url.pathname.endsWith(':streamGenerateContent')) {
    let { generationConfig: g } = await req.json()
    voices.push(
      `${g.speechConfig.voiceConfig.voice} ${
        req.headers.get('authorization')
      } ${url.pathname.split('/')[3]}`,
    )
    let part = { inlineData: { data: 'BAU=' } }
    return new Response(
      `data: ${
        JSON.stringify({ candidates: [{ content: { parts: [part] } }] })
      }\n\n`,
    )
  }
  // OpenAI's voice, which says who asked.
  if (url.pathname == '/v1/audio/speech') {
    let { voice } = await req.json()
    voices.push(`${voice} ${req.headers.get('authorization')}`)
    return new Response(new Uint8Array([4, 5]))
  }
  await req.arrayBuffer()
  return Response.json({
    metadata: { duration: 120 },
    results: { channels: [{ alternatives: [{ transcript: 'Book Friday' }] }] },
  })
})

let fixture = async (dollars = 1, vars: Record<string, unknown> = {}) => {
  let p = platform('speech', {
    DEEPGRAM_API_KEY: 'a-key',
    OPENAI_VOICE_KEY: 'o-key',
    SPEECH_API: deepgram.url,
    SPEECH_FLOOR: '195',
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
    ...vars,
  })
  let person = crypto.randomUUID(), eid = crypto.randomUUID()
  await p.dir.apply({
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid },
        space: { slug: 'choir', store: 'choir' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person, space: eid, role: 'owner' },
      },
    ],
  }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
  await stamp(p.env, {
    entities: [{
      entity: { eid },
      budget: { dollars },
      starter: { dollars: 0 },
    }],
  })
  let space = async () => (await p.dir.at(eid))!
  let app = crypto.randomUUID()
  // The app using an ElevenLabs connection of the space's, its key `key`.
  let connected = async (key: string) => {
    let c = ctxOf(p.env, { person, role: 'owner' })
    let made = await c.graph.apply(
      await need(c.graph.read, { owner: eid, app, integration: 'elevenlabs' }),
    )
    await connect(c, made.find((b) => b.connection)!.entity.eid, { key })
  }
  // The same through an integration connected by signing in, `key` its grant.
  let granted = async (key: string, integration: string) => {
    let c = ctxOf(p.env, { person, role: 'owner' })
    let made = await c.graph.apply(
      await need(c.graph.read, { owner: eid, app, integration }),
    )
    let connection = made.find((b) => b.connection)!.entity.eid
    c.fetch = () => Promise.resolve(Response.json({ key }))
    let { attempt } = await begin(c, connection)
    await connect(c, connection, {
      attempt: attempt!,
      callback: `https://yaks.app/connections/callback?code=probe&state=${
        attempt!.state
      }`,
    })
  }
  // ElevenLabs' MCP server connected by the person in the space, holding
  // `key`: granted to the app, or else for everyone in the space.
  let signedIn = async (key: string, shared?: boolean) => {
    let c = ctxOf(p.env, { person, role: 'owner' })
    let server = crypto.randomUUID(), name = `mcp:${server}`
    let url = 'https://api.elevenlabs.io/v1/mcp'
    await c.graph.apply([
      {
        entity: { eid: server },
        mcp_server: {
          owner: person,
          space: eid,
          name: 'ElevenLabs',
          url,
          ...shared != null ? { everyone: shared } : {},
        },
      },
      {
        entity: { eid: integrationEid(name) },
        integration: {
          name,
          owner: person,
          resource: url,
          hosts: ['api.elevenlabs.io'],
        },
      },
    ])
    let made = await c.graph.apply(
      await need(c.graph.read, { owner: person, integration: name }),
    )
    await connect(c, made.find((b) => b.connection)!.entity.eid, { key })
    if (shared == null) {
      await c.graph.apply(
        await grant(c.graph.read, { app, person, at: `mcp:${server}` }),
      )
    }
  }
  // Asked by the person, or by the app's own worker as itself.
  let ask = async (
    path: string,
    body: BodyInit | null,
    type = '',
    by = person,
  ) => {
    let route = path.split('?')[0]
    let res = await speechDoor({
      env: p.env,
      req: new Request('https://choir.yaks.app/x/api' + path, {
        method: body == null ? 'GET' : 'POST',
        headers: { 'content-type': type },
        body,
      }),
      path: route,
      space: await space(),
      app: { eid: app, access: 'private' },
      who: { person: by, role: 'owner' },
      refuse: () => Promise.resolve(new Response(null, { status: 401 })),
      json: (status: number, code: string, says?: string) =>
        Response.json({ error: { code, message: says } }, { status }),
    } as unknown as Asked)
    return res!
  }
  return { p, eid, app, space, ask, connected, granted, signedIn }
}

test('a member’s text is spoken and a recording heard, each charged to the space', async () => {
  unread()
  left = 199.5
  let { space, ask } = await fixture()
  let spoke = await ask('/speech/speak', '{"text":"Hello choir"}', 'text/json')
  equal(spoke.headers.get('content-type'), 'audio/mpeg')
  equal([...new Uint8Array(await spoke.arrayBuffer())], [1, 2, 3])
  let heard = await ask('/speech/hear', new Uint8Array([9]), 'audio/webm')
  equal(await heard.json(), {
    text: 'Book Friday',
    turns: [{ speaker: 0, text: 'Book Friday' }],
    seconds: 120,
  })
  // 11 characters at $0.030 a thousand, and two minutes at $0.0043.
  equal(budget(await space()).spent.toFixed(6), '0.008930')
})

test('speech is refused once the pilot spent its share, or the space its budget', async () => {
  unread()
  left = 194.99
  let { ask } = await fixture()
  let code = async (r: Response) => [r.status, (await r.json()).error.code]
  equal(await code(await ask('/speech/speak', '{"text":"Hi"}', 'text/json')), [
    503,
    'speech_off',
  ])
  unread()
  left = 199.5
  let broke = await fixture(0)
  equal(
    await code(await broke.ask('/speech/speak', '{"text":"Hi"}', 'text/json')),
    [
      402,
      'limit',
    ],
  )
  equal(await code(await ask('/speech/speak', '{}', 'text/json')), [
    400,
    'bad_request',
  ])
})

test('a voice’s sample is spoken once and kept for every space after', async () => {
  unread()
  left = 199.5
  voices = []
  let { p, space } = await fixture()
  equal([...(await sampled(p.env, await space(), 'aura-2-draco-en')).bytes], [
    1,
    2,
    3,
  ])
  equal([...(await sampled(p.env, await space(), 'aura-2-draco-en')).bytes], [
    1,
    2,
    3,
  ])
  equal(voices, ['aura-2-draco-en'])
  equal(
    await sampled(p.env, await space(), 'aura-2-nobody-en').catch((e) =>
      e.message
    ),
    'Pick one of the voices listed.',
  )
})

test('text spoken in a voice of another provider goes to it, with its own key', async () => {
  unread()
  left = 199.5
  voices = []
  let { ask, space } = await fixture()
  let spoke = await ask(
    '/speech/speak',
    '{"text":"Hello choir","voice":"cedar"}',
    'text/json',
  )
  equal(spoke.headers.get('content-type'), 'audio/wav')
  equal([...new Uint8Array(await spoke.arrayBuffer()).subarray(44)], [4, 5])
  equal(voices, ['cedar Bearer o-key'])
  // 11 characters at OpenAI's $0.025 a thousand.
  equal(budget(await space()).spent.toFixed(6), '0.000275')
})

// A Google Cloud service account, its key made for the test.
let pair = await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 1024,
    publicExponent: Uint8Array.of(1, 0, 1),
    hash: 'SHA-256',
  },
  true,
  ['sign'],
)
let serviceAccount = JSON.stringify({
  type: 'service_account',
  project_id: 'choir-cloud',
  client_email: 'speech@choir-cloud.invalid',
  private_key: `-----BEGIN PRIVATE KEY-----\n${
    btoa(String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.exportKey('pkcs8', pair.privateKey),
      ),
    ))
  }\n-----END PRIVATE KEY-----\n`,
})

test('Google is asked in its service account’s project, with the hour’s token it is exchanged for', async () => {
  unread()
  voices = []
  let outside = globalThis.fetch
  let exchanged = 0
  globalThis.fetch = (input, init) =>
    String(input) == 'https://oauth2.googleapis.com/token'
      ? Promise.resolve(
        Response.json({ access_token: `g-${++exchanged}`, expires_in: 3600 }),
      )
      : outside(input, init)
  try {
    let { ask, space } = await fixture(1, {
      GOOGLE_VERTEX_SERVICE_ACCOUNT: serviceAccount,
    })
    let speak = async () => {
      let spoke = await ask(
        '/speech/speak',
        '{"text":"Hello choir","voice":"Kore"}',
        'text/json',
      )
      equal(spoke.headers.get('content-type'), 'audio/wav')
      return [...new Uint8Array(await spoke.arrayBuffer()).subarray(44)]
    }
    equal(await speak(), [4, 5])
    equal(await speak(), [4, 5])
    equal(voices, Array(2).fill('Kore Bearer g-1 choir-cloud'))
    // 11 characters, twice, at Flash-Lite's $0.016 a thousand.
    equal(budget(await space()).spent.toFixed(6), '0.000352')
  } finally {
    globalThis.fetch = outside
  }
})

let error = async (r: Response) => [r.status, (await r.json()).error.code]

test('an app speaks, lists and makes ElevenLabs voices with the key of the connection it uses, charged to that account', async () => {
  unread()
  left = 199.5
  voices = []
  let { space, ask, connected } = await fixture()
  equal(
    await error(
      await ask(
        '/speech/speak',
        '{"text":"Hi","provider":"elevenlabs"}',
        'text/json',
      ),
    ),
    [400, 'bad_request'],
  )
  await connected('their-key')
  let spoke = await ask(
    '/speech/speak',
    '{"text":"Hello choir","voice":"v1","provider":"elevenlabs"}',
    'text/json',
  )
  equal([...new Uint8Array(await spoke.arrayBuffer())], [6])
  equal(voices, ['v1 their-key'])
  equal(await (await ask('/speech/voices?provider=elevenlabs', null)).json(), {
    provider: 'elevenlabs',
    voices: [
      { id: 'v1', name: 'Ada their-key', about: '', custom: true },
      { id: 'v2', name: 'Stock', about: '' },
    ],
  })
  let designed = await (await ask(
    '/speech/design',
    '{"description":"captain"}',
    'application/json',
  )).json()
  equal(designed, {
    designs: [{
      id: 'g-captain',
      audio: 'AQI=',
      type: 'audio/mpeg',
      seconds: 3,
    }],
  })
  let kept = await ask(
    '/speech/voice',
    '{"design":"g-captain","name":"Cap","description":"captain"}',
    'application/json',
  )
  equal(await kept.json(), { voice: 'g-captain-Cap' })
  equal(budget(await space()).spent, 0)
})

test('an app granted the person’s ElevenLabs sign-in speaks and lists their voices with it, charged to their account', async () => {
  unread()
  voices = []
  let { space, ask, signedIn } = await fixture(1, {
    ELEVENLABS_API_KEY: 'platform-key',
  })
  await signedIn('their-token')
  let spoke = await ask(
    '/speech/speak',
    '{"text":"Hello choir","voice":"v1","provider":"elevenlabs"}',
    'text/json',
  )
  equal([...new Uint8Array(await spoke.arrayBuffer())], [6])
  equal(voices, ['v1 Bearer their-token'])
  equal(
    (await (await ask('/speech/voices?provider=elevenlabs', null)).json())
      .voices,
    [
      { id: 'v1', name: 'Ada Bearer their-token', about: '', custom: true },
      { id: 'v2', name: 'Stock', about: '' },
    ],
  )
  equal(budget(await space()).spent, 0)
})

test('an app asking as itself speaks with an ElevenLabs sign-in its space’s owner connected for everyone there, and not one kept for them alone', async () => {
  unread()
  for (let shared of [false, true]) {
    voices = []
    let { app, ask, signedIn } = await fixture()
    await signedIn('owners-token', shared)
    let spoke = await ask(
      '/speech/speak',
      '{"text":"Hi","voice":"v1","provider":"elevenlabs"}',
      'text/json',
      app,
    )
    equal(
      [spoke.status, voices],
      shared ? [200, ['v1 Bearer owners-token']] : [400, []],
    )
  }
})

test('without an account connection a configured platform ElevenLabs key bills the space and lists stock voices', async () => {
  voices = []
  let { space, ask } = await fixture(1, { ELEVENLABS_API_KEY: 'platform-key' })
  let spoke = await ask(
    '/speech/speak',
    '{"text":"Hello choir","voice":"v2","provider":"elevenlabs"}',
    'application/json',
  )
  equal(spoke.status, 200)
  equal(voices, ['v2 platform-key'])
  equal(await (await ask('/speech/voices?provider=elevenlabs', null)).json(), {
    provider: 'elevenlabs',
    voices: [{ id: 'v2', name: 'Stock', about: '' }],
  })
  equal(budget(await space()).spent, 11 / 1000 * 0.08)
})

test('unnamed speech uses the platform ElevenLabs key and the shared space budget', async () => {
  voices = []
  let { space, ask, connected } = await fixture(1, {
    ELEVENLABS_API_KEY: 'platform-key',
  })
  await connected('their-key')
  let spoke = await ask('/speech/speak', '{"text":"Hello"}', 'application/json')
  equal(spoke.status, 200)
  equal(voices, [`${ELEVENLABS.speak!.voice} platform-key`])
  let recording = await ask('/speech/hear', 'recording', 'audio/mpeg')
  equal(await recording.json(), {
    text: 'Book Friday',
    turns: [{ speaker: 0, text: 'Book Friday', from: 0, to: 120 }],
    seconds: 120,
  })
  equal(budget(await space()).spent, 0.0004 + 0.20 / 30)
})

test('an app hears through the OpenRouter connection it uses, telling speakers apart, charged to that account', async () => {
  let { space, ask, granted } = await fixture()
  let hear = () => ask('/speech/hear?provider=openrouter', 'rec', 'audio/mpeg')
  equal(await error(await hear()), [400, 'bad_request'])
  await granted('or-key', 'openrouter')
  equal(await (await hear()).json(), {
    text: 'Book Friday. Done. Bearer or-key',
    turns: [
      { speaker: 0, text: 'Book Friday.', from: 0, to: 1.5 },
      { speaker: 1, text: 'Done. true', from: 2, to: 4 },
    ],
    seconds: 4,
  })
  equal(
    await error(
      await ask(
        '/speech/speak',
        '{"text":"Hi","provider":"openrouter"}',
        'application/json',
      ),
    ),
    [400, 'speech_refused'],
  )
  equal(budget(await space()).spent, 0)
})

test('without a connection the app uses, ElevenLabs is refused, and the platform’s providers make no voices', async () => {
  unread()
  left = 199.5
  voices = []
  let { ask } = await fixture()
  equal(
    await error(
      await ask(
        '/speech/speak',
        '{"text":"Hi","voice":"JBFqnCBsd6RMkjVDRZzb","provider":"elevenlabs"}',
        'text/json',
      ),
    ),
    [400, 'bad_request'],
  )
  equal(
    await error(
      await ask(
        '/speech/design?provider=deepgram',
        '{"description":"x"}',
        'application/json',
      ),
    ),
    [403, 'speech_own'],
  )
  equal(voices, [])
})

test('a stream refused before it opens is asked for once, and is a bug only when asking again would not help', async () => {
  let cases: [number, string][] = [[503, 'warning'], [401, 'error']]
  for (let [status, level] of cases) {
    let asked = 0, lost: Lost[] = [], rows: Bundle[] = []
    let refusing = endpoints(globalThis).open(() => {
      asked++
      return new Response('no', { status })
    })
    let env = {
      ERRORS: {
        send: (sent: Bundle[]) => Promise.resolve(void rows.push(...sent)),
      },
    }
    within(env, {}, () =>
      turns({
        provider: {
          ...DEEPGRAM,
          live: refusing.url.replace('https:', 'wss:'),
        },
        key: 'k',
        format: { encoding: 'mulaw', rate: 8000 },
        open: upgrading({ request: 'a stream' }),
        observe: observer(),
        told: {
          end: () => {},
          lost: (why) => {
            lost.push(why)
            caught(new Lost(`A stream was lost: ${why.message}`, why), {})
          },
        },
      }), clock())
    await until(() => lost.length)
    await tick()
    await refusing.stop()
    equal([asked, lost.length], [1, 1])
    equal(
      rows.flatMap((row) =>
        row.error ? [(row.error as { level: string }).level] : []
      ),
      [level],
    )
  }
})
