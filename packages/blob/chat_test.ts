import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { CallError } from '@yaks/tools/errors'
import { downloadChatFile } from './chat.ts'

test('a ChatGPT attachment download never follows a redirect off the file service', async () => {
  let at = 'https://files.oaiusercontent.com/redirect'
  let asked: string[] = []
  let send = ((url: URL) => {
    asked.push(url.href)
    return Promise.resolve(
      new Response(null, {
        status: 302,
        headers: { location: 'https://other.example/file' },
      }),
    )
  }) as typeof fetch
  await assertRejects(
    () => downloadChatFile({ download_url: at }, 'a.jpg', send),
    CallError,
    'native ChatGPT attachment',
  )
  equal(asked, [at])
})
