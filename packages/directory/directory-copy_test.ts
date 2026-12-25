// The serving copy's door (`copyOf`): an answer is told to the copy once per
// revision, and again after REFILL, a fence or a refusal.
import { clock, equal, test } from '@yaks/testing'
import { ServingCopy } from '@yaks/durable-object/serving-copy'
import {
  copyOf,
  type Filled,
  REFILL,
  type ServingCopyDoor,
} from './directory-copy.ts'

// A copy behind an RPC-shaped door, saying what it was told.
let copied = () => {
  let core = new ServingCopy({
    persistence: { read: () => undefined, write: () => {} },
  })
  let told: Filled[] = []
  let rpc: ServingCopyDoor = {
    begin: (floor, standing) => Promise.resolve(core.begin(floor, standing)),
    finish: (revision) => Promise.resolve(core.finish(revision)),
    revision: () => Promise.resolve(core.revision),
    settle: (revision, committed) =>
      Promise.resolve(core.settle(revision, committed)),
    valid: (revision) => Promise.resolve(core.valid(revision)),
    read: (key) => Promise.resolve(core.read(key)),
    get: (key) => Promise.resolve(core.get(key)),
    put: (
      ...answer
    ) => (told.push(answer), Promise.resolve(core.put(...answer))),
    publish: (...answer) => (
      told.push(answer), Promise.resolve(core.publish(...answer))
    ),
    publishes: (answers) => (
      told.push(...answers), Promise.resolve(core.publishes(answers))
    ),
  }
  return {
    core,
    told,
    binding: { idFromName: (n: string) => n, get: () => rpc },
  }
}

// The door alone, at a clock of its own.
let door = () => {
  let c = copied(), time = clock()
  let at = copyOf({ SERVING_COPY: c.binding, CLOCK: time })!
  return { ...c, time, at }
}

test('serving copy: a line is told again after REFILL, or once a fence empties it', async () => {
  let { core, told, time, at } = door()
  let fill = () => at.publishes!([[0, 'q', 'body']])
  equal(await fill(), [true])
  equal(await fill(), [true])
  equal(told.length, 1)
  await time.advance(REFILL)
  await fill()
  equal(told.length, 2)
  let fence = await at.begin()
  equal(await at.finish(fence), true)
  equal(await at.publishes!([[fence, 'q', 'body']]), [true])
  equal(told.length, 3)
  equal(core.read('q'), { revision: fence, body: 'body' })
})

test('serving copy: an answer the copy refused is told again', async () => {
  let { told, at } = door()
  equal(await at.publishes!([[5, 'q', 'body'], [0, 'r', 'body']]), [
    false,
    true,
  ])
  equal(await at.publishes!([[5, 'q', 'body'], [0, 'r', 'body']]), [
    false,
    true,
  ])
  equal(told.map(([, key]) => key), ['q', 'r', 'q'])
  equal(await at.put(5, 'q', 'body'), false)
  equal(told.length, 4)
})
