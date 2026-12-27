// What a finite platform command wrote reaches its caller.
import { equal, test } from '@yaks/testing'
import { output } from './subprocess.ts'

test('a command that fails is answered with both streams, unasked', async () => {
  let ran = await output(
    'sh',
    { args: ['-c', 'echo ok; echo FAIL /pricing >&2; exit 1'] },
    new AbortController().signal,
  )
  let text = new TextDecoder()
  equal(
    [ran.code, text.decode(ran.stdout), text.decode(ran.stderr)],
    [1, 'ok\n', 'FAIL /pricing\n'],
  )
})
