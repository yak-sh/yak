// What a sender throws keeps its meaning across a call between processes.
import { equal, test } from '@yaks/testing'
import {
  AwaitingSender,
  Undeliverable,
  Unsent,
  Unsure,
} from '@yaks/host/senders'
import { handed, handing } from './handed.ts'

let m = { from: 'a@x', to: 'b@y', subject: 'Hi', text: '', html: '' }

// A call between processes carries data alone.
let across = (error: Error) => {
  let door = handing({ send: () => Promise.reject(error) })
  return handed({
    ...door,
    send: async (message) => structuredClone(await door.send(message)),
  }).send(m).catch((e) => e)
}

for (
  let error of [
    new AwaitingSender('no key yet', 7),
    new Unsent('busy', 5, 'HTTP 429'),
    new Unsure('no answer', 9),
    new Undeliverable('no such reader', 'HTTP 422'),
  ]
) {
  test(`${error.name} is ${error.name} on the other side`, async () => {
    let got = await across(error)
    equal(got.constructor, error.constructor)
    equal([got.message, got.retry, got.detail], [
      error.message,
      (error as Partial<Unsent>).retry,
      (error as Partial<Unsent>).detail,
    ])
  })
}

test('any other failure is neither, so the letter bounces', async () => {
  let got = await across(new TypeError('broken'))
  equal([got.name, got.message, got instanceof Unsent], [
    'TypeError',
    'broken',
    false,
  ])
})

test('a failure an observer counted is still counted on the other side', async () => {
  let cause = Object.assign(new Error('503'), { counted: true })
  let busy = new Unsent('busy', 5, undefined, { cause })
  equal((await across(busy)).counted, true)
  equal((await across(new Unsent('busy'))).counted, undefined)
  let once = Object.assign(new Error('may have gone'), { counted: true })
  equal((await across(once)).counted, true)
})

test('a call cut off is unsure whether the letter left', async () => {
  let door = {
    send: () => Promise.reject(new Error('Network connection lost.')),
    once: () => Promise.resolve(true),
  }
  equal((await handed(door).send(m).catch((e) => e)) instanceof Unsure, true)
})

test('an outage an observer counted is still counted on the other side', async () => {
  let cause = Object.assign(new Error('down'), { counted: true })
  let got = await across(new Unsent('busy', 5, undefined, { cause }))
  equal([got instanceof Unsent, got.counted], [true, true])
  equal((await across(new Unsent('busy'))).counted, undefined)
})
