import { receive } from '@yaks/operator/operator-receive'
import { askOperator } from './operator-testing.ts'
import {
  browserLine,
  pageWords,
  type VoiceState,
} from '@yaks/operator/operator-voice'
// Calling the Operator (operator-calls.ts): whom a ring on the platform's
// number answers, the stream door's refusals, the `voice` channel, and one
// call's conversation with its line, speech and Operator stood in for.
import { cleanup, clock, equal, test, until } from '@yaks/testing'
import { CallError } from '@yaks/tools'
import { line } from '@yaks/telnyx'
import { line as roomLine } from '@yaks/discord'
import { consentEid, type Line } from '@yaks/phone'
import {
  Lost,
  OPENAI,
  type Socket,
  talk,
  type Talked,
  type Told,
  type Words,
} from '@yaks/speech'
import type { Request } from '@yaks/model'
import { conversation } from '@yaks/anthropic'
import type { Bundle } from '@yaks/graph'
import { platform } from './directory-rows-probe.ts'
import { stamp } from './directory.ts'
import { endpoints } from './endpoints.ts'
import { textDoor } from './operator-texts.ts'
import { within } from '@yaks/workerd/defects'
import {
  APART,
  type Around,
  type Call,
  calling as callOn,
  callOf,
  converse,
  greeting,
  instructed,
  MINUTES,
  paged,
  saying,
  streamDoor,
  type Talking,
  talking,
  type Ticket,
  transcriptOf,
  voiced,
} from './operator-calls.ts'
import { opened, seal } from '@yaks/platform/seal'
import { directoryOf } from './directory.ts'
import { operatorMemory, operatorModel } from './operator-testing.ts'
import { drain } from '@yaks/operator/operator-drain'
import { line as q } from '@yaks/query'
import { operating } from './operator-lent.ts'
import { requestId } from '@yaks/operator/operator-letters'
import { handleChannels } from './operator-channels.ts'
import { rootOf } from '@yaks/operator/operator-root'
import { answering, conversationOf, workOf } from '@yaks/operator/operator-host'
import {
  ANSWERED,
  ASKED,
  DOTTED,
  HELLO,
  SMALL_TALK,
} from './operator-calls_fixture.ts'
import { parseHTML } from 'linkedom'
import { operators } from './operator-service-probe.ts'
import { personaFor } from '@yaks/operator/operator-model'
import { setupOf } from './speech.ts'
import { sourceWords } from '@yaks/operator/operator-source'

let replyText = (words: Words) => typeof words == 'string' ? words : words.text
let HI = greeting('Ada', 'Jeff')
let NUMBER = '+18663141594', JEFF = '+12695550142', ANA = '+12695550143'

// Telnyx's API, keeping the calls it was told to answer or reject.
let acted: { action: string; call: string; body: Record<string, string> }[] = []
let telnyxApi = endpoints(globalThis).open(async (req) => {
  let [, call, action] = /^\/calls\/([^/]+)\/actions\/(\w+)$/.exec(
    new URL(req.url).pathname,
  ) ?? []
  acted.push({
    action,
    call: decodeURIComponent(call),
    body: await req.json(),
  })
  return Response.json({ data: { result: 'ok' } })
})
let signer = await crypto.subtle.generateKey('Ed25519', true, [
  'sign',
  'verify',
]) as CryptoKeyPair
let b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)))

let RETIRING = '+18885550111'

let fixture = async () => {
  let p = platform('calls', {
    PHONE_SENDER: { via: 'telnyx', number: NUMBER, retiring: [RETIRING] },
    TELNYX_API: telnyxApi.url,
    TELNYX_API_KEY: 'a-key',
    TELNYX_PUBLIC_KEY: b64(
      await crypto.subtle.exportKey('raw', signer.publicKey),
    ),
    DEEPGRAM_API_KEY: 'a-key',
    BUILDER: operators,
  })
  let jeff = crypto.randomUUID(), ana = crypto.randomUUID()
  let meta = crypto.randomUUID(), own = crypto.randomUUID()
  let mine = crypto.randomUUID()
  await stamp(p.env, {
    entities: [
      {
        entity: { eid: jeff },
        person: {},
        phone: { number: JEFF },
        email: { address: 'jeff@x.test' },
        doc: { title: 'Jeff Peterson' },
      },
      { entity: { eid: ana }, person: {}, phone: { number: ANA } },
      { entity: { eid: meta }, space: { slug: 'yak', store: 'yak' } },
      { entity: { eid: own }, space: { slug: 'ana', store: 'ana' } },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person: jeff, space: meta, role: 'owner' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person: ana, space: own, role: 'owner' },
      },
      { entity: { eid: mine }, space: { slug: 'jeff', store: 'jeff' } },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person: jeff, space: mine, role: 'owner' },
      },
    ],
  })
  let ring = async (
    from: string,
    to = NUMBER,
    id: string = crypto.randomUUID(),
  ) => {
    let body = JSON.stringify({
      data: {
        event_type: 'call.initiated',
        occurred_at: '2026-11-05T20:00:00Z',
        payload: {
          call_control_id: `v3:${id}`,
          from,
          to,
          direction: 'incoming',
        },
      },
    })
    let t = String(Math.floor(Date.now() / 1000))
    let signature = b64(
      await crypto.subtle.sign(
        'Ed25519',
        signer.privateKey,
        new TextEncoder().encode(`${t}|${body}`),
      ),
    )
    acted.length = 0
    equal(
      (await textDoor(
        new Request('https://yaks.app/telnyx/webhook', {
          method: 'POST',
          headers: {
            'telnyx-timestamp': t,
            'telnyx-signature-ed25519': signature,
          },
          body,
        }),
        p.env,
        'telnyx',
      )).status,
      200,
    )
    return acted.map((a) => a.action)
  }
  return { p, ring, jeff, ana, own }
}

test('everyone the platform knows by number is answered, streamed to the stream door', async () => {
  let { p, ring } = await fixture()
  equal(await ring(JEFF, NUMBER, 'c1'), ['answer'])
  let answer = acted[0]
  equal(answer.call, 'v3:c1')
  equal(answer.body.stream_bidirectional_mode, 'rtp')
  equal(answer.body.stream_bidirectional_codec, 'PCMU')
  equal(
    answer.body.stream_url.startsWith('wss://yaks.app/telnyx/stream?call='),
    true,
  )
  // The ticket carries what to call them, for the greeting.
  let sealed = new URL(answer.body.stream_url).searchParams.get('call')!
  equal(
    (await opened<Ticket>('call', sealed, p.env.SESSION_SECRET!))?.first,
    'Jeff',
  )
  equal(await ring(ANA), ['answer'])
  equal(await ring('+12695550199'), ['reject'])
  // The number it is retiring is still answered; any other is not the
  // Operator's to take.
  equal(await ring(JEFF, RETIRING), ['answer'])
  equal(await ring(JEFF, '+18885550100'), [])
})

test('the stream door opens nothing without a ticket sealed here for a call that may still be on', async () => {
  let { p, own, ana } = await fixture()
  let at = (call: string, upgrade = true) =>
    streamDoor(
      new Request(`https://yaks.app/telnyx/stream?call=${call}`, {
        headers: upgrade ? { upgrade: 'websocket' } : {},
      }),
      p.env,
    ).then((r) => r.status)
  let ticket = {
    space: own,
    person: ana,
    call: 'v3:c',
    from: ANA,
    to: NUMBER,
    via: 'telnyx',
    at: Date.now() - (MINUTES + 1) * 60_000 - 1000,
  }
  equal(await at('x', false), 426)
  equal(await at('forged'), 404)
  equal(
    await at(encodeURIComponent(
      await seal('call', ticket, p.env.SESSION_SECRET!),
    )),
    404,
  )
})

test('a stream reopened on a ticket too old for its call is refused and reported', async () => {
  let { p, own, ana } = await fixture()
  let rows: Bundle[][] = []
  let env = {
    ...p.env,
    ERRORS: {
      send: (sample: Bundle[]) => Promise.resolve(void rows.push(sample)),
    },
  }
  let ticket = {
    space: own,
    person: ana,
    call: 'v3:c',
    from: ANA,
    to: NUMBER,
    via: 'telnyx',
    at: Date.now() - 12 * 60_000,
  }
  let sealed = await seal('call', ticket, p.env.SESSION_SECRET!)
  let refused = await within(env, {}, () =>
    streamDoor(
      new Request(
        `https://yaks.app/telnyx/stream?call=${encodeURIComponent(sealed)}`,
        { headers: { upgrade: 'websocket' } },
      ),
      env,
    ), clock())
  equal(refused.status, 404)
  await until(() => rows.length == 1)
  let [failure] = rows[0]
  equal(
    (failure.exception as { value: string }).value,
    "A call's stream was refused: its ticket is 720 s old",
  )
  equal((failure.error as { tags: unknown }).tags, {
    request: 'operator call',
  })
})

test('a call charges what it used as it goes, so the object restarted under it and the stream opened again charge it all once', async () => {
  let charged: { seconds: number; heard: number }[] = []
  let lost: unknown[] = []
  let time = clock()
  // Each opening hears a cent's worth a frame, and charges every 10 ms.
  let opening = () => {
    let cents = 0
    return calling(undefined, {
      time,
      every: 10,
      back: 20,
      charge: (used) => Promise.resolve(void charged.push(used)),
      listen: () => ({
        send: () => void cents++,
        spent: () => ({ seconds: cents, dollars: cents / 100 }),
        close: () => ({ seconds: cents, dollars: cents / 100 }),
      }),
      report: (e) => void lost.push(e),
    })
  }
  let sum = () => charged.reduce((n, u) => n + u.heard, 0)
  let audio = { event: 'media', media: { track: 'inbound', payload: 'AQI=' } }
  let first = opening()
  for (let i = 0; i < 3; i++) first.frame(audio)
  // Charged before anything ended it.
  await time.advance(10)
  await until(() => sum() == 0.03)
  first.frame(audio)
  // The object restarts: the line it carried drops before the call ended,
  // and the provider opens the stream again.
  first.hangup(1006)
  await first.call.ended
  let again = opening()
  for (let i = 0; i < 2; i++) again.frame(audio)
  again.frame({ event: 'stop' })
  await again.call.ended
  equal(sum().toFixed(2), '0.06')
  await time.advance(20)
  equal(lost, [])
})

test('a line that drops is reported lost once its stream has not opened again', async () => {
  for (let code of [1006, 1011]) {
    let lost: unknown[] = []
    let time = clock()
    let c = calling(undefined, {
      time,
      back: 10,
      report: (e) => void lost.push(e),
    })
    c.hangup(code)
    await c.call.ended
    equal(c.done[0].ended, `close ${code}`)
    await time.advance(9)
    equal(lost, [])
    await time.advance(1)
    equal(lost.length, 1)
    equal(
      (lost[0] as Error).message,
      `A call's line closed with ${code} before it ended`,
    )
  }
})

test('a line that sends nothing is lost, and the call lets its sockets go', async () => {
  let lost: unknown[] = [], closed: string[] = []
  let time = clock()
  let c = calling(undefined, {
    time,
    quiet: 10,
    back: 5,
    report: (e) => void lost.push(e),
    listen: () => ({
      send: () => {},
      spent: () => ({ seconds: 0, dollars: 0 }),
      close: () => (closed.push('speech'), { seconds: 0, dollars: 0 }),
    }),
  })
  await time.advance(6)
  c.frame({ event: 'media', media: { track: 'inbound', payload: 'AQI=' } })
  await time.advance(6)
  equal(c.done, [])
  await time.advance(4)
  await c.call.ended
  equal([c.done[0].ended, closed], ['quiet', ['speech']])
  await time.advance(5)
  equal((lost[0] as Error).message, "A call's line went quiet before it ended")
})

test("a browser's line that never sent a frame was left before it was answered: the call ends, and nothing is lost", async () => {
  for (let framed of [false, true]) {
    let lost: unknown[] = []
    let time = clock()
    let c = calling(undefined, {
      time,
      quiet: 10,
      back: 5,
      browser: true,
      report: (e) => void lost.push(e),
    })
    if (framed) {
      c.frame({ event: 'media', media: { track: 'inbound', payload: 'AQI=' } })
    }
    await time.advance(10)
    await c.call.ended
    equal(c.done[0].ended, framed ? 'quiet' : 'left')
    await time.advance(5)
    equal(lost.length, framed ? 1 : 0)
  }
})

test("a browser's line quiet while its page is hidden ends the call, and nothing is lost", async () => {
  for (let shown of [false, true]) {
    let lost: unknown[] = []
    let time = clock()
    let c = talkingCall(false, {
      time,
      quiet: 10,
      back: 5,
      browser: true,
      report: (e) => void lost.push(e),
    }, browserLine)
    c.frame(btoa('ab'.repeat(960)))
    c.frame('hidden')
    if (shown) c.frame('shown')
    await time.advance(10)
    await c.call.ended
    equal(c.done[0].ended, shown ? 'quiet' : 'away')
    await time.advance(5)
    equal(lost.length, shown ? 1 : 0)
  }
})

test('a line opened again for a call ends the one it replaced, which is not lost', async () => {
  let lost: unknown[] = []
  let time = clock()
  let opening = () =>
    calling(undefined, { time, back: 5, report: (e) => void lost.push(e) })
  let first = opening(), again = opening()
  await first.call.ended
  equal(first.done[0].ended, 'again')
  again.frame({ event: 'stop' })
  await again.call.ended
  await time.advance(5)
  equal(lost, [])
})

test('a line closed cleanly ends the call quietly, with or without the provider saying it stopped', async () => {
  for (let code of [1000, 1001, undefined]) {
    let c = calling()
    c.hangup(code)
    await c.call.ended
    equal(c.done[0].ended, `close ${code ?? 1005}`)
  }
  let c = calling()
  c.frame({ event: 'stop' })
  c.hangup(1000)
  await c.call.ended
  equal(c.done.map((d) => d.ended), ['stop'])
})

test('an answer is texted once the call is over, to a caller who agreed to texts', async () => {
  let { p, ana, own } = await fixture()
  let texts = 0
  let texted = () => Promise.resolve({ id: String(++texts) })
  equal(await voiced(p.env, { space: own, person: ana }, 'Done', texted), {})
  equal(texts, 0)
  await stamp(p.env, {
    entities: [{
      entity: { eid: consentEid(ana) },
      sms_consent: { person: ana, consent: 'yes', at: '2026-11-05T00:00:00Z' },
    }],
  })
  equal(await voiced(p.env, { space: own, person: ana }, 'Done', texted), {
    id: '1',
  })
})

// A call to Ana's Operator, whose conversation holds something private.
let SECRET = 'The gate code is 4417.'
let held = async (attested: boolean) => {
  let { p, ana, own } = await fixture()
  let space = (await directoryOf(p.env.STORE).at(own))!
  let operator = operating(
    operatorMemory(),
    p.env,
    operatorModel(() => Promise.reject(new Error('No turn runs here'))),
  )
  await operator.note({ person: ana }, space, SECRET, { call: 'c0' })
  let ticket: Ticket = {
    space: own,
    person: ana,
    call: crypto.randomUUID(),
    from: ANA,
    to: NUMBER,
    via: 'telnyx',
    at: Date.now(),
    first: 'Ana',
    ...attested ? { attested } : {},
  }
  let c = await callOn(p.env, operator, space, ticket, () => undefined, {
    setup: { ...setupOf(p.env, space), talks: true },
    perMinute: 0,
    hangup: () => Promise.resolve(),
    line: 'telnyx',
  })
  let said: string[] = []
  let call: Call = {
    typed: (text) => void said.push(text),
    paused: () => {},
    answered: (text) => void said.push(text),
    waiting: () => true,
    ended: Promise.resolve(),
  }
  c.begin(call)
  cleanup(() => c.around.done({ seconds: 0, heard: 0, turns: [], ended: 'us' }))
  let request = { space: own, person: ana, via: 'telnyx', call: ticket.call }
  return { p, ana, own, c, said, request, operator }
}

test('a call tells its transcriber the names it may hear, the private ones only when it proved who it is', async () => {
  for (let attested of [true, false]) {
    let { c } = await held(attested)
    let sent: string[] = []
    let on: Record<string, (e: object) => void> = {}
    talk({
      provider: OPENAI,
      key: 'k1',
      format: line.format,
      ...c.how,
      told: { audio: () => {}, call: () => Promise.resolve('') },
      open: () => ({
        send: (data) => void sent.push(String(data)),
        close: () => {},
        addEventListener: (type, f) => void (on[type] = f),
      }),
    })
    on.open({})
    let { keywords } = JSON.parse(sent[0]).session.audio.input.transcription
    equal(keywords.includes('yaks.app'), true)
    equal(keywords.includes('ana.yaks.app'), attested)
  }
})

test("a call's lines say yaks.app however they sounded, heard or said", async () => {
  let { c, operator, request } = await held(true)
  let socket = () => {
    let on: Record<string, ((e: { data?: unknown }) => void)[]> = {}
    return {
      wire: {
        send: () => {},
        close: () => {},
        addEventListener: (
          type: string,
          f: (e: { data?: unknown }) => void,
        ) => void (on[type] ??= []).push(f),
      } as Socket,
      fire: (type: string, data?: object) =>
        on[type]?.forEach((f) => f({ data: JSON.stringify(data) })),
    }
  }
  let phone = socket(), model = socket()
  let call = c.talks(
    { stream: { wire: phone.wire, line } },
    (told, opens) =>
      talk({
        provider: OPENAI,
        key: 'k1',
        format: line.format,
        ...c.how,
        told,
        opens,
        open: () => model.wire,
      }),
  )
  model.fire('open')
  DOTTED.forEach((e) => model.fire('message', e))
  phone.fire('message', { event: 'stop' })
  await call.ended
  let rows = await operator.store.g.read(
    q`.operator_call.call=${request.call}&*`,
  )
  equal(transcriptOf(rows, 'Ember'), [
    'Did you tell yaks.app, or ana.yaks.app?',
    'Ember: I’ve reported it to yaks.app.',
  ])
})

test('only a call the carriers vouched for has its voice told of the person', async () => {
  for (let attested of [true, false]) {
    let { c } = await held(attested)
    equal(c.how.instructions.includes(SECRET), attested)
    equal(c.around.hello.includes('Ana'), attested)
    let tools = c.how.tools.map((t) => t.name)
    equal(tools.includes('conversation'), attested)
    equal(tools.includes('ask'), true)
  }
})

test('an answer on an unvouched call is texted to the number and never said', async () => {
  let { p, ana, own, said, request } = await held(false)
  let texts = 0
  let texted = () => Promise.resolve({ id: String(++texts) })
  equal(await voiced(p.env, request, SECRET, texted), {})
  equal([texts, said.splice(0)], [0, [APART.kept]])
  await stamp(p.env, {
    entities: [{
      entity: { eid: consentEid(ana) },
      sms_consent: { person: ana, consent: 'yes', at: '2026-11-05T00:00:00Z' },
    }],
  })
  equal(await voiced(p.env, request, SECRET, texted), { id: '1' })
  equal(said.splice(0), [APART.texted])
  // What the Operator writes as it works is not said either.
  callOf(own, ana)!.typed(SECRET)
  equal(said, [])
  let failed = await voiced(
    p.env,
    request,
    SECRET,
    () => Promise.reject(new Error('down')),
  ).catch((e) => e.message)
  equal([failed, said], ['down', [APART.unsent]])
})

test('an answer on a vouched call is said on it', async () => {
  let { p, said, request } = await held(true)
  await voiced(p.env, request, SECRET, () => Promise.resolve({ id: '1' }))
  equal(said, [SECRET])
})

// One call, its line a socket a test speaks into, its speech and Operator
// stand-ins that keep what they were given.
let calling = (
  ack?: string[],
  more: Partial<Parameters<typeof converse>[0]> = {},
) => {
  let on: Record<string, ((e: { data?: unknown; code?: number }) => void)[]> =
    {}
  let sent: string[] = []
  let wire: Socket = {
    send: (data) => void sent.push(String(data)),
    close: () => {},
    addEventListener: (type, f) => void (on[type] ??= []).push(f),
  }
  let told!: Told
  let heard: Uint8Array[] = []
  let asked: string[] = [], said: string[] = []
  let done: Parameters<Around['done']>[0][] = []
  let call = converse({
    call: 'v3:c',
    stream: { wire, line },
    listen: (t) => {
      told = t
      return {
        send: (audio) => void heard.push(audio),
        spent: () => ({ seconds: 1, dollars: 0.5 }),
        close: () => ({ seconds: 1, dollars: 0.5 }),
      }
    },
    say: (text) => {
      said.push(text)
      return Promise.resolve(new Response(new Uint8Array(1000)).body!)
    },
    ask: (text) => {
      asked.push(text)
      return Promise.resolve()
    },
    hello: HI,
    charge: () => Promise.resolve(),
    done: (cost) => {
      done.push(cost)
      return Promise.resolve()
    },
    hangup: () => Promise.resolve(),
    ack,
    report: (e) => {
      throw e
    },
    ...more,
  })
  let frame = (f: object | string) =>
    on.message.forEach((h) =>
      h({ data: typeof f == 'string' ? f : JSON.stringify(f) })
    )
  cleanup(() => {
    frame({ event: 'stop' })
    return call.ended
  })
  let played = () => sent.filter((s) => JSON.parse(s).event == 'media').length
  return {
    call,
    told: () => told,
    /** the caller's turn ended, saying `text` */
    end: (text: string) => told.end({ speaker: 0, text }),
    heard,
    asked,
    said,
    done,
    sent,
    frame,
    played,
    /** the provider's side of the line, closed with `code` */
    hangup: (code?: number) => on.close.forEach((h) => h({ code })),
  }
}

// The speech provider, saying each line as samples of one value a voice.
let voices: string[] = []
let speech = endpoints(globalThis).open((req) => {
  let voice = new URL(req.url).searchParams.get('model')!
  voices.push(voice)
  return Promise.resolve(
    new Response(new Uint8Array(1000).fill(voice == PANDORA ? 2 : 1)),
  )
})
let PANDORA = 'aura-2-pandora-en'

test('text-to-speech lines are kept once when their audio plays', async () => {
  let notes: unknown[] = []
  let c = calling(undefined, {
    note: (text, spoken) => {
      notes.push({ text, spoken })
      return Promise.resolve()
    },
  })
  await until(() => c.played() == 1)
  c.end('Is it ready?')
  await until(() => c.asked.length == 1)
  c.call.answered('[clear throat]It’s ready.')
  await until(() => c.played() == 2)
  equal(notes, [
    { text: HI, spoken: true },
    { text: 'Is it ready?', spoken: false },
    { text: 'It’s ready.', spoken: true },
  ])
})

test('a voice the Operator sets on its persona during a call is heard on its next line and acknowledgement, the call going on', async () => {
  let p = platform('call-voice', {
    DEEPGRAM_API_KEY: 'a-key',
    SPEECH_API: speech.url,
  })
  let person = crypto.randomUUID()
  let space = (await p.dir.at(
    await p.dir.mint(person, 'voice', 'Voice', {
      'x-yak-person': person,
      'x-yak-role': 'owner',
    }),
  ))!
  await stamp(p.env, {
    entities: [{ entity: { eid: space.eid }, budget: { dollars: 1 } }],
  })
  let store = operatorMemory()
  let time = clock()
  let c = calling(['One moment.'], {
    time,
    wait: 20,
    say: saying(p.env, space, store.g, line.format, setupOf(p.env, space)),
  })
  await until(() => c.played() == 1)
  c.end('Please speak in Pandora.')
  // What the Operator writes, asked: the same write as its settings page's.
  await store.g.apply([{
    entity: { eid: personaFor(space.eid) },
    speech: { voice: PANDORA },
  }], { trusted: true })
  c.call.answered('This is Pandora.')
  await until(() => c.played() == 2)
  c.end('What is on my calendar?')
  await time.advance(20)
  await until(() => c.played() == 3)
  equal(voices, ['aura-2-draco-en', PANDORA, PANDORA])
  equal(
    c.sent.map((s) => JSON.parse(s)).filter((f) => f.event == 'media')
      .map((f) => atob(f.media.payload).charCodeAt(0)),
    [1, 2, 2],
  )
  equal(c.done, [])
})

test('a call says hello, hears a turn, and speaks the reply a sentence at a time as it is written', async () => {
  let c = calling()
  await until(() => c.played() == 1)
  equal(c.said, [HI])
  // What the caller says over the greeting, an eighth of a second long, is
  // a quiet line to whoever listens, so it starts no turn that would stop
  // the greeting; once it has played, they are heard.
  let sound = (bytes: Uint8Array) =>
    c.frame({
      event: 'media',
      media: { track: 'inbound', payload: btoa(String.fromCharCode(...bytes)) },
    })
  sound(new Uint8Array([1, 2]))
  sound(new Uint8Array(1000).fill(1))
  sound(new Uint8Array([1, 2]))
  equal([c.heard[0], c.heard[2]], [
    new Uint8Array([255, 255]),
    new Uint8Array([1, 2]),
  ])
  // Words before a question are not the caller's reply.
  c.call.typed('Stray words. ')
  c.end('Book the hall for Friday')
  equal(c.asked, ['Book the hall for Friday'])
  equal(c.call.waiting(), true)
  c.call.typed('Done, **booked** for Fri')
  c.call.typed('day. I texted ')
  c.call.typed('the [form](https://x.yaks.app/f) too')
  await until(() => c.said.length == 2)
  equal(c.said[1], 'Done, booked for Friday.')
  // The answer's rest is what was not yet said, said once.
  c.call.answered('Done, booked for Friday. I texted the form too')
  await until(() => c.said.length == 3)
  equal(c.said[2], 'I texted the form too')
  equal(c.call.waiting(), false)
  // An answer that never streamed is said whole, in plain words.
  c.call.answered('Your build finished: https://hall.yaks.app')
  await until(() => c.said.length == 4)
  equal(c.said[3], 'Your build finished: the link')
  c.frame({ event: 'stop' })
  await c.call.ended
  equal(c.done.length, 1)
  equal(c.done[0].heard, 0.5)
  equal(c.done[0].turns.length, 1)
  equal(typeof c.done[0].turns[0].answer, 'number')
})

test('a turn the Operator could not take is reported, and said plainly, differently each time', async () => {
  let reported: unknown[] = []
  let c = calling(undefined, {
    ask: () => Promise.reject(new Error('refused')),
    report: (e) => void reported.push(e),
  })
  c.end('Add a recipe to my recipe box')
  c.end('Add a recipe to my recipe box')
  await until(() => c.said.length == 3)
  equal(reported.length, 2)
  equal(c.call.waiting(), false)
  equal(c.said[1] != c.said[2], true)
  equal(c.said.some((s) => /take that|say it again|refused/.test(s)), false)
})

test('a caller who starts talking stops what is playing, and a turn is acknowledged only once its wait is noticeable, differently each time', async () => {
  // Each line is as many samples long as it has letters, to tell them apart.
  let spoken: string[] = []
  let time = clock()
  let c = calling(['One moment.', 'Let me see.'], {
    time,
    wait: 20,
    say: (text) => {
      spoken.push(text)
      return Promise.resolve(new Response(new Uint8Array(text.length)).body!)
    },
  })
  let lengths = () =>
    c.sent.map((s) => JSON.parse(s)).filter((f) => f.event == 'media')
      .map((f) => atob(f.media.payload).length)
  // An acknowledgement is said only when it is needed, in the voice then.
  await until(() => c.played() == 1)
  equal(spoken, [HI])
  c.told().start!()
  equal(JSON.parse(c.sent.at(-1)!), { event: 'clear' })
  // A quick answer comes with no acknowledgement.
  c.end('Thanks')
  c.call.answered('You are welcome.')
  await until(() => c.played() == 2)
  await time.advance(20)
  await time.advance(0)
  equal(c.played(), 2)
  // A slow one is acknowledged, and the next slow one in other words.
  c.end('What is on my calendar?')
  await time.advance(20)
  await until(() => c.played() == 3)
  // What the model wrote before its tool is said before the tool runs.
  await time.advance(5)
  c.call.typed('Let me look')
  c.call.paused()
  await until(() => spoken.length == 4)
  equal(spoken[3], 'Let me look')
  c.call.answered('Let me look. You have choir at 7.')
  c.end('And tomorrow?')
  await time.advance(20)
  await until(() => c.played() == 5)
  equal(
    lengths(),
    [
      HI,
      'You are welcome.',
      'One moment.',
      'Let me look',
      'Let me see.',
    ].map((t) => t.length),
  )
  c.frame({ event: 'stop' })
  await c.call.ended
  let [quick, slow] = c.done[0].turns
  equal(quick.first, quick.answer)
  equal([slow.first, slow.answer], [20, 25])
})

test('a call whose hearing stream is refused once the call is answered reports to the tracker', async () => {
  let rows: Bundle[][] = []
  let env = {
    ERRORS: {
      send: (sample: Bundle[]) => Promise.resolve(void rows.push(sample)),
    },
  }
  // The call starts in its request's invocation; the caller's audio, and the
  // refusal it meets, arrive on the wire after that request has answered.
  let c = await within(env, {}, () =>
    calling(undefined, {
      report: undefined,
      listen: (told) => ({
        send: () => told.lost!(new Lost('Turn detection is not supported')),
        spent: () => ({ seconds: 0, dollars: 0 }),
        close: () => ({ seconds: 0, dollars: 0 }),
      }),
    }), clock())
  c.frame({ event: 'media', media: { track: 'inbound', payload: 'AQI=' } })
  await c.call.ended
  await until(() => rows.length == 1)
  let [failure] = rows[0]
  equal(
    (failure.exception as { value: string }).value,
    "A call's speech stream was lost: Turn detection is not supported",
  )
  equal((failure.error as { tags: unknown }).tags, {
    request: 'operator call',
  })
})

// A call a model hears and speaks itself, the model stood in for, or with
// `talking` OpenAI's realtime stream itself, its messages told by the test;
// `given` stands in for what the call is given (its Operator, its notes).
let talkingCall = (
  real = false,
  given: Partial<Talking> = {},
  over: Line = line,
) => {
  let on: Record<string, ((e: { data?: unknown }) => void)[]> = {}
  let sent: string[] = []
  let wire: Socket = {
    send: (data) => void sent.push(String(data)),
    close: () => {},
    addEventListener: (type, f) => void (on[type] ??= []).push(f),
  }
  let told!: Talked
  let heard: Uint8Array[] = [], said: string[] = [], asked: string[] = []
  let noted: [string, boolean][] = [], known: string[] = []
  // What its stream was opened on: the call's one greeting.
  let opened: string[] = []
  let done: Parameters<Around['done']>[0][] = []
  // The realtime stream's socket: what was sent on it, and its messages.
  let stream: Record<string, ((e: { data?: unknown }) => void)[]> = {}
  let streamed: Record<string, unknown>[] = []
  let call = talking({
    call: 'v3:t',
    stream: { wire, line: over },
    talk: (t, opens) => {
      told = t
      opened.push(opens)
      if (real) {
        return talk({
          provider: OPENAI,
          key: 'k1',
          format: line.format,
          instructions: 'Be the Operator.',
          tools: [],
          told: t,
          opens,
          open: () => ({
            send: (data) => void streamed.push(JSON.parse(String(data))),
            close: () => {},
            addEventListener: (type, f) => void (stream[type] ??= []).push(f),
          }),
        })
      }
      return {
        send: (audio) => void heard.push(audio),
        say: (text) => void said.push(text),
        tell: (text) => void known.push(text),
        spent: () => ({ seconds: 1, dollars: 0.25 }),
        close: () => ({ seconds: 1, dollars: 0.25 }),
      }
    },
    note: (text, said) => {
      noted.push([text, said])
      return Promise.resolve()
    },
    ask: (text) => {
      asked.push(text)
      return Promise.resolve()
    },
    hello: HI,
    charge: () => Promise.resolve(),
    done: (call) => {
      done.push(call)
      return Promise.resolve()
    },
    hangup: () => Promise.resolve(),
    report: (e) => {
      throw e
    },
    ...given,
  })
  let frame = (f: object | string) =>
    on.message.forEach((h) =>
      h({ data: typeof f == 'string' ? f : JSON.stringify(f) })
    )
  let played = () =>
    sent.filter((s) => {
      let frame = JSON.parse(s)
      return frame.event == 'media' || frame.audio
    }).length
  let tell = (events: object[]) =>
    events.forEach((e) =>
      stream.message.forEach((h) => h({ data: JSON.stringify(e) }))
    )
  stream.open?.forEach((h) => h({}))
  return {
    call,
    told: () => told,
    heard,
    said,
    opened,
    asked,
    noted,
    known,
    done,
    frame,
    played,
    tell,
    streamed,
  }
}

test('browser voice carries audio and the shared tool turn, and keeps the final words on End', async () => {
  let time = clock()
  let activity: VoiceState[] = []
  let c = talkingCall(false, {
    time,
    drain: 1000,
    verbatim: true,
    activity: (state) => void activity.push(state),
  }, browserLine)
  c.frame(btoa('ab'.repeat(960)))
  equal(c.heard[0].length, 1920)
  c.told().heard?.('Find my open tasks.')
  let answer = c.told().call('ask', '{"request":"Find my past tasks."}')
  await time.advance(0)
  equal(c.noted, [['Find my open tasks.', false]])
  equal(c.asked, ['Find my open tasks.'])
  equal(activity, ['working'])
  c.call.answered('There are two.')
  equal(replyText(await answer), 'There are two.')
  equal(activity, ['working', 'listening'])
  c.told().said?.('There are two.')
  c.frame('end')
  equal(c.heard[1].length, 48_000)
  c.told().heard?.('Thanks, that is all.')
  await time.advance(1000)
  await c.call.ended
  equal(c.noted, [
    ['Find my open tasks.', false],
    ['There are two.', true],
    ['Thanks, that is all.', false],
  ])
  equal(c.done[0].ended, 'stop')
})

test('GPT-Live delegates all of a browser voice request even when its transcript has several lines', async () => {
  let time = clock()
  let c = talkingCall(false, { time, verbatim: true }, browserLine)
  c.told().heard?.('Rename Card Box to Flash Cards')
  c.told().heard?.('now.')
  let answer = c.told().delegate!('Rename Card Box to Flash Cards now.')
  await time.advance(0)
  equal(c.asked, ['Rename Card Box to Flash Cards now.'])
  c.call.answered('Renamed.')
  equal(replyText(await answer), 'Renamed.')
  c.frame('end')
  await c.call.ended
})

test('voice tool work waits for the acknowledgement audio and a longer turn plays progress before its result', async () => {
  let time = clock()
  let audio: ReadableStreamDefaultController<Uint8Array>[] = []
  let c = talkingCall(false, {
    time,
    say: () =>
      Promise.resolve(
        new ReadableStream({
          start: (sink) => void audio.push(sink),
        }),
      ),
  }, browserLine)
  let sound = new Uint8Array([0, 16])
  let play = (i: number) => {
    audio[i].enqueue(sound)
    audio[i].close()
  }
  c.told().stopped!()
  c.told().heard!('Rename Card Box to Flash Cards.')
  c.told().audio(new Uint8Array(2))
  let answer = c.told().call('ask', '{"request":"Rename Card Box."}')
  await time.advance(700)
  equal([c.asked, audio.length, c.played()], [[], 1, 1])
  play(0)
  await time.advance(0)
  equal([c.asked, c.played()], [['Rename Card Box.'], 2])
  await time.advance(4000)
  equal(audio.length, 2)
  play(1)
  c.call.answered('Renamed to Flash Cards.')
  equal(replyText(await answer), 'Renamed to Flash Cards.')
  equal(c.played(), 3)
  c.told().audio(sound)
  c.frame('end')
  await c.call.ended
  equal(c.done[0].turns, [{ first: 700, answer: 4700, asked: true }])
})

test("a progress line waits for quiet after the model's own acknowledgement", async () => {
  let time = clock()
  let audio: ReadableStreamDefaultController<Uint8Array>[] = []
  let c = talkingCall(false, {
    time,
    say: () =>
      Promise.resolve(
        new ReadableStream({ start: (sink) => void audio.push(sink) }),
      ),
  }, browserLine)
  let sound = new Uint8Array([0, 16])
  c.told().stopped!()
  c.told().audio(sound)
  let answer = c.told().call('ask', '{"request":"Rename Card Box."}')
  // The model says its acknowledgement for three seconds as the work runs.
  for (let i = 0; i < 3; i++) {
    await time.advance(1000)
    c.told().audio(sound)
  }
  await time.advance(3900)
  equal(audio.length, 0)
  await time.advance(100)
  equal(audio.length, 1)
  audio[0].enqueue(sound)
  audio[0].close()
  c.call.answered('Renamed.')
  equal(replyText(await answer), 'Renamed.')
  c.frame('end')
  await c.call.ended
})

test('a voice tool can run silently when the voice model is listening', async () => {
  let time = clock()
  let ran: string[] = []
  let c = talkingCall(false, {
    time,
    looks: [{
      name: 'apps',
      description: 'Their apps.',
      parameters: {},
      read: () => {
        ran.push('apps')
        return Promise.resolve('home/recipes')
      },
    }],
  })
  c.told().stopped!()
  equal(await c.told().call('apps', '{}', false), 'home/recipes')
  await time.advance(4000)
  equal([ran, c.said, c.played()], [['apps'], [], 0])
  c.frame({ event: 'stop' })
  await c.call.ended
})

// In a voice room the model is with several people, and mostly listens; on
// the phone it is with one, and told nothing of rooms.
test('a voice room tells the talking model it is with several people and speaks only when it is its turn', () => {
  let room = instructed('Ember', false, 'Discord')
  equal(room.includes('in a Discord voice room with the people there'), true)
  equal(room.includes('unless you are named (Ember)'), true)
  let phone = instructed('Ember')
  equal(phone.includes('on the phone with them'), true)
  equal(phone.includes('voice room'), false)
})

// Asked only to listen, a model on the phone or in a room says nothing until
// it is named; a turned one says so with its listen tool.
test('a talking model is told to stay quiet when asked only to listen, until it is named', () => {
  let told = (duplex: boolean, room?: string) =>
    instructed('Ember', duplex, room).includes(
      'call stay_silent, with no words, and from then on speak only by calling answer',
    )
  equal([told(false), told(false, 'Discord'), told(true)], [true, true, false])
  equal(instructed('Ember', true).includes('until you are named (Ember)'), true)
})

// In a voice room, who began speaking reaches the call, which tells its model
// who it hears and keeps what it heard as theirs.
test('in a voice room, the model is told who is speaking and what it heard is kept under their name', async () => {
  let spoke: string[] = []
  let c = talkingCall(false, { spoke: (a) => void spoke.push(a) }, roomLine)
  c.frame({ event: 'speaking', user: '42' })
  equal(spoke, ['42'])
  c.call.spoke!('Ann')
  equal(c.known, ['Ann is speaking.'])
  c.told().heard!('Is the barn open?')
  c.told().done!()
  await until(() => c.noted.length > 0)
  equal(c.noted, [['Ann: Is the barn open?', false]])
})

// Told the page as the caller moves, GPT-Live announced it: a browser call
// reads it when asked, and its model is told never to bring it up.
test('a browser call reads the page beside it when asked, and its model never brings it up', async () => {
  let page = { page: 'https://a.com/soup', title: 'Soup' }
  equal(await paged({ browser: { page } }).read(), pageWords(page))
  equal(
    await paged({ browser: {} }).read(),
    'They have no page open beside the chat that you can see.',
  )
  let told = (duplex: boolean, browser: boolean) =>
    instructed('Ember', duplex, undefined, browser)
  equal(told(true, true).includes('never bring it up yourself'), true)
  equal(told(true, false).includes('page open beside the chat'), false)
})

// Its audio comes faster than it plays: the progress line waits for quiet
// after it has played, and is said by the model itself, as everything else.
test('a progress line on a talking call waits until the acknowledgement has played, and the model says it', async () => {
  let time = clock()
  let c = talkingCall(false, { time }, browserLine)
  let seconds = (n: number) => new Uint8Array(n * 48_000).fill(16)
  c.told().stopped!()
  c.told().audio(seconds(3))
  let answer = c.told().call('ask', '{"request":"Rename Card Box."}')
  await time.advance(6900)
  equal(c.said, [])
  await time.advance(100)
  equal(c.said, ['I’m still working on that.'])
  c.call.answered('Renamed.')
  equal(replyText(await answer), 'Renamed.')
  c.frame('end')
  await c.call.ended
})

test('what a talking model says is captioned as its audio plays, and kept once it has', async () => {
  let time = clock()
  let captions: [string, string][] = []
  let c = talkingCall(false, {
    time,
    saying: (text, key) => void captions.push([text, key]),
  }, browserLine)
  let second = new Uint8Array(48_000).fill(16)
  c.told().audio(second)
  c.told().saying!('One')
  c.told().audio(second)
  c.told().saying!('One, two')
  c.told().said!('One, two.')
  c.told().heard!('Mm.')
  equal([captions, c.noted], [[], []])
  await time.advance(1000)
  equal([captions, c.noted], [[['One', 'said 1']], []])
  await time.advance(1000)
  equal(captions.at(-1), ['One, two', 'said 1'])
  equal(c.noted, [['One, two.', true], ['Mm.', false]])
  c.frame('end')
  await c.call.ended
})

test('a recorded call answers small talk itself, keeping it in the conversation, and asks the Operator what needs a tool', async () => {
  let c = talkingCall(true)
  c.tell([...HELLO, ...SMALL_TALK, ...ASKED])
  await until(() => c.asked.length == 1)
  equal(c.asked, ['Hi Elihu, do any of my apps have errors right now?'])
  // What the caller said is kept before the request made of it.
  equal(c.noted.slice(-2), [
    ['Hi, Ellahu, do any of my apps have errors right now?', false],
    ['Certainly, one moment.', true],
  ])
  c.call.answered('Mossvale has **one** open error.')
  await until(() =>
    c.streamed.some((m) => m.type == 'conversation.item.create')
  )
  equal(c.streamed.at(-2), {
    type: 'conversation.item.create',
    item: {
      type: 'function_call_output',
      call_id: 'call_Gx7AcRPt9P8OTiLI',
      output: 'From the Operator:\nMossvale has one open error.',
    },
  })
  c.tell(ANSWERED)
  c.frame({ event: 'stop' })
  await c.call.ended
  // Every line said on the call is kept, the answer as the caller heard it.
  equal(c.noted, [
    ["Hi, it's Elihu.", true],
    ['Hi Ellihu, how are you this evening?', false],
    [
      'Good evening. I’m well, thank you. Ready to assist with anything you need.',
      true,
    ],
    ['Hi, Ellahu, do any of my apps have errors right now?', false],
    ['Certainly, one moment.', true],
    ['You have one open error in Mossvale.', true],
  ])
  equal(c.done[0].turns.map((t) => t.asked ?? false), [false, true])
  // Priced at the mini's rates, which the stream does not name.
  equal(c.done[0].heard.toFixed(6), '0.005918')
})

test('a call on a talking model has one greeting: its model is asked for it once, and a hello said over it is a quiet line to the model', () => {
  let c = talkingCall(true)
  let hello = () =>
    c.frame({ event: 'media', media: { track: 'inbound', payload: 'EBAQ' } })
  let heard = () =>
    c.streamed.filter((m) => m.audio).map((m) => m.audio).join(' ')
  hello()
  c.tell(HELLO)
  // The model heard a quiet line while its greeting had still to play, and
  // hears the caller once it has: nothing asks it for a second.
  hello()
  equal(heard(), '//// EBAQ')
  let asked = c.streamed.filter((m) => m.type == 'response.create')
  equal(asked.map((m) => JSON.stringify(m).includes(HI)), [true])
  equal(c.noted, [["Hi, it's Elihu.", true]])
})

test('a talking model hears the call, asks the Operator, and says its answer', async () => {
  let c = talkingCall()
  // Its stream opens on the greeting, which nothing else asks it to say.
  equal([c.opened, c.said], [[HI], []])
  c.frame({ event: 'media', media: { track: 'inbound', payload: 'AQI=' } })
  equal(c.heard, [new Uint8Array([1, 2])])
  c.told().stopped!()
  c.told().audio(new Uint8Array([9]))
  let output = c.told().call('ask', '{"request":"Book the hall"}')
  await until(() => c.asked.length == 1)
  equal(c.asked, ['Book the hall'])
  equal(c.call.waiting(), true)
  c.call.answered('**Booked** for Friday: https://hall.yaks.app')
  equal(await output, {
    text: 'Booked for Friday: the link',
    from: 'the Operator',
  })
  c.told().audio(new Uint8Array([8]))
  equal(c.played(), 2)
  // An answer nobody is waiting on, such as a helper's, is said as it comes.
  c.call.answered('Your build finished.')
  equal(c.said.at(-1), 'Your build finished.')
  equal(await c.told().call('nope', '{}'), 'There is no tool called nope.')
  // Work a duplex model hands over, on a turn of its own, is asked the same
  // way.
  c.told().stopped!(0.5)
  c.told().audio(new Uint8Array([9]))
  let delegated = c.told().delegate!('Move it to Friday')
  await until(() => c.asked.length == 2)
  c.call.answered('Moved.')
  equal([c.asked[1], await delegated], ['Move it to Friday', {
    text: 'Moved.',
    from: 'the Operator',
  }])
  c.frame({ event: 'stop' })
  await c.call.ended
  equal(c.done[0].heard, 0.25)
  let [turn] = c.done[0].turns
  // The words before the Operator answered were its acknowledgement.
  equal(turn.first! <= turn.answer!, true)
})

test('a talking model answers status with its tools without asking the Operator', async () => {
  let failures: unknown[] = []
  let c = talkingCall(false, {
    looks: [
      {
        name: 'apps',
        description: 'Their apps.',
        parameters: {},
        read: () => Promise.resolve('home/recipes'),
      },
      {
        name: 'updates',
        description: 'Their Updates.',
        parameters: {},
        read: () => Promise.reject(new Error('the inbox is gone')),
      },
    ],
    report: (e) => void failures.push(e),
  })
  equal(await c.told().call('apps', '{}'), 'home/recipes')
  // A lookup that fails is reported, and the caller told it failed on our side.
  equal(
    replyText(await c.told().call('updates', '{}')).startsWith('That failed'),
    true,
  )
  equal(failures.map((e) => (e as Error).message), ['the inbox is gone'])
  equal(c.asked, [])
  c.frame({ event: 'stop' })
  await c.call.ended
})

test('a muted browser caller, sending only silence, starts no turn and is told nothing', async () => {
  let time = clock()
  let c = talkingCall(false, { time, verbatim: true }, browserLine)
  // A muted microphone's frames: 40 ms of zeros each, for a minute.
  let silence = btoa(String.fromCharCode(...new Uint8Array(1920)))
  for (let second = 0; second < 60; second++) {
    for (let i = 0; i < 25; i++) c.frame(silence)
    await time.advance(1000)
  }
  equal(c.heard.length > 0, true)
  equal([c.known, c.said, c.asked, c.noted], [[], [], [], []])
  c.frame('end')
  await time.advance(1000)
  await c.call.ended
})

test("a talking model's backend calls the Operator's own tools: their refusal is its answer, and a failure is reported", async () => {
  let failures: unknown[] = []
  let ran: [string, unknown][] = []
  let c = talkingCall(false, {
    tools: {
      tools: [],
      run: (name, args) => {
        ran.push([name, args])
        if (name == 'wake_new') {
          return Promise.reject(new CallError('arguments', 'Say when.'))
        }
        if (name == 'text_send') {
          return Promise.reject(new Error('the line is down'))
        }
        return Promise.resolve('Written.')
      },
    },
    report: (e) => void failures.push(e),
  })
  equal(await c.told().call('graph_apply', '{"app":"list"}'), 'Written.')
  equal(await c.told().call('wake_new', '{}'), 'Say when.')
  equal(
    replyText(await c.told().call('text_send', '{}')).startsWith('That failed'),
    true,
  )
  equal(ran, [['graph_apply', { app: 'list' }], ['wake_new', {}], [
    'text_send',
    {},
  ]])
  equal(failures.map((e) => (e as Error).message), ['the line is down'])
  equal(c.asked, [])
  c.frame({ event: 'stop' })
  await c.call.ended
})

test("a recorded call is the caller's conversation: their words theirs, its voice's the Operator's own, and what its voice asked folded under the caller's words", async () => {
  let { env } = platform('call-notes')
  let person = crypto.randomUUID()
  let dir = directoryOf(env.STORE)
  let space = (await dir.at(
    await dir.mint(person, 'home', 'Home', {
      'x-yak-person': person,
      'x-yak-role': 'owner',
    }),
  ))!
  let store = operatorMemory()
  let asked: Request[] = []
  let operator = operating(
    store,
    env,
    operatorModel((req) => {
      asked.push(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Mossvale has one open error.' }],
        cost: 0,
      })
    }),
  )
  // As operator-calls.ts `answering` keeps a talking model's call.
  let noted = Promise.resolve()
  let note = (text: string, o: { said?: boolean; began?: boolean }) =>
    noted = noted.then(() =>
      operator.note({ person }, space, text, { call: 'c1', ...o })
    )
  note('', { began: true })
  let turn = 0
  let c = talkingCall(true, {
    note: (text, said) => note(text, { said }),
    ask: (text) =>
      receive(
        store,
        {
          space: space.eid,
          person,
          channel: 'voice',
          address: JEFF,
          reply_to: NUMBER,
          via: 'telnyx',
          call: 'c1',
        },
        text,
        { id: requestId(space.eid, `telnyx:c1:${++turn}`) },
      ).then(async () => void await drain(store)),
  })
  handleChannels(operator, env, {
    voice: (_, answer) => {
      c.call.answered(answer.text)
      return Promise.resolve({})
    },
  })
  c.tell([...HELLO, ...SMALL_TALK])
  await noted
  await drain(store)
  // Nothing said without asking starts a turn.
  equal(asked.length, 0)
  c.tell(ASKED)
  await until(() => asked.length == 1)
  await until(() =>
    c.streamed.some((m) => m.type == 'conversation.item.create')
  )
  c.tell(ANSWERED)
  c.frame({ event: 'stop' })
  await c.call.ended
  await noted
  let root = rootOf(space.eid, person)
  equal((await workOf(store, space.eid, person)).map((w) => w.open), [root])

  // The conversation: the caller's words and what they heard, the Operator's
  // written answer folded under the words it answers, opened by their mark.
  let { html } = await conversationOf(store, '/at', root)
  let { document } = parseHTML(`<div>${html}</div>`)
  let texts = (q: string) =>
    [...document.querySelectorAll(q)].map((e) => e.textContent!.trim())
  let open = ':not(.More_Body *)'
  equal(texts(`.Transcript_Bubble${open}`), [
    'Hi Ellihu, how are you this evening?',
    'Hi, Ellahu, do any of my apps have errors right now?',
  ])
  equal(
    [...document.querySelectorAll('.Transcript_Via > .More_Mark')].map((m) =>
      m.closest('.Transcript_Bubble')!.textContent!.trim()
    ),
    ['Hi, Ellahu, do any of my apps have errors right now?'],
  )
  equal(texts(`.Transcript_Reply${open}`), [
    "Hi, it's Elihu.",
    'Good evening. I’m well, thank you. Ready to assist with anything you need.',
    'Certainly, one moment.',
    'You have one open error in Mossvale.',
  ])
  equal(texts('.More_Body .Transcript_Bubble'), [])
  equal(texts('.More_Body .Transcript_Reply'), [
    'Mossvale has one open error.',
  ])
  equal(
    ['By phone:', 'your voice', 'called you'].map((s) =>
      [
        ...texts(`.Transcript_Bubble${open}`),
        ...texts(`.Transcript_Reply${open}`),
      ].some((
        text,
      ) => text.includes(s))
    ),
    [false, false, false],
  )

  // What the Operator reads at its next turn: the caller's words as theirs,
  // and what its voice said identified as the voice, after the call's start.
  await askOperator(operator, { person }, space, { say: 'Any more?' })
  await drain(store)
  equal(asked.length, 2)
  let read = asked[1].items.flatMap((i) =>
    i.kind == 'user' || i.kind == 'assistant'
      ? [`${i.kind}: ${i.text.replace(/\[Sent [^\]]*\]\s*/, '')}`]
      : []
  )
  equal(read.slice(0, 6), [
    'user: From the system:\nThey called you, and your voice on the call answered.',
    "user: From your voice on the call:\nHi, it's Elihu.",
    'user: From the person on the phone:\nBy phone: Hi Ellihu, how are you this evening?',
    'user: From your voice on the call:\nGood evening. I’m well, thank you. Ready to assist with anything you need.',
    'user: From the person on the phone:\nBy phone: Hi, Ellahu, do any of my apps have errors right now?',
    'user: From your voice on the call:\nCertainly, one moment.',
  ])
  equal(read.slice(6, 9).map((r) => r.split('\n')[0]), [
    'user: From your voice on the call:',
    'assistant: Mossvale has one open error.',
    'user: From your voice on the call:',
  ])
})

test("a call whose voice spoke after the caller's last words asks the Operator with every line, ending on a user's message", async () => {
  let { env } = platform('call-voice-last')
  let person = crypto.randomUUID()
  let dir = directoryOf(env.STORE)
  let space = (await dir.at(
    await dir.mint(person, 'home', 'Home', {
      'x-yak-person': person,
      'x-yak-role': 'owner',
    }),
  ))!
  let store = operatorMemory()
  let asked: Request[] = []
  let operator = operating(
    store,
    env,
    operatorModel((req) => {
      asked.push(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Added Garlic Butter Chicken.' }],
        cost: 0,
      })
    }),
  )
  handleChannels(operator, env, { voice: () => Promise.resolve({}) })
  let note = (text: string, o: { said?: boolean; began?: boolean } = {}) =>
    operator.note({ person }, space, text, { call: 'c1', ...o })
  // As on Jeff's call of 2026-11-06: the voice asked, and the caller and the
  // voice spoke again before the Operator's turn began.
  await note('', { began: true })
  await askOperator(operator, { person }, space, {
    say: 'Add a random recipe.',
  }, {
    channel: 'voice',
    call: 'c1',
  })
  await note('Okay.')
  await note('The request is still in progress, so I can’t', { said: true })
  await drain(store)
  let said = conversation({ ...asked[0], turnContext: undefined }).flatMap((
    m,
  ) =>
    m.content.flatMap((c) =>
      c.type == 'text'
        ? [
          `${m.role}: ${sourceWords(c.text).replace(/\[Sent [^\]]*\]\s*/, '')}`,
        ]
        : []
    )
  )
  equal(said, [
    'user: From the system:\nThey called you, and your voice on the call answered.',
    'user: From your voice on the call:\nAdd a random recipe.',
    'user: From the person on the phone:\nBy phone: Okay.',
    'user: From your voice on the call:\nThe request is still in progress, so I can’t',
  ])
  // The Operator is asked for its turn, never to finish its voice's words.
  equal(said.at(-1)!.startsWith('user: '), true)
})

test("a call's turns answered together, and the helper they start, are each said once", async () => {
  let { env } = platform('call-helper')
  let person = crypto.randomUUID()
  let dir = directoryOf(env.STORE)
  let space = (await dir.at(
    await dir.mint(person, 'home', 'Home', {
      'x-yak-person': person,
      'x-yak-role': 'owner',
    }),
  ))!
  let store = operatorMemory()
  let forked = (r: Request) =>
    /fork of (?:the|this) conversation/.test(JSON.stringify(r.items))
  let reply = (text: string) => [{ kind: 'assistant' as const, text }]
  let operator = operating(
    store,
    env,
    operatorModel((req) => {
      let last = req.items.at(-1)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        cost: 0,
        items: forked(req)
          ? reply('Added Garlic Butter Chicken.')
          : last?.kind == 'user' && /Added Garlic/.test(last.text)
          ? reply('Done: Garlic Butter Chicken is in your recipe box.')
          : last?.kind == 'result'
          ? reply('Adding a recipe now.')
          : [{
            kind: 'call' as const,
            id: crypto.randomUUID(),
            name: 'fork',
            args: JSON.stringify({ title: 'Add a random recipe' }),
          }],
      })
    }),
  )
  // As on Jeff's call of 2026-11-05: a request, and a fragment of the next
  // heard before the Operator took the first, so one turn answers both.
  let turn = 0
  let received: Promise<string>[] = []
  let c = calling(undefined, {
    ask: (text) => {
      let request = receive(
        store,
        {
          space: space.eid,
          person,
          channel: 'voice',
          address: JEFF,
          reply_to: NUMBER,
          via: 'telnyx',
        },
        text,
        { id: requestId(space.eid, `telnyx:c1:${++turn}`) },
      )
      received.push(request)
      return request.then(() => {})
    },
  })
  handleChannels(operator, env, {
    voice: (_, answer) => {
      c.call.answered(answer.text)
      return Promise.resolve({})
    },
  })
  c.end('Can you add a random recipe to my recipe box?')
  c.end('I.')
  await Promise.all(received)
  // Accept both inputs before running the model: retaining their original
  // text is asynchronous, so intake can otherwise finish on separate turns.
  await store.fx.work(store.g, undefined, { passes: 1 })
  await drain(store)
  await until(() => c.played() >= 3)
  equal(c.said, [
    HI,
    'Adding a recipe now.',
    'Added Garlic Butter Chicken.',
  ])
  // Each request has its answers, and each reached the caller.
  let requests = await answering(
    store,
    await store.g.read('.operator_arrival'),
  )
  equal(requests.map((r) => !!r.delivered), [true, true])
  c.frame({ event: 'stop' })
  await c.call.ended
})
