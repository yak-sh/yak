// A call around a model that reads and writes.
import { clock, equal, test, until } from '@yaks/testing'
import { Lost } from './mod.ts'
import { calling, HI } from './testing.ts'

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

test('a call says hello, hears a turn, and speaks the reply a sentence at a time as it is written', async () => {
  let c = calling()
  await until(() => c.played() == 1)
  equal(c.said, [HI])
  // What the caller says over the greeting, an eighth of a second long, is
  // a quiet line to whoever listens, so it starts no turn that would stop
  // the greeting; once it has played, they are heard.
  let sound = (bytes: Uint8Array) =>
    c.frame({ audio: btoa(String.fromCharCode(...bytes)) })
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
  c.frame({ stop: true })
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
    c.sent.map((s) => JSON.parse(s)).filter((f) => f.audio)
      .map((f) => atob(f.audio).length)
  // An acknowledgement is said only when it is needed, in the voice then.
  await until(() => c.played() == 1)
  equal(spoken, [HI])
  c.told().start!()
  equal(JSON.parse(c.sent.at(-1)!), { clear: true })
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
  c.frame({ stop: true })
  await c.call.ended
  let [quick, slow] = c.done[0].turns
  equal(quick.first, quick.answer)
  equal([slow.first, slow.answer], [20, 25])
})

test('a call whose hearing stream is refused once the call is answered reports it, and ends', async () => {
  let reported: unknown[] = []
  let c = calling(undefined, {
    report: (e) => void reported.push(e),
    listen: (told) => ({
      send: () => told.lost!(new Lost('Turn detection is not supported')),
      spent: () => ({ seconds: 0, dollars: 0 }),
      close: () => ({ seconds: 0, dollars: 0 }),
    }),
  })
  c.frame({ audio: 'AQI=' })
  await c.call.ended
  equal(
    reported.map((e) => (e as Error).message),
    ["A call's speech stream was lost: Turn detection is not supported"],
  )
})
