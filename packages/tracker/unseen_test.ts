// Which answers are a break: a no somebody meant is none.
import { equal, test } from '@yaks/testing'
import { refusal } from './unseen.ts'

let no = JSON.stringify({ error: { code: 'not_a_writer', message: 'no' } })

test('a 4xx is a refusal whoever worded it, and a 5xx never is', () => {
  equal([
    refusal(no, 401),
    refusal('the weather service refused our key', 401),
    refusal('', 404),
    refusal('undefined is not an object', 500),
    refusal(no, 500),
  ], [true, true, true, false, false])
})

test('an answer with no status is a refusal only in the shape our doors give one', () => {
  equal([
    refusal(no),
    refusal(no, NaN),
    refusal('{"error":"boom"}'),
    refusal('boom is not a function'),
    refusal(''),
  ], [true, true, false, false, false])
})
