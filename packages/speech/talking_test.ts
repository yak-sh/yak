// A call a model hears and speaks itself, over a line here or its own.
import { clock, equal, test, until } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import { type Around } from './call.ts'
import { OPENAI, type Socket, talk, type Words } from './mod.ts'
import { type Activity, talking } from './talking.ts'
import {
  ANSWERED,
  ASKED,
  HELLO,
  HI,
  pageLine,
  SMALL_TALK,
  talkingCall,
} from './testing.ts'

let replyText = (words: Words) => typeof words == 'string' ? words : words.text

test('browser voice carries audio and the shared tool turn, and keeps the final words on End', async () => {
  let time = clock()
  let activity: Activity[] = []
  let c = talkingCall(false, {
    time,
    drain: 1000,
    verbatim: true,
    activity: (state) => void activity.push(state),
  }, pageLine)
  c.frame({ audio: btoa('ab'.repeat(960)) })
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
  c.frame({ stop: true })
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
  let c = talkingCall(false, { time, verbatim: true }, pageLine)
  c.told().heard?.('Rename Card Box to Flash Cards')
  c.told().heard?.('now.')
  let answer = c.told().delegate!('Rename Card Box to Flash Cards now.')
  await time.advance(0)
  equal(c.asked, ['Rename Card Box to Flash Cards now.'])
  c.call.answered('Renamed.')
  equal(replyText(await answer), 'Renamed.')
  c.frame({ stop: true })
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
  }, pageLine)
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
  c.frame({ stop: true })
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
  }, pageLine)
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
  c.frame({ stop: true })
  await c.call.ended
})

test('a voice tool can run silently when the voice model is listening', async () => {
  let time = clock()
  let ran: string[] = []
  let c = talkingCall(false, {
    time,
    looks: [{
      name: 'apps',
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
  c.frame({ stop: true })
  await c.call.ended
})

// In a voice room, who began speaking reaches the call, which tells its model
// who it hears and keeps what it heard as theirs.
test('in a voice room, the model is told who is speaking and what it heard is kept under their name', async () => {
  let spoke: string[] = []
  let c = talkingCall(false, { spoke: (a) => void spoke.push(a) }, pageLine)
  c.frame({ speaker: '42' })
  equal(spoke, ['42'])
  c.call.spoke!('Ann')
  equal(c.known, ['Ann is speaking.'])
  c.told().heard!('Is the barn open?')
  c.told().done!()
  await until(() => c.noted.length > 0)
  equal(c.noted, [['Ann: Is the barn open?', false]])
})

// Its audio comes faster than it plays: the progress line waits for quiet
// after it has played, and is said by the model itself, as everything else.
test('a progress line on a talking call waits until the acknowledgement has played, and the model says it', async () => {
  let time = clock()
  let c = talkingCall(false, { time }, pageLine)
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
  c.frame({ stop: true })
  await c.call.ended
})

// A duplex model says nothing here of the caller's turn ending: the work it
// hands over starts the wait.
test('a caller waiting on work a duplex model handed over keeps hearing that it goes on, even after talking over it', async () => {
  let time = clock()
  let c = talkingCall(false, { time, quiet: 120_000 }, pageLine)
  let second = new Uint8Array(48_000).fill(16)
  let answer = c.told().delegate!('What apps do I have?')
  c.told().audio(second)
  await time.advance(4900)
  equal(c.said, [])
  await time.advance(100)
  equal(c.said.length, 1)
  c.told().audio(second)
  await time.advance(10_900)
  equal(c.said.length, 1)
  await time.advance(100)
  equal(c.said.length, 2)
  c.told().over!()
  await time.advance(10_000)
  equal(c.said.length, 3)
  c.call.answered('Two.')
  equal(replyText(await answer), 'Two.')
  await time.advance(30_000)
  equal(c.said.length, 3)
  c.frame({ stop: true })
  await c.call.ended
})

test('what a talking model says is captioned as its audio plays, and kept once it has', async () => {
  let time = clock()
  let captions: [string, string][] = []
  let c = talkingCall(false, {
    time,
    saying: (text, key) => void captions.push([text, key]),
  }, pageLine)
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
  c.frame({ stop: true })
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
  c.frame({ stop: true })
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
  let hello = () => c.frame({ audio: 'EBAQ' })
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
  c.frame({ audio: 'AQI=' })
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
  c.frame({ stop: true })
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
        read: () => Promise.resolve('home/recipes'),
      },
      {
        name: 'updates',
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
  c.frame({ stop: true })
  await c.call.ended
})

test('a muted browser caller, sending only silence, starts no turn and is told nothing', async () => {
  let time = clock()
  let c = talkingCall(false, { time, verbatim: true }, pageLine)
  // A muted microphone's frames: 40 ms of zeros each, for a minute.
  let silence = btoa(String.fromCharCode(...new Uint8Array(1920)))
  for (let second = 0; second < 60; second++) {
    for (let i = 0; i < 25; i++) c.frame({ audio: silence })
    await time.advance(1000)
  }
  equal(c.heard.length > 0, true)
  equal([c.known, c.said, c.asked, c.noted], [[], [], [], []])
  c.frame({ stop: true })
  await time.advance(1000)
  await c.call.ended
})

test("a talking model's backend calls the Operator's own tools: their refusal is its answer, and a failure is reported", async () => {
  let failures: unknown[] = []
  let ran: [string, unknown][] = []
  let c = talkingCall(false, {
    tools: {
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
  c.frame({ stop: true })
  await c.call.ended
})

// One carried call: the Operator's conversation around a stream joined to
// the call, its socket a stand-in a test speaks into.
let carried = (
  hangup: () => Promise<boolean> = () => Promise.resolve(true),
) => {
  let on: Record<string, ((e: { data?: unknown; code?: number }) => void)[]> =
    {}
  let sent: unknown[] = []
  let socket: Socket = {
    send: (data) => void sent.push(JSON.parse(String(data))),
    close: () => {},
    addEventListener: (type, f) => void (on[type] ??= []).push(f),
  }
  let done: Parameters<Around['done']>[0][] = []
  let hungUp = 0, asked: string[] = [], reported: unknown[] = []
  let call = talking({
    call: 'rtc_1',
    names: { ask: 'ask', notes: 'take_notes', answers: 'the Operator' },
    talk: (told, opens) =>
      talk({
        provider: OPENAI,
        key: 'k1',
        call: 'rtc_1',
        instructions: 'Be the Operator.',
        told,
        opens,
        open: () => socket,
      }),
    note: () => Promise.resolve(),
    ask: (text) => Promise.resolve(void asked.push(text)),
    hello: 'Hi.',
    charge: () => Promise.resolve(),
    done: (call) => Promise.resolve(void done.push(call)),
    hangup: () => (hungUp++, hangup()),
    report: (e) => void reported.push(e),
  })
  on.open.forEach((h) => h({}))
  let tell = (...events: object[]) =>
    events.forEach((e) =>
      on.message.forEach((h) => h({ data: JSON.stringify(e) }))
    )
  let close = (code: number) => on.close.forEach((h) => h({ code }))
  return { call, sent, done, reported, hungUp: () => hungUp, tell, close }
}

test('a carried call says hello on the line, times its turns by when the model starts playing, and ends with the call', async () => {
  let c = carried()
  let [{ response: { instructions } }] = c.sent as {
    response: { instructions: string }
  }[]
  equal(c.sent, [{
    type: 'response.create',
    response: {
      instructions,
      tools: [],
    },
  }])
  equal(instructions.endsWith('\n\nHi.'), true)
  c.tell(
    { type: 'input_audio_buffer.speech_started' },
    { type: 'input_audio_buffer.speech_stopped' },
    { type: 'output_audio_buffer.started' },
  )
  c.close(1000)
  await c.call.ended
  equal(c.done[0].ended, 'ended')
  equal(typeof c.done[0].turns[0].answer, 'number')
  // The call ended on the line: nothing is left to hang up.
  equal([c.hungUp(), c.reported], [0, []])
})

test('a carried call whose stream drops is hung up, not left with a model alone', async () => {
  let c = carried()
  c.close(1006)
  await c.call.ended
  await until(() => c.reported.length == 1)
  equal(c.hungUp(), 1)
  equal(
    (c.reported[0] as Error).message,
    "A call's talk stream was lost: the stream closed: 1006",
  )
})

test('a carried call whose stream closes uncleanly as the caller hangs up is not reported lost', async () => {
  let c = carried(() => Promise.resolve(false))
  c.close(1006)
  await c.call.ended
  await new Promise((r) => setTimeout(r))
  equal([c.hungUp(), c.reported, c.done[0].ended], [1, [], 'close 1006'])
})

test('a carried call whose stream drops is reported when hanging up fails, and a model’s error always is', async () => {
  let c = carried(() => Promise.reject(new Error('unreachable')))
  c.close(1006)
  await until(() => c.reported.length == 2)
  let gone = carried(() => Promise.resolve(false))
  gone.tell({ type: 'error', error: { message: 'Broken.' } })
  await until(() => gone.reported.length == 1)
  equal(
    [...c.reported, ...gone.reported].map((e) => (e as Error).message),
    [
      "A call's talk stream was lost: the stream closed: 1006",
      'unreachable',
      "A call's talk stream was lost: Broken.",
    ],
  )
})
