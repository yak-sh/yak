import { equal, test } from '@yaks/testing'
import { recoveryDoor } from './recovery-door.ts'

let ask = (body: unknown) =>
  recoveryDoor(() => Promise.resolve(undefined)).handle(
    new Request('http://store/recover', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )

test('a call with no media to recover is answered as not found', async () => {
  let answer = await ask({ call: 'gone' })
  equal(answer.status, 404)
  equal((await answer.json()).error, 'ModelError')
})

test('a recovery names its call', async () => {
  equal((await ask({})).status, 400)
})
