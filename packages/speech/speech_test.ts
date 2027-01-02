import { clock, equal, test, tick, until } from '@yaks/testing'
import type { Observation } from '@yaks/outside'
import { assertRejects, assertThrows } from '@std/assert'
import {
  accept,
  balance,
  base64,
  checkSetup,
  connect,
  DEEPGRAM,
  ELEVENLABS,
  type Fired,
  type Format,
  GEMINI,
  hangup,
  hear,
  type Keyed,
  type Lost,
  OPENAI,
  type Provider,
  type Socket,
  sounds,
  speak,
  SpeechError,
  talk,
  turns,
  unbase64,
  type Words,
} from './mod.ts'
import { pageLine, talkingCall } from './testing.ts'

// A provider answering every call with `said`, keeping what it was asked.
let answering = (
  said: (url: string) => Response,
  provider: Provider = DEEPGRAM,
) => {
  let asked: { url: string; init: RequestInit }[] = []
  let fetch = ((url: string, init: RequestInit) => {
    asked.push({ url: String(url), init })
    return Promise.resolve(said(String(url)))
  }) as typeof globalThis.fetch
  return { asked, fetch, provider, key: 'k1' }
}

test('speaking asks the voice for the format, with the key, and prices the characters', async () => {
  let o = answering(() => new Response(new Uint8Array([7, 8])))
  let said = await speak({ ...o, text: 'x'.repeat(500) })
  let url = new URL(o.asked[0].url)
  equal(url.pathname, '/v1/speak')
  equal(url.searchParams.get('model'), 'aura-2-thalia-en')
  equal(url.searchParams.get('encoding'), 'mp3')
  equal(url.searchParams.has('container'), false)
  equal(
    (o.asked[0].init.headers as Record<string, string>).authorization,
    'token k1',
  )
  equal(JSON.parse(String(o.asked[0].init.body)), { text: 'x'.repeat(500) })
  equal(said.type, 'audio/mpeg')
  equal(said.dollars, 0.015)
  equal([...new Uint8Array(await new Response(said.body).arrayBuffer())], [
    7,
    8,
  ])
})

test('each provider is asked to speak at the speed given, held within its own', async () => {
  let asked = async (provider: Provider, speed: number) => {
    let o = answering(() => new Response(new Uint8Array(1)), provider)
    await speak({ ...o, text: 'Hi.', speed })
    let { url, init } = o.asked[0]
    return provider == DEEPGRAM
      ? new URL(url).searchParams.get('speed')
      : JSON.parse(String(init.body)).speed
  }
  equal(await asked(DEEPGRAM, 1.3), '1.3')
  equal(await asked(DEEPGRAM, 2), '1.5')
  equal(await asked(DEEPGRAM, 1), null)
  // OpenAI speaks a line on a realtime stream, at the realtime models' pace.
  let spoke = (speed: number) => {
    let s = socket()
    void speak({
      provider: OPENAI,
      key: 'k1',
      text: 'Hi.',
      speed,
      open: s.open,
    })
    s.fire('open')
    return s.json()[0].session.audio.output.speed
  }
  equal([spoke(1.3), spoke(1), spoke(2)], [1.3, undefined, 1.5])
  let { s } = talking(() => Promise.resolve(''), 2)
  s.fire('open')
  equal(s.json()[0].session.audio.output.speed, 1.5)
})

test('a refusal says the provider’s words, and only a 429 or 5xx is tried again', async () => {
  for (let [status, retry] of [[401, false], [429, true], [503, true]]) {
    let o = answering(() => new Response('nope', { status: Number(status) }))
    let error = await assertRejects(
      () => speak({ ...o, text: 'Hi' }),
      SpeechError,
      `deepgram answered ${status} to /v1/speak: nope`,
    )
    equal(error.retry, retry)
  }
})

test('the balance adds up every project’s', async () => {
  let o = answering((url) =>
    Response.json(
      url.endsWith('/projects')
        ? { projects: [{ project_id: 'a' }, { project_id: 'b' }] }
        : { balances: [{ amount: url.includes('/a/') ? 199.5 : 0.25 }] },
    )
  )
  equal(await balance(o), 199.75)
})

// What Deepgram answers a recording, its utterances each `[speaker, text,
// from, to]`.
let listened = (
  duration: number,
  ...said: [number, string, number, number][]
) =>
  Response.json({
    metadata: { duration },
    results: {
      channels: [{
        alternatives: [{ transcript: said.map(([, text]) => text).join(' ') }],
      }],
      utterances: said.map(([speaker, transcript, start, end]) => ({
        speaker,
        transcript,
        start,
        end,
      })),
    },
  })

test('a recording is heard with its type, priced by its minutes', async () => {
  let o = answering(() => listened(60, [0, 'Call me', 0.5, 1.25]))
  equal(await hear({ ...o, audio: new Uint8Array([1]), type: 'audio/webm' }), {
    text: 'Call me',
    turns: [{ speaker: 0, text: 'Call me', from: 0.5, to: 1.25 }],
    seconds: 60,
    dollars: 0.0043,
  })
  equal(
    (o.asked[0].init.headers as Record<string, string>)['content-type'],
    'audio/webm',
  )
})

test('a recording of two voices is heard as turns, each with its speaker', async () => {
  let o = answering(() =>
    listened(
      9,
      [0, 'I move we adopt the budget.', 0.3, 2.1],
      [1, 'Second.', 2.6, 3.0],
      [0, 'All in favor?', 3.4, 4.2],
    )
  )
  let got = await hear({ ...o, audio: new Uint8Array([1]), type: 'audio/wav' })
  equal(got.turns, [
    { speaker: 0, text: 'I move we adopt the budget.', from: 0.3, to: 2.1 },
    { speaker: 1, text: 'Second.', from: 2.6, to: 3.0 },
    { speaker: 0, text: 'All in favor?', from: 3.4, to: 4.2 },
  ])
  equal(got.text, 'I move we adopt the budget. Second. All in favor?')
  let asked = new URL(o.asked[0].url).searchParams
  equal([asked.get('diarize_model'), asked.get('utterances')], [
    'latest',
    'true',
  ])
})

// A socket that keeps what it was sent and lets a test say what it hears.
let socket = () => {
  let on: Record<string, ((e: Fired) => void)[]> = {}
  let sent: (string | Uint8Array)[] = []
  let opened: { url: string; protocols: string[] }[] = []
  let json = () => sent.map((m) => JSON.parse(String(m)))
  let s: Socket = {
    send: (data) => void sent.push(data),
    close: () => {},
    addEventListener: (type, f) => void (on[type] ??= []).push(f),
  }
  let fire = (type: string, data?: unknown, code?: number) =>
    on[type]?.forEach((f) => f({ data, code }))
  let say = (type: string, event: Fired) => on[type]?.forEach((f) => f(event))
  return {
    sent,
    json,
    opened,
    fire,
    say,
    open: (url: string, { protocols }: Keyed) => {
      opened.push({ url, protocols })
      return s
    },
  }
}

test('a stream sends what it heard once open, tells turns, and prices its seconds', () => {
  let s = socket()
  let told: unknown[] = []
  let stream = turns({
    provider: DEEPGRAM,
    key: 'k1',
    format: { encoding: 'mulaw', rate: 8000 },
    open: s.open,
    told: {
      start: () => told.push('start'),
      end: (turn) => told.push(turn),
      lost: (why) => told.push('lost: ' + why.message),
    },
  })
  equal(s.opened, [{
    url:
      'wss://api.deepgram.com/v2/listen?model=flux-general-en&encoding=mulaw&sample_rate=8000&eot_threshold=0.5',
    protocols: ['token', 'k1'],
  }])
  stream.send(new Uint8Array(4000))
  equal(s.sent.length, 0)
  s.fire('open')
  stream.send(new Uint8Array(4000))
  equal(s.sent.length, 2)
  s.fire('message', '{"type":"TurnInfo","event":"StartOfTurn"}')
  s.fire('message', '{"type":"TurnInfo","event":"Update","transcript":"Bo"}')
  s.fire(
    'message',
    JSON.stringify({
      type: 'TurnInfo',
      event: 'EndOfTurn',
      transcript: 'Book it ',
      audio_window_start: '0.25',
      audio_window_end: '1.0',
    }),
  )
  s.fire('message', '{"type":"TurnInfo","event":"EndOfTurn","transcript":""}')
  equal(stream.close(), { seconds: 1, dollars: 0.0077 / 60 })
  equal(s.sent.at(-1), '{"type":"CloseStream"}')
  s.fire('close')
  equal(told, ['start', { speaker: 0, text: 'Book it', from: 0.25, to: 1 }])
})

test('Flux revises the partial wording before finalizing the same turn', () => {
  let s = socket()
  let partials: [string, string | undefined][] = []
  let finals: [string, string | undefined][] = []
  let stream = turns({
    provider: DEEPGRAM,
    key: 'k1',
    format: { encoding: 'linear16', rate: 16000 },
    open: s.open,
    told: {
      hearing: (text, key) => partials.push([text, key]),
      end: ({ text, key }) => finals.push([text, key]),
    },
  })
  s.fire('open')
  let hear = (event: string, transcript: string) =>
    s.fire(
      'message',
      JSON.stringify({ type: 'TurnInfo', event, transcript, turn_index: 7 }),
    )
  hear('Update', 'Flash car')
  hear('Update', 'Flash Cards')
  equal(partials, [['Flash car', '7'], ['Flash Cards', '7']])
  equal(finals, [])
  hear('EndOfTurn', 'Flash Cards.')
  equal(finals, [['Flash Cards.', '7']])
  stream.close()
})

test('Realtime transcription keeps partials and finals associated by item', () => {
  let s = socket()
  let partials: [string, string | undefined][] = []
  let finals: [string, string | undefined][] = []
  let stream = turns({
    provider: OPENAI,
    key: 'k1',
    format: { encoding: 'linear16', rate: 24000 },
    open: s.open,
    told: {
      hearing: (text, key) => partials.push([text, key]),
      end: ({ text, key }) => finals.push([text, key]),
    },
  })
  s.fire('open')
  let hear = (kind: string, item_id: string, words: object = {}) =>
    s.fire(
      'message',
      JSON.stringify({
        type: 'conversation.item.input_audio_transcription.' + kind,
        item_id,
        ...words,
      }),
    )
  hear('delta', 'first', { delta: 'Make' })
  hear('delta', 'second', { delta: 'Next' })
  hear('delta', 'first', { delta: ' it' })
  equal(partials, [['Make', 'first'], ['Next', 'second'], ['Make it', 'first']])
  equal(finals, [])
  hear('completed', 'second', { transcript: 'Next time.' })
  hear('completed', 'first', { transcript: 'Make it so.' })
  hear('delta', 'third', { delta: 'Uh' })
  hear('failed', 'third')
  equal(finals, [['Next time.', 'second'], ['Make it so.', 'first']])
  equal(partials.slice(-2), [['Uh', 'third'], ['', 'third']])
  stream.close()
})

test('a meeting’s stream tells its speakers apart, and the turns it still heard once ended', async () => {
  let s = socket()
  let told: unknown[] = []
  let stream = turns({
    provider: DEEPGRAM,
    key: 'k1',
    model: 'nova-3',
    format: { encoding: 'linear16', rate: 16000 },
    open: s.open,
    told: { end: (turn) => told.push(turn), lost: (why) => told.push(why) },
  })
  equal(
    s.opened[0].url,
    'wss://api.deepgram.com/v1/listen?model=nova-3&encoding=linear16&sample_rate=16000&smart_format=true&diarize_model=latest&endpointing=1000',
  )
  s.fire('open')
  stream.send(new Uint8Array(64000))
  let words = (...ws: [string, number, number, number][]) =>
    JSON.stringify({
      type: 'Results',
      is_final: true,
      channel: {
        alternatives: [{
          words: ws.map(([w, speaker, start, end]) => ({
            word: w,
            speaker,
            start,
            end,
          })),
        }],
      },
    })
  s.fire('message', words(['Motion', 0, 0, 0.5], ['carried', 1, 1, 1.5]))
  let ended = stream.end()
  equal(s.sent.at(-1), '{"type":"CloseStream"}')
  s.fire('message', words(['Adjourned', 1, 1.6, 2]))
  s.fire('message', '{"type":"Metadata","duration":2}')
  s.fire('close', undefined, 1000)
  equal(await ended, { seconds: 2, dollars: 2 / 60 * 0.0097 })
  equal(told, [
    { speaker: 0, text: 'Motion', from: 0, to: 0.5 },
    { speaker: 1, text: 'carried Adjourned', from: 1, to: 2 },
  ])
})

test('a stream that drops says so once', async () => {
  let s = socket()
  let told: string[] = []
  turns({
    provider: DEEPGRAM,
    key: 'k1',
    format: { encoding: 'mulaw', rate: 8000 },
    open: s.open,
    told: { end: () => {}, lost: (why) => told.push(why.message) },
  })
  s.fire('error')
  s.fire('close')
  await tick()
  equal(told, ['the stream failed'])
})

// A stream whose opening is observed, on a socket a test speaks for.
let observing = () => {
  let s = socket()
  let lost: Lost[] = [], seen: Observation[] = []
  let stream = turns({
    provider: DEEPGRAM,
    key: 'k1',
    format: { encoding: 'mulaw', rate: 8000 },
    open: s.open,
    observe: (event) => void seen.push(event),
    told: { end: () => {}, lost: (why) => lost.push(why) },
  })
  let health = () => seen.map((e) => e.kind == 'answered' || e.transient)
  return { ...s, stream, lost, seen, health }
}

test('a stream that never opens is counted once and tried once', async () => {
  let s = observing()
  s.fire('error')
  s.fire('close', undefined, 1006)
  await tick()
  equal(s.opened.length, 1)
  equal(s.seen.map((e) => [e.service, e.operation, e.kind]), [
    [DEEPGRAM.name, 'open stream', 'attempt-failed'],
  ])
  equal(s.health(), [true])
  equal(s.lost.map((e) => [e.message, e.counted]), [
    ['the stream failed', true],
  ])
})

test('a stream lost once open is not counted, nor opened again', async () => {
  let s = observing()
  s.fire('open')
  await tick()
  s.fire('close', undefined, 1006)
  await tick()
  equal(s.opened.length, 1)
  equal(s.seen.map((e) => e.kind), ['answered'])
  equal(s.lost.map((e) => [e.message, e.code, e.counted]), [
    ['the stream closed: 1006', 1006, false],
  ])
})

test('a stream refused by status is reported unless it is a 429 or 5xx', async () => {
  let cases: [number, boolean][] = [[401, false], [429, true], [503, true]]
  for (let [status, counted] of cases) {
    let s = observing()
    s.say('error', { status, reason: `it answered ${status}` })
    await tick()
    equal(s.opened.length, 1)
    equal(s.health(), [counted])
    equal(s.lost.map((e) => [e.message, e.counted]), [
      [`the stream failed: it answered ${status}`, counted],
    ])
  }
})

test('a stream closed before it opens is no failure', async () => {
  let s = observing()
  s.stream.close()
  s.fire('close', undefined, 1006)
  await tick()
  equal([s.seen, s.lost], [[], []])
})

test('a line whose stream never opens rejects counted', async () => {
  let s = socket(), seen: string[] = []
  let saying = speak({
    provider: OPENAI,
    key: 'k1',
    text: 'Hi',
    open: s.open,
    observe: (event) => void seen.push(event.kind),
  })
  s.fire('error')
  let error = await assertRejects(() => saying, SpeechError, 'stream failed')
  equal([error.counted, seen, s.opened.length], [true, ['attempt-failed'], 1])
})

// OpenAI speaking a line on a realtime stream: what it is asked, and its
// events fired back.
let reading = (format?: Format) => {
  let s = socket()
  let saying = speak({
    provider: OPENAI,
    key: 'k1',
    text: 'x'.repeat(1000),
    voice: 'marin',
    format,
    open: s.open,
  })
  s.fire('open')
  let event = (e: object) => s.fire('message', JSON.stringify(e))
  let audio = (bytes: Uint8Array) =>
    event({ type: 'response.output_audio.delta', delta: base64(bytes) })
  return { s, saying, event, audio }
}

test('OpenAI reads a line aloud on a realtime stream, in a call’s μ-law, at its own price', async () => {
  let { s, saying, event, audio } = reading({ encoding: 'mulaw', rate: 8000 })
  equal(s.opened[0], {
    url: 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini',
    protocols: ['realtime', 'openai-insecure-api-key.k1'],
  })
  let [set, line, ask] = s.json()
  equal(
    [set.session.audio.output.voice, set.session.audio.output.format],
    ['marin', { type: 'audio/pcmu' }],
  )
  equal(set.session.audio.input.turn_detection, null)
  equal(line.item.content[0].text, 'x'.repeat(1000))
  equal(ask.type, 'response.create')
  audio(new Uint8Array(500).fill(0x10))
  audio(new Uint8Array(300).fill(0x10))
  event({ type: 'response.done' })
  let said = await saying
  let bytes = new Uint8Array(await new Response(said.body).arrayBuffer())
  equal([bytes.length, said.type, said.dollars], [800, 'audio/basic', 0.025])
})

test('OpenAI’s line asked for as a file comes as a WAV of its 24 kHz PCM', async () => {
  let { s, saying, event, audio } = reading()
  equal(s.json()[0].session.audio.output.format, {
    type: 'audio/pcm',
    rate: 24000,
  })
  audio(new Uint8Array([1, 2, 3, 4]))
  event({ type: 'response.done' })
  let said = await saying
  let bytes = new Uint8Array(await new Response(said.body).arrayBuffer())
  equal(said.type, 'audio/wav')
  equal(new TextDecoder().decode(bytes.subarray(0, 4)), 'RIFF')
  equal([...bytes.subarray(44)], [1, 2, 3, 4])
})

test('OpenAI’s refusal before any audio is the line’s, and one after is its audio’s', async () => {
  let first = reading()
  first.event({ type: 'error', error: { message: 'no voice' } })
  await assertRejects(() => first.saying, SpeechError, 'no voice')
  let later = reading()
  later.audio(new Uint8Array([1, 2]))
  let said = await later.saying
  later.event({ type: 'error', error: { message: 'gone' } })
  await assertRejects(
    () => new Response(said.body).arrayBuffer(),
    SpeechError,
    'gone',
  )
  let quiet = reading()
  quiet.event({ type: 'response.done' })
  await assertRejects(() => quiet.saying, SpeechError, 'returned no audio')
  let dropped = reading()
  dropped.s.fire('close')
  await assertRejects(() => dropped.saying, SpeechError, 'the stream closed')
})

test('a μ-law clip comes without the silence its provider padded it with', async () => {
  // A tenth of a second of silence, a sound with a pause inside, and a
  // quarter second of silence after, at a call's 8 kHz.
  let clip = new Uint8Array([
    ...Array(800).fill(0xff),
    ...Array(100).fill(0x10),
    ...Array(100).fill(0xff),
    ...Array(100).fill(0x10),
    ...Array(2000).fill(0xff),
  ])
  let o = answering(() => new Response(clip))
  let said = await speak({
    ...o,
    text: 'Hi.',
    format: { encoding: 'mulaw', rate: 8000 },
  })
  let audio = new Uint8Array(await new Response(said.body).arrayBuffer())
  // 50 ms kept at each end: 400 + 100 + 100 + 100 + 400.
  equal(audio.length, 1100)
})

let MULAW = { encoding: 'mulaw', rate: 8000 } as const
let HELLO = 'Hi Jeff, Elihu here. How can I help?'

// A caller's line on a talk stream: `say` and `hush` send seconds of a sound
// or of a quiet line, and `heard` is whether each frame the model was sent
// since it last answered holds a sound.
let line = (
  s: ReturnType<typeof socket>,
  stream: { send: (audio: Uint8Array) => void },
) => {
  let from = 0
  let frame = (byte: number) => (seconds: number) =>
    stream.send(new Uint8Array(seconds * MULAW.rate).fill(byte))
  return {
    say: frame(0x10),
    hush: frame(0xff),
    heard: () => {
      let sent = s.json().filter((m) => m.audio)
      let frames = sent.slice(from).map((m) => sounds(unbase64(m.audio), MULAW))
      from = sent.length
      return frames
    },
  }
}

// A talk stream on OpenAI's realtime model, the caller's audio sent and the
// model's events fired back.
let talking = (
  calls: (name: string, args: string) => Promise<Words>,
  speed?: number,
  opens?: string,
  more: Partial<Parameters<typeof talk>[0]> = {},
) => {
  let s = socket()
  let told: unknown[] = []
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    format: MULAW,
    voice: 'cedar',
    speed,
    opens,
    ...more,
    instructions: 'Be brief.',
    tools: [{ name: 'ask', description: 'Ask.', parameters: {} }],
    open: s.open,
    told: {
      over: () => told.push('over'),
      stopped: () => told.push('stopped'),
      heard: (text) => told.push({ heard: text }),
      audio: (bytes) => told.push([...bytes]),
      said: (text) => told.push({ said: text }),
      call: calls,
      done: () => told.push('done'),
      lost: (why) => told.push('lost: ' + why.message),
    },
  })
  let event = (e: object) => s.fire('message', JSON.stringify(e))
  return { s, told, stream, event }
}

test('a talk stream is set up with the voice, tools and μ-law, then hears and speaks', () => {
  let { s, told, stream, event } = talking(() => Promise.resolve(''))
  equal(s.opened[0], {
    url: 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini',
    protocols: ['realtime', 'openai-insecure-api-key.k1'],
  })
  stream.send(new Uint8Array([1, 2]))
  s.fire('open')
  let [setup, audio] = s.json()
  equal(setup.session.audio.output, {
    format: { type: 'audio/pcmu' },
    voice: 'cedar',
  })
  equal(setup.session.tools[0].type, 'function')
  equal(audio, { type: 'input_audio_buffer.append', audio: 'AQI=' })
  event({ type: 'input_audio_buffer.speech_started' })
  event({ type: 'input_audio_buffer.speech_stopped' })
  event({
    type: 'conversation.item.input_audio_transcription.completed',
    transcript: ' Hello ',
  })
  event({ type: 'response.output_audio.delta', delta: 'AwQ=' })
  event({ type: 'response.output_audio_transcript.done', transcript: 'Hi.' })
  // The response names no model, so it is priced at the session's.
  event({
    type: 'response.done',
    response: {
      model: null,
      usage: {
        input_token_details: { audio_tokens: 100_000 },
        output_token_details: { audio_tokens: 50_000 },
      },
    },
  })
  equal(told, ['stopped', { heard: 'Hello' }, [3, 4], {
    said: 'Hi.',
  }, 'done'])
  equal(stream.close(), { seconds: 2 / 8000, dollars: 2 })
})

test('realtime usage charges cached audio and text at their cached rate, plus transcription', () => {
  let { s, stream, event } = talking(() => Promise.resolve(''))
  s.fire('open')
  event({
    type: 'conversation.item.input_audio_transcription.completed',
    transcript: 'Hello',
    usage: { type: 'duration', seconds: 60 },
  })
  event({
    type: 'response.done',
    response: {
      model: 'gpt-realtime-2.1-mini-2026-09-30',
      usage: {
        input_token_details: {
          audio_tokens: 100_000,
          text_tokens: 100_000,
          cached_tokens_details: {
            audio_tokens: 100_000,
            text_tokens: 100_000,
          },
        },
        output_token_details: { audio_tokens: 50_000 },
      },
    },
  })
  equal(stream.spent().dollars.toFixed(6), '1.053000')
  stream.close()
})

test('a tool the model asks for is answered with its output, and it goes on', async () => {
  let asked: string[] = []
  let { s, event } = talking((name, args) => {
    asked.push(`${name} ${args}`)
    return Promise.resolve('Booked.')
  })
  s.fire('open')
  event({
    type: 'response.function_call_arguments.done',
    call_id: 'c1',
    name: 'ask',
    arguments: '{"request":"Book it"}',
  })
  await until(() => s.sent.length == 3)
  equal(asked, ['ask {"request":"Book it"}'])
  equal(s.json().slice(1), [
    {
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: 'c1',
        output: 'From the ask tool:\nBooked.',
      },
    },
    { type: 'response.create' },
  ])
})

test('what the model is told mid-stream is a note it reads, asking no response', () => {
  let { s, stream } = talking(() => Promise.resolve(''))
  s.fire('open')
  stream.tell('You are building the recipe app.')
  equal(s.json().slice(1), [{
    type: 'conversation.item.create',
    item: {
      type: 'message',
      role: 'system',
      content: [{
        type: 'input_text',
        text: 'From the system:\nYou are building the recipe app.',
      }],
    },
  }])
})

test('talk streams preserve the source of supplied context, replies and failures', async () => {
  let cases: [() => Promise<Words>, string][] = [
    [() => Promise.resolve('No such app.'), 'From the ask tool:\nNo such app.'],
    [
      () => Promise.resolve({ text: 'Done.', from: 'the Operator' }),
      'From the Operator:\nDone.',
    ],
    [
      () => Promise.reject(new Error('Unavailable.')),
      'From the system:\nThat did not work: Unavailable.',
    ],
  ]
  for (let [answer, output] of cases) {
    let { s, stream, event } = talking(answer)
    s.fire('open')
    stream.tell('A fix is available.', 'Shep')
    equal(
      s.json().at(-1).item.content[0].text,
      'From Shep:\nA fix is available.',
    )
    event({
      type: 'response.function_call_arguments.done',
      call_id: 'c1',
      name: 'ask',
      arguments: '{}',
    })
    await until(() => s.sent.length == 4)
    equal(s.json().at(-2).item.output, output)
    stream.close()
  }
  let { s, stream } = talking(() => Promise.resolve(''))
  s.fire('open')
  stream.say('The task is done.', 'the Operator')
  equal(
    s.json().at(-1).response.instructions.endsWith(
      'From the Operator:\nThe task is done.',
    ),
    true,
  )
  stream.close()
})

test('a response asked for while one is under way waits for it to be done', async () => {
  let { s, stream, event } = talking(() => Promise.resolve('Booked.'))
  s.fire('open')
  let created = () => s.json().filter((m) => m.type == 'response.create').length
  event({ type: 'response.created' })
  for (let id of ['c1', 'c2']) {
    event({
      type: 'response.function_call_arguments.done',
      call_id: id,
      name: 'ask',
      arguments: '{}',
    })
  }
  stream.say('One moment.')
  await until(() => s.sent.length == 3)
  equal(created(), 0)
  // Done, it is asked to say its words, and only then once to go on with
  // both answers.
  let saying = (m: { response?: { instructions?: string } }) =>
    m.response?.instructions?.endsWith('One moment.')
  event({ type: 'response.done' })
  equal(saying(s.json().at(-1)), true)
  // Refused as another began first, it is asked again once that one is done.
  event({
    type: 'error',
    error: { code: 'conversation_already_has_active_response', message: 'x' },
  })
  event({ type: 'response.done' })
  equal(saying(s.json().at(-1)), true)
  event({ type: 'response.done' })
  equal(s.json().at(-1), { type: 'response.create' })
  event({ type: 'response.done' })
  equal(created(), 3)
})

test('a caller talking over the model stops it only once their words say something', () => {
  let { s, told, event } = talking(() => Promise.resolve(''))
  s.fire('open')
  let hear = (...words: string[]) => {
    event({ type: 'input_audio_buffer.speech_started' })
    for (let delta of words) {
      event({
        type: 'conversation.item.input_audio_transcription.delta',
        delta,
      })
    }
  }
  let cancels = () => s.json().filter((m) => m.type == 'response.cancel').length
  event({ type: 'response.created' })
  event({ type: 'response.output_audio.delta', delta: 'AQ==' })
  // An "okay", a laugh or one word lets it go on.
  hear(' Okay', '.', ' Ha', '.', ' Cool', ',', ' uh')
  hear(' One', '.')
  equal(told, [[1]])
  equal(cancels(), 0)
  // Words that say something stop what plays and the response under way,
  // whose audio still on its way is not played.
  hear(' Okay', ',', ' hold', ' on', ',', ' I')
  event({ type: 'response.output_audio.delta', delta: 'Ag==' })
  equal(told, [[1], 'over'])
  equal(cancels(), 1)
  event({ type: 'response.done' })
  // Once the response is done, a caller talking over what still plays
  // stops it with nothing to cancel, and a stop too late is no failure.
  hear(' Wait', ' stop')
  event({
    type: 'error',
    error: { code: 'response_cancel_not_active', message: 'x' },
  })
  event({ type: 'response.output_audio.delta', delta: 'Aw==' })
  equal(told, [[1], 'over', 'done', 'over', [3]])
  equal(cancels(), 1)
})

test('a stream that opens on the model’s first words asks for them once, and the model hears a quiet line until they have played', () => {
  let { s, told, stream, event } = talking(
    () => Promise.resolve(''),
    1,
    HELLO,
  )
  let caller = line(s, stream)
  s.fire('open')
  // Asked beside all it was told, with no tool to call in place of speaking.
  equal(s.json().filter((m) => m.type == 'response.create'), [{
    type: 'response.create',
    response: {
      instructions: `${s.json()[0].session.instructions}\n\n${HELLO}`,
      tools: [],
    },
  }])
  // A hello of the caller's as the line picks up, and another over half a
  // second of greeting, are a quiet line to the model: it has no turn to
  // answer with a greeting of its own.
  caller.say(0.5)
  event({ type: 'response.created' })
  event({
    type: 'response.output_audio.delta',
    delta: btoa('\x10'.repeat(4000)),
  })
  event({ type: 'response.done' })
  caller.say(0.25)
  equal(caller.heard(), [false, false])
  // The greeting has played once the line has run as long as it lasts.
  caller.say(0.25)
  caller.say(0.5)
  equal(caller.heard(), [true, true])
  equal(told.filter((t) => t == 'done').length, 1)
  equal(s.json().filter((m) => m.type == 'response.create').length, 1)
})

test('a response asked to say given words plays its answer alone, not the words it says before it', () => {
  let { s, told, stream, event } = talking(() => Promise.resolve(''))
  s.fire('open')
  let part = (id: string, phase: string, byte: string, transcript: string) => {
    event({ type: 'response.output_item.added', item: { id, phase } })
    event({ type: 'response.output_audio.delta', item_id: id, delta: byte })
    event({
      type: 'response.output_audio_transcript.done',
      item_id: id,
      transcript,
    })
  }
  let respond = () => {
    event({ type: 'response.created' })
    part('i1', 'commentary', 'AQ==', 'One moment.')
    part('i2', 'final_answer', 'Ag==', 'Booked.')
    event({ type: 'response.done' })
  }
  // The model said the line twice in one response, as two parts.
  stream.say('Booked.')
  respond()
  equal(told, [[2], { said: 'Booked.' }, 'done'])
  // A turn's answer keeps the word the model says while it works.
  told.length = 0
  event({ type: 'input_audio_buffer.speech_started' })
  event({ type: 'input_audio_buffer.speech_stopped' })
  event({
    type: 'conversation.item.input_audio_transcription.completed',
    transcript: 'Book it.',
  })
  respond()
  equal(told, [
    'stopped',
    { heard: 'Book it.' },
    [1],
    { said: 'One moment.' },
    [2],
    { said: 'Booked.' },
    'done',
  ])
})

test('a model that never begins its first words hears the caller after six seconds', () => {
  let { s, stream } = talking(() => Promise.resolve(''), 1, HELLO)
  let caller = line(s, stream)
  s.fire('open')
  caller.say(5.5)
  caller.say(0.5)
  caller.say(1)
  equal(caller.heard(), [false, true, true])
})

// A talk stream a caller speaks to: `speak` starts their turn, `quiet` is
// seconds of a quiet line at 8 kHz μ-law and `loud` a sound, `heard` their
// words once heard, and `says` the model's audio. `sent` counts what was sent
// of a type.
let calling = (more?: Partial<Parameters<typeof talk>[0]>) => {
  let c = talking(() => Promise.resolve(''), undefined, undefined, more)
  c.s.fire('open')
  let { s, stream, event } = c
  return {
    ...c,
    speak: () => event({ type: 'input_audio_buffer.speech_started' }),
    quiet: (seconds = 0.7) =>
      stream.send(new Uint8Array(Math.round(seconds * 8000)).fill(0xff)),
    loud: () => stream.send(new Uint8Array(160).fill(0x10)),
    heard: (transcript: string) =>
      event({
        type: 'conversation.item.input_audio_transcription.completed',
        transcript,
      }),
    says: () => event({ type: 'response.output_audio.delta', delta: 'AwQ=' }),
    done: () => event({ type: 'response.done' }),
    sent: (type: string) => s.json().filter((m) => m.type == type).length,
  }
}

test('a caller turn ends when the model hears it end, or once quiet, and its answer waits for their words', () => {
  let { told, speak, quiet, heard, says, done, sent, event } = calling()
  speak()
  event({ type: 'input_audio_buffer.speech_stopped' })
  says()
  heard('Tuesday.')
  done()
  equal([sent('response.create'), sent('input_audio_buffer.commit')], [1, 0])
  speak()
  quiet(0.5)
  equal(sent('response.create'), 1)
  quiet(0.2)
  // Their words still heard once it ended are its own, not talking over.
  for (let delta of [' What', ' time', ' is', ' it']) {
    event({ type: 'conversation.item.input_audio_transcription.delta', delta })
  }
  says()
  event({ type: 'response.output_audio_transcript.done', transcript: 'Hi.' })
  equal([sent('response.create'), sent('input_audio_buffer.commit')], [2, 1])
  equal(sent('response.cancel'), 0)
  equal(told.length, 5)
  heard('What time is it?')
  equal(told.slice(5), [{ heard: 'What time is it?' }, [3, 4], { said: 'Hi.' }])
  equal(told.slice(0, 5), [
    'stopped',
    { heard: 'Tuesday.' },
    [3, 4],
    'done',
    'stopped',
  ])
})

test('an answer is not said when the caller stops where a sentence goes on, the model listens, or they talk first; left unanswered, it comes once they are long quiet', () => {
  let { s, told, speak, quiet, loud, heard, says, done, sent, event } =
    calling()
  let answers = () => told.filter((t) => Array.isArray(t)).length
  // "My address is": what the model began to say is stopped, and nothing
  // is said until they have been quiet 5 s, asked with their tools alone.
  speak()
  quiet()
  says()
  heard('My address is')
  done()
  quiet(4)
  equal([answers(), sent('response.cancel'), sent('response.create')], [
    0,
    1,
    1,
  ])
  quiet(1)
  let reply = s.json().at(-1)
  equal(reply.response.tools.map((t: { name: string }) => t.name), ['ask'])
  says()
  done()
  equal(answers(), 1)
  // The model asks to listen.
  speak()
  quiet()
  event({
    type: 'response.function_call_arguments.done',
    call_id: 'l1',
    name: 'listen',
    arguments: '{}',
  })
  heard('Book it for Friday.')
  done()
  equal(s.json().at(-1).item, {
    type: 'function_call_output',
    call_id: 'l1',
    output: 'From the system:\nListening.',
  })
  // Talking again before it plays: the answer under way is stopped, and the
  // one after their words is said.
  speak()
  quiet()
  heard('Okay.')
  loud()
  says()
  speak()
  quiet()
  says()
  done()
  says()
  equal([answers(), sent('response.cancel')], [1, 3])
  heard('So I need a plumber.')
  equal(answers(), 2)
})

// A turn a caller takes, which the model answers with a call of `name`, or
// with words; answered `asked` is how the turn was put to it: words, or a
// call of a tool it must choose, and `asks` how many asks were sent.
let listener = (listening?: boolean) => {
  let c = calling({
    listening,
    addressed: (words) => words.startsWith('Ember'),
  })
  let n = 0
  let creates = () => c.s.json().filter((m) => m.type == 'response.create')
  let turn = (words: string, name?: string, args: object = {}) => {
    c.speak()
    c.quiet()
    c.heard(words)
    let ask = creates().at(-1)
    if (name) {
      c.event({
        type: 'response.function_call_arguments.done',
        call_id: `c${++n}`,
        name,
        arguments: JSON.stringify(args),
      })
    } else c.says()
    c.done()
    c.quiet(10)
    return ask.response?.tool_choice == 'required' ? 'call' : 'words'
  }
  let output = () =>
    String(
      c.s.json().filter((m) => m.type == 'conversation.item.create').at(-1)
        ?.item.output,
    )
  return {
    ...c,
    turn,
    output,
    asks: () => creates().length,
    last: () => creates().at(-1),
  }
}

// Asked to stay silent, the model only listens: each turn is put to it as a
// choice of tools, none answered for it after a pause, until it says it
// stops listening.
test('a model asked to stay silent is put each turn as a choice of tools, and speaks only once it answers', () => {
  let { turn, output, asks, says, done, last } = listener()
  equal(turn('Just take a transcript.', 'stay_silent'), 'words')
  equal([output(), asks()], [
    'From the system:\nSilent: you only listen until you are addressed.',
    1,
  ])
  equal(turn('The barn roof needs shingles.', 'listen'), 'call')
  equal(asks(), 2)
  equal(last().response.tools.map((t: { name: string }) => t.name), [
    'listen',
    'answer',
    'talk',
    'ask',
  ])
  // Named, it is asked for words; asked something else, it chooses to
  // answer, and is asked for its words.
  equal(turn('Ember, what did I say?'), 'words')
  equal(turn('What is on the list?', 'answer'), 'call')
  equal([output(), last()], ['From the system:\nSay it now.', {
    type: 'response.create',
  }])
  says()
  done()
  equal(turn('And the fence is down.', 'listen'), 'call')
  equal(turn('Okay, stop listening.', 'talk'), 'call')
  done()
  // Talking again, a turn it lets pass is answered after a long quiet.
  equal(turn('So what now', 'listen'), 'words')
  equal(last().response.tools.map((t: { name: string }) => t.name), ['ask'])
})

// In a room it always only listens, and is offered no way to stop.
test('a model that always listens is put every turn as a choice of tools once its words are heard, and answers one that names it', () => {
  let { turn, last, s, speak, quiet, heard, asks } = listener(true)
  equal(s.json()[0].session.tools.map((t: { name: string }) => t.name), [
    'listen',
    'ask',
  ])
  equal(turn('So anyway.', 'listen'), 'call')
  equal(last().response.tools.map((t: { name: string }) => t.name), [
    'listen',
    'answer',
    'ask',
  ])
  equal(last().response.instructions.includes('Be brief.'), true)
  equal(last().response.instructions.includes('You only listen now.'), true)
  equal(turn('Ember, what time is it?'), 'words')
  equal(turn('Thanks.', 'listen'), 'call')
  // Its name alone, let go on, carries to the turn after it.
  equal(turn('Ember.', 'listen'), 'words')
  equal(turn('What time is it?'), 'words')
  equal(turn('Thanks.', 'listen'), 'call')
  // Its turn over, nothing is asked until its words are heard.
  speak()
  quiet()
  equal(asks(), 6)
  // Named in words that go on, it is asked nothing yet, and answers the
  // turn that goes on.
  heard('Ember,')
  equal(asks(), 6)
  equal(turn('what time is it?'), 'words')
  equal(turn('Thanks.', 'listen'), 'call')
})

// While it listens, what the model writes beside its choice of tools is never
// said, and work on a turn not said to it is done without a word after.
test('a listening model says nothing it writes while choosing, and works quietly on a turn not said to it', async () => {
  let { told, speak, quiet, heard, says, done, event, asks, last, output } =
    listener(true)
  let call = (name: string, id: string) =>
    event({
      type: 'response.function_call_arguments.done',
      call_id: id,
      name,
      arguments: '{"request":"Note it."}',
    })
  let turn = (words: string, name: string) => {
    speak()
    quiet()
    heard(words)
    event({ type: 'response.created' })
    says()
    call(name, words)
    done()
  }
  let tools = () => last().response?.tool_choice ?? 'words'
  turn('The fence is down.', 'ask')
  await until(() => output().includes('the ask tool'))
  equal([told.filter((t) => Array.isArray(t)).length, asks()], [0, 1])
  // Said to it, the work's output is followed by words.
  turn('Ember, note the fence.', 'ask')
  await until(() => asks() == 3)
  equal(tools(), 'words')
})

test('a call the provider’s own line carries is accepted with the session, then joined without audio', async () => {
  let o = answering(() => new Response(null))
  await accept({
    ...o,
    provider: OPENAI,
    call: 'rtc_1',
    voice: 'marin',
    instructions: 'Be brief.',
  })
  let body = JSON.parse(String(o.asked[0].init.body))
  equal(o.asked[0].url, 'https://api.openai.com/v1/realtime/calls/rtc_1/accept')
  equal([body.model, body.audio.output, 'format' in body.audio.input], [
    'gpt-realtime-2.1-mini',
    { voice: 'marin' },
    false,
  ])
  let s = socket()
  let told: unknown[] = []
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    call: 'rtc_1',
    instructions: 'Be brief.',
    open: s.open,
    told: {
      audio: () => told.push('audio'),
      over: () => told.push('over'),
      plays: () => told.push('plays'),
      ended: () => told.push('ended'),
      lost: (why) => told.push('lost: ' + why.message),
      call: () => Promise.resolve(''),
    },
  })
  let event = (e: object) => s.fire('message', JSON.stringify(e))
  equal(s.opened[0].url, 'wss://api.openai.com/v1/realtime?call_id=rtc_1')
  stream.send(new Uint8Array([1, 2]))
  s.fire('open')
  equal(s.sent, [])
  // Talked over, the line is told to stop playing even with no response
  // under way: what the model said may still be playing.
  event({ type: 'output_audio_buffer.started' })
  event({ type: 'input_audio_buffer.speech_started' })
  for (let delta of [' Hold', ' on']) {
    event({ type: 'conversation.item.input_audio_transcription.delta', delta })
  }
  equal(s.json(), [{ type: 'output_audio_buffer.clear' }])
  s.fire('close', undefined, 1000)
  equal(told, ['plays', 'over', 'ended'])
  equal(stream.close().seconds, 0)
})

test('hanging up says whether the provider still held the call, and any other refusal rejects', async () => {
  let answering = (status: number) =>
    hangup({
      provider: OPENAI,
      key: 'k1',
      call: 'rtc_1',
      fetch: () => Promise.resolve(new Response('no', { status })),
    })
  equal([await answering(200), await answering(404)], [true, false])
  await assertRejects(() => answering(500), SpeechError, 'answered 500')
})

test('a joined call’s stream that drops is lost, not ended', async () => {
  let s = socket()
  let told: unknown[] = []
  talk({
    provider: OPENAI,
    key: 'k1',
    call: 'rtc_1',
    instructions: '',
    open: s.open,
    told: {
      audio: () => {},
      ended: () => told.push('ended'),
      lost: (why) => told.push(why.message),
      call: () => Promise.resolve(''),
    },
  })
  s.fire('close', undefined, 1006)
  await tick()
  equal(told, ['the stream closed: 1006'])
})

test('OpenAI’s webhook says which call rang, with its headers', () => {
  let rang = OPENAI.talk![0].calls!.rang
  equal(
    rang({
      type: 'realtime.call.incoming',
      data: {
        call_id: 'rtc_1',
        sip_headers: [
          { name: 'X-Yak-Call', value: 'sealed' },
          { name: 'P-Asserted-Identity', value: '<sip:1@x>' },
          { name: 'p-asserted-identity', value: '<sip:2@x>' },
        ],
      },
    }),
    {
      id: 'rtc_1',
      headers: {
        'x-yak-call': 'sealed',
        'p-asserted-identity': '<sip:1@x>, <sip:2@x>',
      },
    },
  )
  equal(
    rang({ type: 'realtime.call.ended', data: { call_id: 'x' } }),
    undefined,
  )
})

test('GPT-Live is started, takes its own turns, keeps each side’s words as lines, and hands work over', async () => {
  let s = socket()
  let time = clock()
  let told: unknown[] = []
  let partials: string[] = []
  let saying: string[] = []
  let done = 0
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1',
    format: { encoding: 'mulaw', rate: 8000 },
    instructions: 'Be brief.',
    open: s.open,
    time,
    told: {
      stopped: (ago) => told.push(`stopped ${ago}`),
      hearing: (text) => partials.push(text),
      saying: (text) => saying.push(text),
      heard: (text) => told.push({ heard: text }),
      said: (text) => told.push({ said: text }),
      done: () => void done++,
      audio: (bytes) => told.push(bytes.length),
      call: () => Promise.resolve(''),
      delegate: (
        request,
      ) => (told.push({ delegate: request }),
        Promise.resolve({ text: 'Moved to Friday.', from: 'the Operator' })),
    },
  })
  let event = (e: object) => s.fire('message', JSON.stringify(e))
  let types = () => s.json().map((m) => m.type)
  equal(s.opened[0].url, 'wss://api.openai.com/v1/live/sessions')
  s.fire('open')
  // Nothing goes before the session started.
  stream.say('[clear throat]Hello.')
  stream.send(new Uint8Array(160).fill(0x10))
  equal(types(), ['session.start'])
  equal(s.json()[0].session.audio, {
    format: { type: 'audio/pcmu', rate: 8000 },
    output: { voice: 'cedar' },
  })
  event({ type: 'session.started' })
  equal(types(), [
    'session.start',
    'session.commentary.append',
    'session.input_audio.append',
  ])
  equal(s.json()[1].content, 'From the system:\n[clear throat]Hello.')
  // 0.4 s quiet after the caller spoke: the answer's first sound times
  // from their last, and quiet audio plays as it comes.
  stream.send(new Uint8Array(3200).fill(0xff))
  event({ type: 'session.input_transcript.delta', delta: ' Move it' })
  event({ type: 'session.input_transcript.delta', delta: ' to Friday.' })
  equal(partials, [' Move it', ' Move it to Friday.'])
  equal(told, [])
  event({ type: 'session.output_audio.delta', delta: '//8=' })
  event({ type: 'session.output_audio.delta', delta: 'EBA=' })
  for (
    let delta of [
      ' One mo',
      'ment. [clear',
      ' throat]Let me check.',
      'Stay here.',
    ]
  ) {
    event({ type: 'session.output_transcript.delta', delta })
  }
  equal(saying.at(-1), ' One moment. [clear throat]Let me check.Stay here.')
  // Handing work over settles what the caller said, never the model's line
  // still being said.
  event({ type: 'session.delegation.created', delegation: { id: 'd1' } })
  await until(() => s.sent.length == 4)
  equal(told, [2, 'stopped 0.4', 2, { heard: 'Move it to Friday.' }, {
    delegate: 'Move it to Friday.',
  }])
  await time.advance(600)
  equal(told.at(-1), { said: 'One moment. Let me check. Stay here.' })
  equal(s.json().at(-1), {
    type: 'session.commentary.append',
    delegation_id: 'd1',
    content: 'From the Operator:\nMoved to Friday.',
  })
  equal(done, 1)
  event({ type: 'session.output_transcript.delta', delta: '[clear throat]' })
  let lines = told.length
  // Priced by the minute of the stream, $0.05.
  equal(stream.close(), { seconds: 0.42, dollars: 0.035 / 100 })
  equal(told.length, lines)
  equal(done, 2)
})

test('GPT-Live refused before its session started opens again on the next model, and a refusal after it does not', () => {
  let s = socket()
  let told: string[] = []
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1.1',
    format: MULAW,
    instructions: 'Be brief.',
    open: s.open,
    told: {
      audio: () => {},
      refused: (why) => void told.push(`refused: ${why}`),
      lost: (why) => void told.push(`lost: ${why.message}`),
      call: () => Promise.resolve(''),
    },
  })
  let error = (message: string) =>
    s.fire('message', JSON.stringify({ type: 'error', error: { message } }))
  let models = () =>
    s.json().filter((m) => m.type == 'session.start').map((m) =>
      m.session.model
    )
  s.fire('open')
  stream.send(new Uint8Array(160).fill(0x10))
  error('No access to model `gpt-live-1.1`')
  s.fire('open')
  equal(models(), ['gpt-live-1.1', 'gpt-live-1'])
  s.fire('message', JSON.stringify({ type: 'session.started' }))
  equal(s.json().at(-1).type, 'session.input_audio.append')
  error('Too long.')
  equal(models(), ['gpt-live-1.1', 'gpt-live-1'])
  s.fire('close', undefined, 1006)
  equal(told, [
    'refused: No access to model `gpt-live-1.1`',
    'refused: Too long.',
    'lost: the stream closed: 1006',
  ])
})

test('GPT-Live keeps each side’s line whole, however their words interleave', async () => {
  let time = clock()
  let s = socket()
  let lines: string[] = []
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1',
    format: MULAW,
    instructions: 'Be brief.',
    open: s.open,
    time,
    told: {
      audio: () => {},
      heard: (text) => void lines.push(`heard ${text}`),
      said: (text) => void lines.push(`said ${text}`),
      call: () => Promise.resolve(''),
    },
  })
  s.fire('open')
  let event = (type: string, delta?: string) =>
    s.fire('message', JSON.stringify({ type, delta }))
  event('session.started')
  event('session.output_transcript.delta', 'Sure. Keeping it high')
  event('session.input_transcript.delta', 'Mm.')
  event('session.output_transcript.delta', '-level.')
  stream.send(new Uint8Array(6400).fill(0xff))
  await time.advance(600)
  equal(lines, ['said Sure. Keeping it high-level.', 'heard Mm.'])
})

test('GPT-Live keeps every piece of each side’s line with where it fell, and asks for the eagerness set', async () => {
  let time = clock()
  let s = socket()
  let lines: unknown[] = []
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1.2',
    format: MULAW,
    instructions: 'Be brief.',
    eagerness: 'low',
    open: s.open,
    time,
    told: {
      audio: () => {},
      heard: (text, _, parts) => void lines.push(['heard', text, parts]),
      said: (text, parts) => void lines.push(['said', text, parts]),
      call: () => Promise.resolve(''),
    },
  })
  s.fire('open')
  equal(s.json()[0].session.speech_eagerness, 'low')
  equal(s.json()[0].session.model, 'gpt-live-1.2')
  let event = (type: string, delta: string, start_ms: number, end_ms: number) =>
    s.fire('message', JSON.stringify({ type, delta, start_ms, end_ms }))
  s.fire('message', JSON.stringify({ type: 'session.started' }))
  event('session.input_transcript.delta', 'I’d like', 1000, 1400)
  event('session.output_transcript.delta', 'Sure.', 1300, 1500)
  event('session.input_transcript.delta', ' to change my booking', 1400, 2600)
  stream.send(new Uint8Array(6400).fill(0xff))
  await time.advance(600)
  equal(lines, [
    ['said', 'Sure.', [{ text: 'Sure.', start: 1300, end: 1500 }]],
    ['heard', 'I’d like to change my booking', [
      { text: 'I’d like', start: 1000, end: 1400 },
      { text: ' to change my booking', start: 1400, end: 2600 },
    ]],
  ])
  stream.close()
})

test('GPT-Live keeps its final reply while the caller stays quiet', async () => {
  let time = clock()
  let s = socket()
  let said: string[] = []
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1',
    format: MULAW,
    instructions: 'Be brief.',
    open: s.open,
    time,
    told: {
      audio: () => {},
      said: (text) => void said.push(text),
      call: () => Promise.resolve(''),
    },
  })
  s.fire('open')
  let event = (type: string, delta?: string) =>
    s.fire('message', JSON.stringify({ type, delta }))
  event('session.started')
  event('session.output_transcript.delta', '[clear')
  await time.advance(400)
  event('session.output_transcript.delta', ' throat]It’s ready.')
  event('session.output_audio.delta', 'EBA=')
  await time.advance(600)
  equal(said, ['It’s ready.'])
  stream.close()
  equal(said, ['It’s ready.'])
})

test('GPT-Live settles a caller’s transcript in silence without an answer', async () => {
  let s = socket()
  let time = clock()
  let partials: string[] = []
  let finals: string[] = []
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1',
    format: MULAW,
    instructions: 'Listen.',
    open: s.open,
    time,
    told: {
      hearing: (text) => partials.push(text),
      heard: (text) => finals.push(text),
      call: () => Promise.resolve(''),
      audio: () => {},
    },
  })
  let event = (event: object) => s.fire('message', JSON.stringify(event))
  let delta = (text: string) =>
    event({ type: 'session.input_transcript.delta', delta: text })
  s.fire('open')
  event({ type: 'session.started' })
  stream.send(new Uint8Array(8000).fill(0x10))
  delta('Make a note')
  stream.send(new Uint8Array(6400).fill(0xff))
  await time.advance(300)
  stream.send(new Uint8Array(8000).fill(0x10))
  delta(' for Friday.')
  await time.advance(600)
  equal(partials, ['Make a note', 'Make a note for Friday.'])
  equal(finals, [])
  stream.send(new Uint8Array(6400).fill(0xff))
  await time.advance(600)
  equal(finals, ['Make a note for Friday.'])
  stream.close()
  equal(finals, ['Make a note for Friday.'])
})

test('GPT-Live opens on its first words, asked for as it starts and once it has, and hears a quiet line until it has said them and paused', () => {
  let s = socket()
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1',
    format: MULAW,
    instructions: 'Be brief.',
    opens: HELLO,
    open: s.open,
    told: { audio: () => {}, call: () => Promise.resolve('') },
  })
  let caller = line(s, stream)
  let event = (e: object) => s.fire('message', JSON.stringify(e))
  let says = (byte: number, seconds: number) =>
    event({
      type: 'session.output_audio.delta',
      delta: btoa(String.fromCharCode(byte).repeat(seconds * MULAW.rate)),
    })
  s.fire('open')
  equal(s.json()[0].session.input, [{
    type: 'message',
    role: 'developer',
    content: [{ type: 'input_text', text: HELLO }],
  }])
  event({ type: 'session.started' })
  equal(s.json().slice(1), [{
    type: 'session.commentary.append',
    delegation_id: null,
    content: HELLO,
  }])
  // The caller's hello before it speaks, over its greeting, and in the
  // 0.4 s it pauses between two sentences of it, is a quiet line.
  caller.say(0.5)
  says(0x10, 1)
  caller.say(0.5)
  says(0xff, 0.4)
  caller.say(0.5)
  says(0x10, 1)
  equal(caller.heard(), [false, false, false])
  // Quiet 0.6 s, it has said them: the caller is heard.
  says(0xff, 0.6)
  caller.say(0.5)
  equal(caller.heard(), [true])
  stream.close()
})

test('GPT-Live hands its work to a larger model on OpenAI’s side, whose tool calls are answered here and whose tokens are priced', async () => {
  let s = socket()
  let told: unknown[] = []
  let tools = [{ name: 'apps', description: 'Their apps.', parameters: {} }]
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1',
    format: { encoding: 'mulaw', rate: 8000 },
    instructions: 'Be brief.',
    backend: { model: 'gpt-6-luna', instructions: 'Do the work.', tools },
    open: s.open,
    told: {
      audio: () => {},
      call: (
        name,
        args,
      ) => (told.push({ call: name, args }),
        Promise.resolve('Shopping and Recipes.')),
      delegate: () => (told.push('delegate'), Promise.resolve('')),
    },
  })
  let event = (e: object) => s.fire('message', JSON.stringify(e))
  s.fire('open')
  equal(s.json()[0].session.delegation, {
    type: 'responses',
    responses: {
      model: 'gpt-6-luna',
      instructions: 'From the system:\nDo the work.',
      tools: [
        { type: 'function', ...tools[0], strict: false },
        { type: 'web_search' },
      ],
      tool_choice: 'auto',
      parallel_tool_calls: false,
      reasoning: { effort: 'low' },
    },
  })
  event({ type: 'session.started' })
  // The work is the backend's: nothing here is asked to do it.
  event({
    type: 'session.delegation.created',
    delegation: { id: 'd1', target: 'responses' },
  })
  event({
    type: 'response.event',
    delegation_id: 'd1',
    event: {
      type: 'response.output_item.done',
      item: {
        type: 'function_call',
        call_id: 'c1',
        name: 'apps',
        arguments: '{}',
      },
    },
  })
  await until(() => s.sent.length == 3)
  equal(told, [{ call: 'apps', args: '{}' }])
  equal(s.json().slice(1), [{
    type: 'response.item.create',
    item: {
      type: 'function_call_output',
      call_id: 'c1',
      output: 'From the apps tool:\nShopping and Recipes.',
    },
  }, { type: 'response.create' }])
  // 1,000 tokens written to the cache, 4,000 read from it, 1,000 new and 100
  // out, at gpt-6-luna's rates.
  event({
    type: 'response.event',
    delegation_id: 'd1',
    event: {
      type: 'response.completed',
      response: {
        usage: {
          input_tokens: 6000,
          output_tokens: 100,
          input_tokens_details: {
            cached_tokens: 4000,
            cache_write_tokens: 1000,
          },
        },
      },
    },
  })
  equal(stream.close().dollars.toFixed(6), '0.000315')
})

test('GPT-Live upgrades a saved Sol backend and uses the new cache rate', () => {
  let s = socket()
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1',
    format: MULAW,
    instructions: 'Be brief.',
    backend: { model: 'gpt-6-sol', instructions: 'Do the work.', tools: [] },
    open: s.open,
    told: { audio: () => {}, call: () => Promise.resolve('') },
  })
  s.fire('open')
  equal(s.json()[0].session.delegation.responses.model, 'gpt-6.2-sol')
  s.fire(
    'message',
    JSON.stringify({
      type: 'response.event',
      event: {
        type: 'response.completed',
        response: {
          usage: {
            input_tokens: 4000,
            input_tokens_details: { cached_tokens: 4000 },
          },
        },
      },
    }),
  )
  equal(stream.close().dollars.toFixed(6), '0.000400')
})

test('an acknowledgement timeout on a browser-owned line says whether the request was still waiting for quiet', async () => {
  for (let quiet of [false, true]) {
    let time = clock()
    let s = socket(), errors: unknown[] = []
    let c = talkingCall(false, {
      time,
      talk: (told) =>
        talk({
          provider: OPENAI,
          key: 'k1',
          model: 'gpt-live-1.2',
          session: 'live_1',
          format: pageLine.format,
          instructions: 'Be brief.',
          open: s.open,
          time,
          told,
        }),
      report: (e) => void errors.push(e),
    }, pageLine)
    s.fire('open')
    let event = (e: object) => s.fire('message', JSON.stringify(e))
    let input = (byte: number) =>
      event({
        type: 'session.input_audio.append',
        audio: base64(new Uint8Array(48_000).fill(byte)),
      })
    event({ type: 'session.started' })
    input(16)
    event({ type: 'session.input_transcript.delta', delta: 'Do the work.' })
    event({ type: 'session.delegation.created', delegation: { id: 'd1' } })
    if (quiet) {
      input(0)
      event({ type: 'session.output_transcript.delta', delta: 'One moment.' })
    }
    await time.advance(2999)
    equal(c.asked, [])
    equal(s.json().some((m) => m.type == 'session.commentary.append'), quiet)
    await time.advance(1)
    await until(() => c.asked.length == 1)
    equal(c.asked, ['Do the work.'])
    equal(errors.length, 1)
    equal(
      (errors[0] as Error).message,
      'The call did not play its acknowledgement',
    )
    equal({ ...(errors[0] as Error) }, {
      attached: true,
      waitingForQuiet: !quiet,
      outputTranscript: quiet,
      outputAudio: false,
    })
    c.call.answered('Done.')
    c.frame({ stop: true })
    await c.call.ended
    // The call's own record says the same of the line it asked for.
    let [line] = c.done[0].turns[0].filler ?? []
    equal([line.waitingForQuiet, line.outputAudio], [!quiet, false])
  }
})

test('what GPT-Live is asked to say while work it handed over is under way is about that work', async () => {
  let s = socket()
  let answer!: (text: string) => void
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1.2',
    format: MULAW,
    instructions: 'Be brief.',
    open: s.open,
    told: {
      audio: () => {},
      call: () => Promise.resolve(''),
      delegate: () => new Promise<string>((resolve) => answer = resolve),
    },
  })
  let event = (e: object) => s.fire('message', JSON.stringify(e))
  let about = () =>
    s.json().filter((m) => m.type == 'session.commentary.append')
      .map((m) => m.delegation_id)
  s.fire('open')
  event({ type: 'session.started' })
  event({ type: 'session.input_transcript.delta', delta: 'Look it up.' })
  event({ type: 'session.delegation.created', delegation: { id: 'd1' } })
  stream.say('Still on it.')
  equal(about(), ['d1'])
  answer('Found it.')
  await until(() => about().length == 2)
  stream.say('A build finished.')
  equal(about(), ['d1', 'd1', null])
  stream.close()
})

test('GPT-Live is asked to say what comes while the caller talks once they are quiet', () => {
  let s = socket()
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1',
    format: MULAW,
    instructions: 'Be brief.',
    open: s.open,
    told: { audio: () => {}, call: () => Promise.resolve('') },
  })
  let caller = line(s, stream)
  let says = () =>
    s.json().filter((m) => m.type == 'session.commentary.append')
      .map((m) => m.content)
  s.fire('open')
  s.fire('message', JSON.stringify({ type: 'session.started' }))
  stream.say('Before.', 'the Operator')
  caller.say(1)
  stream.say('Shipped three.', 'the Operator')
  caller.hush(0.5)
  caller.say(0.5)
  equal(says(), ['From the Operator:\nBefore.'])
  caller.hush(0.7)
  equal(says(), [
    'From the Operator:\nBefore.',
    'From the Operator:\nShipped three.',
  ])
  stream.close()
})

test('Gemini Live Duplex 1 greets from its setup, is told words with the work it is answered, and costs its minutes and thinking', async () => {
  let s = socket()
  let asked: string[] = [], heard: string[] = [], header: unknown
  let stream = talk({
    provider: GEMINI,
    key: 'k1',
    model: 'gemini-live-duplex-1',
    format: MULAW,
    instructions: 'Be brief.',
    opens: 'Hello there.',
    open: (url, key) => {
      header = [key.header, key.authorization]
      return s.open(url, key)
    },
    told: {
      audio: () => {},
      call: () => Promise.resolve(''),
      heard: (text) => void heard.push(text),
      delegate: (text) => {
        asked.push(text)
        return Promise.resolve('Two.')
      },
    },
  })
  let tell = (event_type: string, more = {}) =>
    s.fire('message', JSON.stringify({ event_type, ...more }))
  s.fire('open')
  equal(header, ['x-goog-api-key', 'k1'])
  equal(s.opened[0].url.endsWith('/v1beta/interactions/live'), true)
  let [setup] = s.json()
  equal([setup.event_type, setup.store], ['interaction.create', false])
  equal(setup.system_instruction.includes('Hello there.'), true)
  tell('interaction.created')
  equal(stream.wordless, true)
  stream.say('Shipped three.', 'the Operator')
  equal(s.json().length, 1)
  tell('output.transcript.start', { transcript_id: 'u', source: 'user' })
  tell('output.transcript.delta', { transcript_id: 'u', text: 'How many?' })
  tell('function_call', { call_id: 'c1', name: 'delegate' })
  await until(() => s.json().length == 2)
  equal([asked, heard], [['How many?'], ['How many?']])
  equal(s.json()[1], {
    event_type: 'function_result',
    call_id: 'c1',
    name: 'delegate',
    is_error: false,
    result: {
      output: 'From the Operator:\nShipped three.\n\nFrom the delegate:\nTwo.',
    },
  })
  tell('interaction.status_update', {
    usage: { total_audio_seconds: 60, total_output_tokens: 1000 },
  })
  equal(stream.close().dollars.toFixed(4), '0.0975')
})

test('Gemini Live 1 prices what it hears again from cache at a twentieth', () => {
  let read = GEMINI.talk![0].reader()
  let tokens = (tokenCount: number) => [{ modality: 'AUDIO', tokenCount }]
  let [{ spent }] = read(
    JSON.stringify({
      usageMetadata: {
        promptTokensDetails: tokens(1e6),
        cacheTokensDetails: tokens(1e6),
        responseTokensDetails: tokens(1e6),
      },
    }),
    'gemini-live-1',
  )
  equal(spent?.toFixed(2), '12.15')
})

test('GPT-Live hands work only to a larger model it has', () => {
  let s = socket()
  let opened = () =>
    talk({
      provider: OPENAI,
      key: 'k1',
      model: 'gpt-live-1',
      format: { encoding: 'mulaw', rate: 8000 },
      instructions: 'Be brief.',
      backend: { model: 'gpt-2', instructions: '', tools: [] },
      open: s.open,
      told: { audio: () => {}, call: () => Promise.resolve('') },
    })
  assertThrows(opened, Error, 'hands no work to gpt-2')
})

test('ElevenLabs speaks the voice in its own key header, at the format and speed asked', async () => {
  let o = answering(() => new Response(new Uint8Array([1])), ELEVENLABS)
  let said = await speak({
    ...o,
    text: 'x'.repeat(1000),
    voice: 'v 1',
    speed: 2,
  })
  let url = new URL(o.asked[0].url)
  let headers = o.asked[0].init.headers as Record<string, string>
  equal(
    [url.host, url.pathname, url.searchParams.get('output_format')],
    ['api.elevenlabs.io', '/v1/text-to-speech/v%201', 'mp3_44100_128'],
  )
  equal([headers['xi-api-key'], headers.authorization], ['k1', undefined])
  equal(JSON.parse(String(o.asked[0].init.body)), {
    text: 'x'.repeat(1000),
    model_id: 'eleven_v4',
    voice_settings: { speed: 1.2 },
  })
  equal([said.type, said.dollars], ['audio/mpeg', 0.08])
  let formats = await Promise.all(
    [{ encoding: 'mulaw', rate: 8000 }, { encoding: 'linear16', rate: 16000 }]
      .map(async (format) => {
        let o = answering(() => new Response(new Uint8Array(1)), ELEVENLABS)
        await speak({ ...o, text: 'Hi', format: format as never })
        return new URL(o.asked[0].url).searchParams.get('output_format')
      }),
  )
  equal(formats, ['ulaw_8000', 'pcm_16000'])
})

test("ElevenLabs hears a recording as its speakers' turns, leaving out sounds", async () => {
  let w = (
    text: string,
    speaker: string,
    start: number,
    end: number,
    type = 'word',
  ) => ({ text, type, start, end, speaker_id: speaker })
  let o = answering(() =>
    Response.json({
      text: 'Hi there. Hello.',
      audio_duration_secs: 90,
      words: [
        w('Hi', 'speaker_0', 0, 0.3),
        w(' ', 'speaker_0', 0.3, 0.3, 'spacing'),
        w('there.', 'speaker_0', 0.3, 0.8),
        w('(laughs)', 'speaker_1', 0.8, 1, 'audio_event'),
        w(' ', 'speaker_1', 1, 1, 'spacing'),
        w('Hello.', 'speaker_1', 1, 1.5),
      ],
    }), ELEVENLABS)
  let got = await hear({ ...o, audio: new Uint8Array([1]), type: 'audio/mpeg' })
  let form = o.asked[0].init.body as FormData
  equal([form.get('model_id'), form.get('diarize')], ['scribe_v3', 'true'])
  equal(got.turns, [
    { speaker: 0, text: 'Hi there.', from: 0, to: 0.8 },
    { speaker: 1, text: 'Hello.', from: 1, to: 1.5 },
  ])
  equal(got.dollars, 0.005)
})

test('ElevenLabs receives the unchanged bytes of a streamed recording as an audio file', async () => {
  let audio = new ReadableStream<Uint8Array>({
    start: (stream) => {
      stream.enqueue(new Uint8Array([0, 255]))
      stream.enqueue(new Uint8Array([13, 10]))
      stream.close()
    },
  })
  let { path, init } = ELEVENLABS.hear!.request(
    audio,
    'audio/mpeg',
    'scribe_v3',
  )
  equal(path, '/v1/speech-to-text')
  let form = await new Response(init.body, { headers: init.headers }).formData()
  let file = form.get('file') as File
  equal(file.type, 'audio/mpeg')
  equal([...new Uint8Array(await file.arrayBuffer())], [0, 255, 13, 10])
  equal(form.get('diarize'), 'true')
})

test('a provider that makes no voices refuses to design one', async () => {
  await assertRejects(
    () =>
      import('./mod.ts').then((m) =>
        m.design({ provider: DEEPGRAM, key: 'k', description: 'x' })
      ),
    SpeechError,
    'Deepgram makes no voices',
  )
})

test('a browser connecting to GPT-Live itself makes its session from its offer, on the next model where refused', async () => {
  let o = answering((url) =>
    new Response(
      JSON.stringify(
        url.endsWith('/v1/live/sessions') && seen++ == 0
          ? { error: { message: 'No access to model `gpt-live-1.2`' } }
          : { session: { id: 'live_1' }, transport: { sdp: 'answer' } },
      ),
      { status: seen == 1 ? 403 : 201 },
    ), OPENAI)
  let seen = 0
  let made = await connect({
    ...o,
    model: 'gpt-live-1.2',
    instructions: 'Be brief.',
    voice: 'marin',
    sdp: 'offer',
  })
  equal(made, { session: 'live_1', sdp: 'answer', model: 'gpt-live-1.1' })
  let bodies = o.asked.map((a) => JSON.parse(String(a.init.body)))
  equal(bodies.map((b) => b.session.model), ['gpt-live-1.2', 'gpt-live-1.1'])
  equal(bodies[1].transport, { type: 'webrtc', sdp: 'offer' })
  equal(bodies[1].session.audio, { output: { voice: 'marin' } })
})

test('a stream beside a browser’s own GPT-Live session attaches, hears its reflected audio, and bills the video shared', async () => {
  let time = clock()
  let s = socket()
  let played = 0, heard: string[] = [], audio = 0
  let PCM = { encoding: 'linear16', rate: 24000 } as const
  let stream = talk({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-live-1.2',
    format: PCM,
    instructions: 'Be brief.',
    session: 'live_1',
    open: s.open,
    time,
    told: {
      audio: () => void audio++,
      plays: () => void played++,
      heard: (text) => void heard.push(text),
      call: () => Promise.resolve(''),
    },
  })
  equal(s.opened[0].url, 'wss://api.openai.com/v1/live/sessions/live_1/attach')
  s.fire('open')
  equal(s.json().some((m) => m.type == 'session.start'), false)
  // The browser carries the caller's audio: nothing is sent from here.
  stream.send(new Uint8Array(4800))
  equal(s.sent.length, 0)
  let event = (e: object) => s.fire('message', JSON.stringify(e))
  // A minute of the caller, reflected.
  let second = base64(new Uint8Array(48_000).fill(0x10))
  for (let i = 0; i < 60; i++) {
    event({ type: 'session.input_audio.append', audio: second })
  }
  event({ type: 'session.input_transcript.delta', delta: 'What is this?' })
  event({
    type: 'session.output_audio.delta',
    delta: base64(new Uint8Array(4800).fill(0x7f)),
  })
  equal([audio, played], [0, 1])
  stream.see!('camera')
  await time.advance(30_000)
  stream.see!()
  equal(s.json().filter((m) => m.type == 'session.thinking.append').length, 2)
  // A minute of audio, half a minute of it with video.
  let spent = stream.close()
  equal(Math.round(spent.dollars * 1e4), 600)
  equal(s.json().at(-1), { type: 'session.close' })
  equal(heard, ['What is this?'])
})

test('a setup check sends what a call sends and answers what came back', async () => {
  let s = socket()
  let time = clock()
  let checked = checkSetup({
    provider: OPENAI,
    key: 'k1',
    model: 'gpt-realtime-2.1-mini',
    words: ['yaks.app'],
    open: s.open,
    time,
  })
  s.fire('open')
  let { session } = s.json()[0]
  equal(session.audio.input.transcription.keywords, ['yaks.app'])
  s.fire(
    'message',
    JSON.stringify({ type: 'error', error: { message: 'Unknown parameter' } }),
  )
  await time.advance(500)
  let got = await checked
  equal([got.opened, got.error, got.said.length], [
    true,
    'Unknown parameter',
    1,
  ])
})

test('a setup check says why a stream was closed, and names the models it knows', async () => {
  let s = socket()
  let checked = checkSetup({
    provider: DEEPGRAM,
    key: 'k',
    model: 'nova-3',
    open: s.open,
    time: clock(),
  })
  s.fire('close', undefined, 1008)
  let got = await checked
  equal([got.opened, got.error], [false, 'the stream closed: 1008'])
  assertThrows(
    () => checkSetup({ provider: DEEPGRAM, key: 'k', model: 'nope' }),
    SpeechError,
    'flux-general-en',
  )
})
