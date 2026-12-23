// A service that did not answer for now is answered 503, not 500: its caller asks again.
import { equal, test } from '@yaks/testing'
import { responding } from './defects.ts'

test('a service that did not answer for now answers 503, so its caller asks again', async () => {
  let busy = Object.assign(new Error('The phone company is slow.'), {
    name: 'Busy',
  })
  let answer = await responding(() => Promise.reject(busy), {})
  equal(answer.status, 503)
})
