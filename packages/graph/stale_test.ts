// What a refused precondition says of the value that stands.
import { equal, test } from '@yaks/testing'
import { Stale } from './errors.ts'
import { token } from './sha256.ts'

test('a refusal over a very long value carries it once, and says its length', () => {
  let text = 'x'.repeat(2_000_000)
  let error = new Stale('e1', 'doc', 'body', text)
  equal([error.current == text, error.was == token(text)], [true, true])
  equal(
    error.message,
    'doc.body of e1 has moved since it was read\n' +
      'current: 2000000 characters, too long to repeat here\n' +
      `current token: ${token(text)}`,
  )
})
