import { receive } from '@yaks/operator/operator-receive'
import { askOperator } from '@yaks/operator/testing-conversations'
import { pageWords } from '@yaks/operator/operator-voice'
// Calling the Operator (@yaks/operator/operator-calls): whom a ring on the
// platform's number answers, the stream door's refusals, the `voice` channel,
// and one call's conversation with its line, speech and Operator stood in for.
import { cleanup, clock, equal, test, until } from '@yaks/testing'
import { line } from '@yaks/telnyx'
import { consentEid } from '@yaks/phone'
import { OPENAI, type Socket, talk } from '@yaks/speech'
import type { Request } from '@yaks/model'
import { conversation } from '@yaks/anthropic'
import type { Bundle } from '@yaks/graph'
import { preparedPlatform as platform } from './testing.ts'
import { stamp } from './directory.ts'
import { endpoints } from './endpoints.ts'
import { textDoor } from './operator-texts.ts'
import { within } from '@yaks/workerd/defects'
import { callsHost } from './calls-host.ts'
import {
  APART,
  GUEST,
  instructed,
  paged,
  type Ticket,
} from '@yaks/operator/operator-call-words'
import { streamDoor } from '@yaks/operator/operator-call-doors'
import {
  answering as picked,
  calling as callOn,
  callOf,
  ringing,
  saying,
  transcriptOf,
  typed,
  voiced,
} from '@yaks/operator/operator-calls'
import { type Call, MINUTES, RESUMED } from '@yaks/speech/call'
import { opened, seal } from '@yaks/platform/seal'
import { directoryOf } from './directory.ts'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { drain } from '@yaks/operator/operator-drain'
import { line as q } from '@yaks/query'
import { operating } from './operator-lent.ts'
import { requestId } from '@yaks/operator/operator-letters'
import { handleChannels } from './channels-host.ts'
import { callAt, rootOf } from '@yaks/operator/operator-root'
import { answering, conversationOf, workOf } from '@yaks/operator/operator-host'
import {
  ANSWERED,
  ASKED,
  calling,
  DOTTED,
  HELLO,
  HI,
  SMALL_TALK,
  talkingCall,
} from '@yaks/speech/testing'
import { parseHTML } from 'linkedom'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { personaFor } from '@yaks/operator/operator-model'
import { setupOf } from '@yaks/speech/choices'
import { onHere } from '@yaks/serving/speech-account'
import { sourceWords } from '@yaks/operator/operator-source'

let operatorMemory = await hostedOperatorMemory()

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

test("a call to a space's own number hears its public name alone, whoever calls", async () => {
  let { p, ring, own } = await fixture()
  let line = '+18885550122'
  await stamp(p.env, {
    entities: [{
      entity: { eid: crypto.randomUUID() },
      phone_line: { number: line, via: 'telnyx', space: own, voice: true },
    }],
  })
  let words = () =>
    new TextDecoder().decode(
      Uint8Array.from(atob(acted[0].body.client_state), (c) => c.charCodeAt(0)),
    )
  equal(await ring('+12695550199', line), ['answer'])
  equal(acted[0].body.stream_url, undefined)
  // Nothing of this space is public, so its name is not said.
  equal(words().includes('reached'), false)
  await stamp(p.env, {
    entities: [{
      entity: { eid: crypto.randomUUID() },
      app: {
        slug: 'site',
        space: own,
        store: 'ana/site',
        access: 'public',
        version: 1,
      },
      home: {},
      doc: { title: 'Laurel Ridge Church' },
    }],
  })
  equal(await ring(ANA, line), ['answer'])
  equal(words().includes('you have reached Laurel Ridge Church.'), true)
})

test('the stream door opens nothing without a ticket sealed here for a call that may still be on', async () => {
  let { p, own, ana } = await fixture()
  let at = (call: string, upgrade = true) =>
    streamDoor(
      new Request(`https://yaks.app/telnyx/stream?call=${call}`, {
        headers: upgrade ? { upgrade: 'websocket' } : {},
      }),
      callsHost(p.env),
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
      callsHost(env),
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

test('an answer is texted once the call is over, to a caller who agreed to texts', async () => {
  let { p, ana, own } = await fixture()
  let texts = 0
  let texted = () => Promise.resolve({ id: String(++texts) })
  equal(
    await voiced(callsHost(p.env), { space: own, person: ana }, 'Done', texted),
    {},
  )
  equal(texts, 0)
  await stamp(p.env, {
    entities: [{
      entity: { eid: consentEid(ana) },
      sms_consent: { person: ana, consent: 'yes', at: '2026-11-05T00:00:00Z' },
    }],
  })
  equal(
    await voiced(callsHost(p.env), { space: own, person: ana }, 'Done', texted),
    {
      id: '1',
    },
  )
})

// A call to Ana's Operator, whose conversation holds something private.
let SECRET = 'The gate code is 4417.'
// `holds` says what the caller has in the space: her seat, a role on one app
// of it, or nothing.
let held = async (
  attested: boolean,
  holds: 'seat' | 'app' | 'nothing' = 'seat',
) => {
  let { p, ana: owner, own } = await fixture()
  let ana = holds == 'seat' ? owner : crypto.randomUUID()
  let app = crypto.randomUUID()
  if (holds != 'seat') {
    await stamp(p.env, {
      entities: [
        { entity: { eid: ana }, person: {} },
        {
          entity: { eid: app },
          app: {
            slug: 'directory',
            space: own,
            store: 'ana/directory',
            access: 'private',
            version: 1,
          },
        },
        ...holds == 'app'
          ? [{
            entity: { eid: crypto.randomUUID() },
            grant: { app, person: ana, access: 'viewer' },
          }]
          : [],
      ],
    })
  }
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
  let c = await callOn(
    callsHost(p.env),
    operator,
    space,
    ticket,
    () => undefined,
    {
      setup: { ...setupOf(onHere(p.env), space), talks: true },
      perMinute: 0,
      hangup: () => Promise.resolve(),
      line: 'telnyx',
    },
  )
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

// A call of `c` heard and spoken by a talking model, from its opening to the
// line's end.
let spokenOn = async (c: Awaited<ReturnType<typeof held>>['c']) => {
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
}

test("a call's lines say yaks.app however they sounded, heard or said", async () => {
  let { c, operator, request } = await held(true)
  await spokenOn(c)
  let rows = await operator.store.g.read(
    q`.voice_call.call=${request.call}&*`,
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
  equal(await voiced(callsHost(p.env), request, SECRET, texted), {})
  equal([texts, said.splice(0)], [0, [APART.kept]])
  await stamp(p.env, {
    entities: [{
      entity: { eid: consentEid(ana) },
      sms_consent: { person: ana, consent: 'yes', at: '2026-11-05T00:00:00Z' },
    }],
  })
  equal(await voiced(callsHost(p.env), request, SECRET, texted), { id: '1' })
  equal(said.splice(0), [APART.texted])
  // What the Operator writes as it works is not said either.
  callOf(own, ana)!.typed(SECRET)
  equal(said, [])
  let failed = await voiced(
    callsHost(p.env),
    request,
    SECRET,
    () => Promise.reject(new Error('down')),
  ).catch((e) => e.message)
  equal([failed, said], ['down', [APART.unsent]])
})

test('an answer on a vouched call is said on it', async () => {
  let { p, said, request } = await held(true)
  await voiced(
    callsHost(p.env),
    request,
    SECRET,
    () => Promise.resolve({ id: '1' }),
  )
  equal(said, [SECRET])
})

test('a caller who holds nothing in the space is answered aloud, with none of its tools or names', async () => {
  for (let attested of [true, false]) {
    let { p, c, said, request } = await held(attested, 'nothing')
    equal(c.how.tools.map((t) => t.name), ['ask'])
    equal(c.how.words.includes('ana.yaks.app'), false)
    equal(c.how.instructions.includes(GUEST), true)
    // What was said from a number before is for whoever proves they hold it.
    equal(c.how.instructions.includes(SECRET), attested)
    equal(c.around.hello.includes('Ana'), attested)
    await voiced(
      callsHost(p.env),
      request,
      'Sunday at ten.',
      () => Promise.reject(new Error('texted')),
    )
    equal(said, ['Sunday at ten.'])
  }
})

test("an unvouched guest's call speaks and keeps only its own conversation's words", async () => {
  let { ana, own, c, said, request, operator } = await held(false, 'nothing')
  let root = rootOf(own, ana), apart = callAt(own, ana, request.call)
  // The number's holder is answered by text meanwhile, never on this call.
  await operator.store.g.apply([{
    entity: { eid: apart },
    session: {},
    works_for: { person: ana },
  }], { trusted: true })
  await typed(operator.store, root, SECRET)
  await typed(operator.store, apart, 'Sunday at ten.')
  equal(said, ['Sunday at ten.'])
  await spokenOn(c)
  // The person's conversation keeps the call too, for their next text.
  let rows = await operator.store.g.read(q`.voice_call.call=${request.call}&*`)
  let at = (session: string) =>
    transcriptOf(
      rows.filter((b) => (b.entry as { session: string }).session == session),
      'Ember',
    )
  equal(at(apart).length, 2)
  equal(at(root), at(apart))
})

test('a caller with an app role alone is answered aloud only where the carriers vouch for them', async () => {
  for (let attested of [true, false]) {
    let { p, c, said, request } = await held(attested, 'app')
    equal(c.how.tools.some((t) => t.name == 'apps'), attested)
    equal(c.how.words.includes('directory'), attested)
    await voiced(callsHost(p.env), request, SECRET, () => Promise.resolve({}))
    equal(said, [attested ? SECRET : APART.kept])
  }
})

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
    say: saying(
      callsHost(p.env),
      space,
      store.g,
      line.format,
      setupOf(onHere(p.env), space),
    ),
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
    c.sent.map((s) => JSON.parse(s)).filter((f) => f.audio)
      .map((f) => atob(f.audio).charCodeAt(0)),
    [1, 2, 2],
  )
  equal(c.done, [])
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
  // As operator-calls `answering` keeps a talking model's call.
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
  c.frame({ stop: true })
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
  // Each turn was told which of the space's numbers was called.
  equal(JSON.stringify(asked).includes('They called (866) 314-1594.'), true)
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
  let STARTED = 'Adding a recipe now.'
  let started = Promise.withResolvers<void>()
  let operator = operating(
    store,
    env,
    operatorModel(async (req) => {
      let last = req.items.at(-1)
      // The helper runs beside the turn that started it, and each answer is
      // said as it is written: this one finishes after that turn is heard.
      if (forked(req)) await started.promise
      return {
        id: crypto.randomUUID(),
        model: req.model,
        cost: 0,
        items: forked(req)
          ? reply('Added Garlic Butter Chicken.')
          : last?.kind == 'user' && /Added Garlic/.test(last.text)
          ? reply('Done: Garlic Butter Chicken is in your recipe box.')
          : last?.kind == 'result'
          ? reply(STARTED)
          : [{
            kind: 'call' as const,
            id: crypto.randomUUID(),
            name: 'fork',
            args: JSON.stringify({ title: 'Add a random recipe' }),
          }],
      }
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
      if (answer.text == STARTED) started.resolve()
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
    STARTED,
    'Added Garlic Butter Chicken.',
  ])
  // Each request has its answers, and each reached the caller.
  let requests = await answering(
    store,
    await store.g.read('.operator_arrival'),
  )
  equal(requests.map((r) => !!r.delivered), [true, true])
  c.frame({ stop: true })
  await c.call.ended
})

// The far side of a socket a Worker holds: what it was sent, and its events.
let far = () => {
  let on: Record<string, ((e: object) => void)[]> = {}
  let sent: string[] = [], closed = false
  return {
    wire: {
      accept: () => {},
      send: (data: unknown) => void sent.push(String(data)),
      close: () => void (closed = true),
      addEventListener: (type: string, f: (e: object) => void) =>
        void (on[type] ??= []).push(f),
    },
    sent,
    closed: () => closed,
    fire: (type: string, event: object = {}) =>
      on[type]?.forEach((f) => f(event)),
    tell: (events: object[]) =>
      events.forEach((e) =>
        on.message?.forEach((f) => f({ data: JSON.stringify(e) }))
      ),
  }
}

// A call to Ana's Operator, ringing: `models` are the talking model's streams
// opened for it, and `answer` opens its line, whose far side it gives.
let rung = async () => {
  let { p, ana, own } = await fixture()
  let models: ReturnType<typeof far>[] = []
  let model = endpoints(globalThis).open(() => {
    let socket = far()
    models.push(socket)
    return Object.assign(new Response(null), { webSocket: socket.wire })
  })
  cleanup(() => model.stop())
  Object.assign(p.env, { OPENAI_VOICE_KEY: 'a-key', SPEECH_API: model.url })
  let host = callsHost(p.env)
  let space = (await directoryOf(p.env.STORE).at(own))!
  let operator = operating(
    operatorMemory(),
    p.env,
    operatorModel(() => Promise.reject(new Error('No turn runs here'))),
  )
  let ticket: Ticket = {
    space: own,
    person: ana,
    call: crypto.randomUUID(),
    from: ANA,
    to: NUMBER,
    via: 'telnyx',
    at: Date.now(),
    attested: true,
  }
  let time = clock()
  let rings = ringing(host, operator, space, ticket, () => undefined, time)
  await until(() => !!models[0]?.sent.length)
  let answer = async () => {
    let phone = far()
    let runtime = globalThis as { WebSocketPair?: unknown }
    runtime.WebSocketPair = function () {
      return { 0: {}, 1: phone.wire }
    }
    try {
      await picked(host, operator, space, ticket, () => undefined)
    } finally {
      delete runtime.WebSocketPair
    }
    return phone
  }
  let over = async (phone: ReturnType<typeof far>) => {
    phone.tell([{ event: 'stop' }])
    await until(() => !callOf(own, ana))
  }
  return { models, time, rings, answer, over }
}
let played = (phone: ReturnType<typeof far>) =>
  phone.sent.filter((s) => JSON.parse(s).event == 'media').length

test('a call is made ready while it rings, and its greeting plays as its line opens', async () => {
  let { models, rings, answer, over } = await rung()
  models[0].tell(HELLO)
  equal(await rings, '')
  let phone = await answer()
  equal(models.length, 1)
  equal(played(phone) > 0, true)
  await over(phone)
  equal(models[0].closed(), true)
})

test('a call made ready whose line never opens is let go', async () => {
  let { models, time, rings } = await rung()
  models[0].tell(HELLO)
  await rings
  equal(models[0].closed(), false)
  await time.advance(RESUMED)
  equal(models[0].closed(), true)
})

test('a call whose voice was lost while it rang opens another, and the loss is reported', async () => {
  let { models, rings, answer, over } = await rung()
  models[0].fire('close', { code: 1006 })
  await rings
  let reported: string[] = []
  let phone = await within(
    {},
    {},
    answer,
    undefined,
    { report: (error: unknown) => void reported.push(String(error)) } as never,
  )
  equal(models.length, 2)
  equal(reported.length, 1)
  await over(phone)
})
