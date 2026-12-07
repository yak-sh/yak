import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { depart, leave, stay } from './motion.ts'

// A row in a list, playing the animations the test gives it.
let row = (played: { iterations?: number; finished: Promise<unknown> }[]) => {
  let { document } = parseHTML('<ul><li>Ann</li></ul>')
  let li = document.querySelector('li')!
  Object.assign(li, {
    getAnimations: () =>
      played.map(({ iterations = 1, finished }) => ({
        effect: { getTiming: () => ({ iterations }) },
        finished,
      })),
  })
  return li
}

let settle = () => new Promise((r) => setTimeout(r))

test('leave marks what goes and answers once its way out has played', async () => {
  let end!: () => void
  let li = row([{ finished: new Promise<void>((r) => end = r) }, {
    iterations: Infinity,
    finished: new Promise(() => {}),
  }])
  let done = false
  let going = leave(li).then(() => done = true)
  assertEquals(li.hasAttribute('data-leaving'), true)
  await settle()
  assertEquals(done, false)
  end()
  await going
  assertEquals(done, true)
})

test('with nothing to play it is gone at once, and a way out cut short still ends', async () => {
  let gone = 0
  depart(row([]), () => gone++)
  assertEquals(gone, 1)
  await leave(row([{ finished: Promise.reject(new Error('cut')) }]))
  await leave(null)
})

test('a leave taken back is never gone', async () => {
  let end!: () => void
  let li = row([{ finished: new Promise<void>((r) => end = r) }])
  let gone = 0
  depart(li, () => gone++)
  stay(li)
  end()
  await settle()
  assertEquals([gone, li.hasAttribute('data-leaving')], [0, false])
})
