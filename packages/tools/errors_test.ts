import { assertEquals } from '@std/assert'
import { CallError } from './errors.ts'

class Refused extends CallError {}

// A second copy of the module, as a second page script bundles it.
let copy = await import(
  new URL('./errors.ts?copy', import.meta.url).href
) as typeof import('./errors.ts')

Deno.test('a CallError is known whichever copy of the module made it', () => {
  let cases: [string, unknown, typeof CallError, boolean][] = [
    ['this copy', new CallError('access', 'no'), CallError, true],
    ['another copy', new copy.CallError('access', 'no'), CallError, true],
    [
      'read by another copy',
      new CallError('access', 'no'),
      copy.CallError,
      true,
    ],
    ['a subclass', new Refused('access', 'no'), CallError, true],
    ['a plain Error', new Error('no'), CallError, false],
    ['nothing', null, CallError, false],
    [
      'a CallError is not a subclass',
      new CallError('access', 'no'),
      Refused,
      false,
    ],
  ]
  for (let [name, value, kind, is] of cases) {
    assertEquals(value instanceof kind, is, name)
  }
})
